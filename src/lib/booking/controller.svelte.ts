import { readSession, type AuthSession } from '#lib/auth/client.js';
import type { components } from '#lib/api/schema.js';
import { addItem, connectedDates, type Cart, type Search, type Progress } from './cart.js';
import { bookingClient, BookingFailure } from './client.js';
import { readSelection, saveSelection, saveProgress, readProgress, clearCart } from './storage.js';

type Action = 'quote' | 'hold' | 'reserve' | 'cancel';
type Product = components['schemas']['ProductOffering'];

export class BookingCart {
	cart = $state.raw<Cart | null>(null);
	progress = $state.raw<Progress | null>(null);
	busy = $state(false);
	retryLoad = $state(false);
	login = $state(false);
	notice = $state('');
	now = $state(0);
	restored = $state(false);
	locked = $derived(!!this.progress && this.progress.stage !== 'quoted');
	deadline = $derived(
		this.progress &&
			('hold' in this.progress ? this.progress.hold.expiresAt : this.progress.quote.expiresAt)
	);
	expired = $derived(!!this.deadline && Date.parse(this.deadline) <= this.now);
	private controller = new AbortController();
	private owner: AuthSession | null = null;

	private reset(message: string) {
		this.owner = null;
		this.cart = null;
		this.progress = null;
		this.notice = message;
		this.restored = false;
		this.login = false;
	}

	private lost() {
		clearCart();
		this.reset(
			'ログインの有効期限が切れたか、アカウントが変わりました。もう一度ログインしてください。'
		);
		this.login = true;
	}

	private async authorize(signal: AbortSignal) {
		const session = await readSession(AbortSignal.any([signal, AbortSignal.timeout(12000)]));
		signal.throwIfAborted();
		if (
			!session ||
			Date.now() >= session.expiresAtUnixSeconds * 1000 ||
			(this.owner &&
				(session.csrfToken !== this.owner.csrfToken || session.userID !== this.owner.userID))
		) {
			throw new BookingFailure(401);
		}
		this.owner = session;
		return session;
	}

	async restore() {
		this.controller.abort();
		this.controller = new AbortController();
		const signal = this.controller.signal;
		this.busy = true;
		this.retryLoad = false;
		this.reset('');
		try {
			const selection = readSelection();
			if (selection !== 'protected') {
				this.cart = selection;
				return;
			}
			const session = await this.authorize(signal);
			const saved = await readProgress(session.csrfToken);
			signal.throwIfAborted();
			this.cart = saved.cart;
			this.progress = saved.progress;
			this.restored = true;
		} catch (error) {
			if (signal.aborted) return;
			if (
				error instanceof BookingFailure ||
				(error instanceof DOMException && error.name === 'OperationError')
			)
				this.lost();
			else {
				this.notice = 'カートを読み込めません。通信とブラウザーの一時保存設定を確認してください。';
				this.retryLoad = true;
			}
		} finally {
			if (!signal.aborted) this.busy = false;
		}
	}

