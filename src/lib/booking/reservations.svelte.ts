import { readSession, type AuthSession } from '#lib/auth/client.js';
import {
	bookingClient,
	BookingFailure,
	canCheckout,
	type Detail,
	type Page,
	type Scope,
	type Summary
} from './client.js';
import { sameID } from './cart.js';
import { clearCart, readProgress } from './storage.js';
import { z } from 'zod';

type Action =
	| { type: 'list'; before?: string }
	| { type: 'detail'; selected: Summary }
	| { type: 'checkout'; selected: Summary }
	| { type: 'cancel'; selected: Summary };

// A booking leaves the earlier scope as soon as checkout starts. Its absence
// there must not look like a reason to book and pay again.
const checkElsewhere =
	'決済を始めた予約は「決済後も含むすべて」で確認できます。表示できない場合は、予約し直す前に施設にご確認ください。';

export class Reservations {
	page = $state.raw<Page | null>(null);
	detail = $state.raw<Detail | null>(null);
	confirming = $state.raw<Summary | null>(null);
	now = $state(0);
	busy = $state(false);
	notice = $state('');
	login = $state(false);
	facility = $state('');
	scope = $state<Scope>('before_checkout');
	private owner: AuthSession | null = null;
	private request = new AbortController();

	reset(message = '') {
		this.request.abort();
		this.page = null;
		this.detail = null;
		this.confirming = null;
		this.owner = null;
		this.busy = false;
		this.login = false;
		this.notice = message;
	}

	private lost() {
		this.reset('ログインが必要です。セッションを確認してから、もう一度検索してください。');
		this.login = true;
	}

	mount() {
		const pause = () => {
			if (this.owner || this.busy) this.reset('予約情報を閉じました。もう一度検索してください。');
		};
		const hide = () => {
			if (document.hidden) pause();
		};
		const tick = () => {
			this.now = Date.now();
			if (this.owner && this.now >= this.owner.expiresAtUnixSeconds * 1000) this.lost();
			if (this.confirming && this.now >= Date.parse(this.confirming.expiresAt))
				this.confirming = null;
		};
		tick();
		const timer = setInterval(tick, 1000);
		window.addEventListener('pagehide', pause);
		window.addEventListener('blur', pause);
		document.addEventListener('visibilitychange', hide);
		let sessions: BroadcastChannel | undefined;
		try {
			sessions = new BroadcastChannel('sauna.session');
			sessions.onmessage = pause;
		} catch {
			// Blur and session checks remain active when the browser blocks cross-tab messages.
		}
		return () => {
			sessions?.close();
			clearInterval(timer);
			window.removeEventListener('pagehide', pause);
			window.removeEventListener('blur', pause);
			document.removeEventListener('visibilitychange', hide);
			this.reset();
		};
	}

	private async authorize(signal: AbortSignal) {
		const current = await readSession(AbortSignal.any([signal, AbortSignal.timeout(12000)]));
		signal.throwIfAborted();
		if (
			!current ||
			Date.now() >= current.expiresAtUnixSeconds * 1000 ||
			(this.owner &&
				(this.owner.userID !== current.userID || this.owner.csrfToken !== current.csrfToken))
		)
			throw new BookingFailure(401);
		this.owner = current;
		return current;
	}

	async run(action: Action) {
		if (this.busy) return;
		const facilityID = this.facility.trim();
		if (!z.guid().safeParse(facilityID).success) {
			this.reset('施設の案内に記載された施設IDを入力してください。');
			return;
		}
		if (action.type === 'detail' && !this.page?.reservations.includes(action.selected)) return;
		if (
			(action.type === 'cancel' || action.type === 'checkout') &&
			((action.type === 'cancel'
				? this.confirming !== action.selected
				: this.confirming !== null) ||
				this.detail?.reservation !== action.selected ||
				!(action.type === 'cancel'
					? action.selected.actions.includes('cancel_hold')
					: canCheckout(action.selected)))
		)
			return;
		const scope = this.scope;
		this.confirming = null;
		this.busy = true;
		this.notice = '';
		this.login = false;
		this.request.abort();
		this.request = new AbortController();
		const signal = this.request.signal;
		try {
			const session = await this.authorize(signal);
			const api = bookingClient(
				facilityID,
				session.csrfToken,
				AbortSignal.any([signal, AbortSignal.timeout(15000)])
			);
			if (action.type === 'list') {
				const page = await api.list(scope, action.before);
				await this.authorize(signal);
				this.page = page;
				this.detail = null;
			} else if (action.type === 'detail') {
				const result = await api.detail(scope, action.selected);
				await this.authorize(signal);
				this.detail = result;
				if (this.page)
					this.page = {
						...this.page,
						reservations: this.page.reservations.map((value) =>
							value === action.selected ? result.reservation : value
						)
					};
			} else {
				if (Date.now() >= Date.parse(action.selected.expiresAt)) {
					this.notice = '仮押さえ期限を過ぎました。再検索して状態を確認してください。';
					return;
				}
				if (action.type === 'checkout') {
					const destination = await api.checkout(action.selected);
					signal.throwIfAborted();
					await forgetMatchingCart(action.selected, session.csrfToken, signal);
					await this.authorize(signal);
					if (
						this.detail?.reservation !== action.selected ||
						Date.now() >= Date.parse(action.selected.expiresAt)
					) {
						this.reset('仮押さえの期限や予約の状態が変わったため、決済画面を開けませんでした。');
						return;
					}
					// Navigation can leave this page active until the next response arrives.
					this.reset();
					try {
						window.location.assign(destination);
					} catch {
						this.notice = '決済画面を開けませんでした。支払いや予約の確定状況は不明です。';
					}
					return;
				}
				await api.cancel(action.selected);
				await this.authorize(signal);
				await forgetMatchingCart(action.selected, session.csrfToken, signal);
				signal.throwIfAborted();
				this.reset('予約を取り消しました。最新の状態は再検索して確認できます。');
			}
		} catch (error) {
			if (signal.aborted) return;
			const status = error instanceof BookingFailure ? error.status : 0;
			if (status === 401 || status === 403) this.lost();
			else if (status === 404 || status === 409)
				this.reset(
					'この予約は表示できないか、状態が変わりました。先頭から再検索してください。' +
						(scope === 'before_checkout' ? checkElsewhere : '')
				);
			else if (status === 429)
				this.reset('リクエストが集中しています。時間をおいて再検索してください。');
			else if (action.type === 'checkout')
				this.reset(
					'決済画面を開けませんでした。支払い状況は未確認です。もう一度検索してください。' +
						checkElsewhere
				);
			else if (action.type === 'cancel')
				this.reset('取消の結果を確認できません。再検索して予約の状態を確認してください。');
			else
				// Showing the narrower list here would look like the complete history.
				this.reset(
					scope === 'history'
						? '決済後も含む予約を取得できません。時間をおいて再検索するか、施設にご確認ください。決済前の予約は、表示する範囲を切り替えると確認できます。'
						: '予約を取得できません。時間をおいて再検索してください。'
				);
		} finally {
			if (!signal.aborted) {
				this.now = Date.now();
				this.busy = false;
			}
		}
	}
}

async function forgetMatchingCart(selected: Summary, token: string, signal: AbortSignal) {
	// Another tab may have made this reservation. Never discard an unrelated draft.
	try {
		const { progress } = await readProgress(token);
		if (
			!signal.aborted &&
			'hold' in progress &&
			sameID(progress.hold.facilityID, selected.facilityID) &&
			sameID(progress.hold.holdID, selected.holdID)
		)
			clearCart();
	} catch {
		// The history also works with no local cart, with storage blocked or after a fresh login.
	}
}