	mount() {
		const pause = () => {
			this.controller.abort();
			this.reset('');
			this.busy = false;
		};
		const refresh = () => {
			void this.restore();
		};
		const visibility = () => {
			if (document.visibilityState === 'hidden') pause();
			else refresh();
		};
		const tick = () => {
			this.now = Date.now();
			if (this.owner && this.now >= this.owner.expiresAtUnixSeconds * 1000) {
				pause();
				this.lost();
				this.controller = new AbortController();
			}
		};
		tick();
		refresh();
		const timer = setInterval(tick, 1000);
		document.addEventListener('visibilitychange', visibility);
		window.addEventListener('pagehide', pause);
		window.addEventListener('pageshow', refresh);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', visibility);
			window.removeEventListener('pagehide', pause);
			window.removeEventListener('pageshow', refresh);
			pause();
		};
	}

	discardLocal() {
		if (!this.retryLoad || this.busy) return;
		clearCart();
		void this.restore();
	}
	private edit(next: Cart | null, notice: string) {
		try {
			saveSelection(next);
		} catch {
			this.notice = 'カートを保存できません。ブラウザーの一時保存設定を確認してください。';
			return;
		}
		this.reset(notice);
		this.cart = next;
	}

	add(search: Search, product: Product, tents: number, remaining: number) {
		if (this.locked || this.busy || this.retryLoad) return;
		const result = addItem(this.cart, search, product, tents, remaining);
		if (typeof result === 'string') {
			this.notice = result;
			return;
		}
		if (result === this.cart) return;
		const edited = this.cart?.items.length === result.items.length;
		const notice = edited
			? product.name +
				'を' +
				tents +
				'張に変更しました。' +
				(this.progress ? '見積もりを取り直してください。' : '')
			: product.name + 'を追加しました。';
		this.edit(result, notice);
	}
	remove(index: number) {
		if (!this.cart || this.locked || this.busy) return;
		const items = this.cart.items.filter((_, i) => i !== index);
		this.edit(items.length ? { ...this.cart, items } : null, 'カートから削除しました。');
	}
	private async remember(next: Progress, signal: AbortSignal) {
		if (!this.cart || !this.owner) throw new BookingFailure(401);
		await saveProgress(this.cart, next, this.owner.csrfToken, signal);
		signal.throwIfAborted();
		this.progress = next;
		this.restored = false;
	}

	async act(action: Action) {
		if (!this.cart || this.busy || this.retryLoad) return;
		const signal = this.controller.signal;
		await this.perform(action, this.cart, signal);
		return !signal.aborted;
	}

	private async perform(action: Action, cart: Cart, signal: AbortSignal) {
		const before = this.progress;
		this.notice = '';
		this.login = false;
		this.busy = true;
		try {
			if (action === 'quote' && !connectedDates(cart.items)) {
				this.notice = '日帰りは同じ日、宿泊は到着日から出発日までの利用を組み合わせてください。';
				return;
			}
			const session = await this.authorize(signal);
			const api = bookingClient(
				cart.facilityID,
				session.csrfToken,
				AbortSignal.any([signal, AbortSignal.timeout(15000)])
			);
			if (action === 'quote' && !this.locked) {
				const quote = await api.quote(cart);
				await this.authorize(signal);
				await this.remember({ stage: 'quoted', quote }, signal);
			} else if (
				action === 'hold' &&
				before &&
				(before.stage === 'quoted' || before.stage === 'holding')
			) {
				const quote = before.quote;
				if (before.stage === 'quoted' && Date.parse(quote.expiresAt) <= Date.now()) {
					this.now = Date.now();
					return;
				}
				const key = before.stage === 'holding' ? before.key : crypto.randomUUID();
				// Persist the operation before any stock can change. A lost response
				// must be retried with the same key, even after the quote expires.
				await this.remember({ stage: 'holding', quote, key }, signal);
				const hold = await api.hold(quote, key);
				await this.authorize(signal);
				await this.remember({ stage: 'held', quote, hold }, signal);
			} else if (before && 'hold' in before) {
				const { quote, hold } = before;
				if (action === 'reserve' && (before.stage === 'held' || before.stage === 'reserving')) {
					await this.remember({ stage: 'reserving', quote, hold }, signal);
					await api.reserve(quote, hold);
					await this.authorize(signal);
					await this.remember({ stage: 'pending', quote, hold }, signal);
				} else if (action === 'cancel') {
					await this.remember({ stage: 'cancelling', quote, hold }, signal);
					await api.cancel(hold);
					await this.authorize(signal);
					this.edit(cart, '仮押さえを解除しました。必要に応じて内容を変更できます。');
				}
			}
		} catch (error) {
			if (signal.aborted) return;
			const status = error instanceof BookingFailure ? error.status : 0;
			if (status === 401 || status === 403) {
				if (this.owner || before) this.lost();
				else {
					this.login = true;
					this.notice = '見積もりにはログインが必要です。';
				}
			} else if ([400, 404, 409, 413].includes(status)) {
				try {
					await this.authorize(signal);
				} catch (reason) {
					if (!signal.aborted) {
						if (reason instanceof BookingFailure) this.lost();
						else this.notice = 'セッションを確認できません。もう一度お試しください。';
					}
					return;
				}
				if (status === 400 || status === 413) {
					this.notice = '入力内容や利用条件を確認してください。';
					if (action === 'hold' && before?.stage === 'quoted') this.edit(cart, this.notice);
				} else if (action === 'hold' || action === 'quote') {
					this.edit(
						cart,
						status === 409
							? '在庫が変わったか、同じ施設で仮押さえ中です。空き状況を再確認してください。'
							: '空き状況や料金が変わりました。もう一度検索してください。'
					);
				} else if (before && 'hold' in before && Date.parse(before.hold.expiresAt) <= Date.now()) {
					this.edit(cart, '期限を過ぎ、処理できませんでした。新しい見積もりを取得してください。');
				} else
					this.notice =
						'予約の状態が変わったため処理できませんでした。取消や確定は確認できていません。';
			} else if (status === 429) {
				this.notice = 'リクエストが集中しています。少し待ってから再試行してください。';
			} else {
				this.notice = this.locked
					? '処理結果を確認できません。同じ操作をもう一度お試しください。'
					: '通信または一時保存に失敗しました。もう一度お試しください。';
			}
		} finally {
			if (!signal.aborted) {
				this.now = Date.now();
				this.busy = false;
			}
		}
	}
}
