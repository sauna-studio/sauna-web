import { readSession, type AuthSession } from '#lib/auth/client.js';
import {
	bookingClient,
	BookingFailure,
	canCheckout,
	type CancellationOffer,
	type Detail,
	type Page,
	type PendingCancellation,
	type Scope,
	type Summary
} from './client.js';
import { sameID } from './cart.js';
import {
	clearCart,
	forgetCancellation,
	readCancellation,
	readProgress,
	saveCancellation
} from './storage.js';
import { z } from 'zod';

type Action =
	| { type: 'list'; before?: string }
	| { type: 'detail'; selected: Summary }
	| { type: 'checkout'; selected: Summary }
	| { type: 'cancel'; selected: Summary }
	| { type: 'preview'; selected: Summary }
	| { type: 'apply'; offer: CancellationOffer }
	| { type: 'lookup'; pending: PendingCancellation }
	| { type: 'resend'; pending: PendingCancellation };

// A booking leaves the earlier scope as soon as checkout starts. Its absence
// there must not look like a reason to book and pay again.
const checkElsewhere =
	'決済を始めた予約は「決済後も含むすべて」で確認できます。表示できない場合は、予約し直す前に施設にご確認ください。';

const unknownResult =
	'取消の申請結果を確認できていません。もう一度検索し、予約の明細から申請結果を確認してください。';
// This text can outlive the session on a shared screen, so it names no amount.
const accepted = ({ refundMinor }: PendingCancellation) =>
	'取消を受け付けました。' +
	(refundMinor === '0'
		? '取消料がかかるため、返金はありません。'
		: '返金はまだ完了していません。返金の状況は「決済後も含むすべて」で確認できます。');

export class Reservations {
	page = $state.raw<Page | null>(null);
	detail = $state.raw<Detail | null>(null);
	confirming = $state.raw<Summary | null>(null);
	offer = $state.raw<CancellationOffer | null>(null);
	pending = $state.raw<PendingCancellation | null>(null);
	resendable = $state(false);
	now = $state(0);
	busy = $state(false);
	notice = $state('');
	login = $state(false);
	facility = $state('');
	scope = $state<Scope>('before_checkout');
	private owner: AuthSession | null = null;
	private request = new AbortController();
	private applying = false;
	private unsettled = false;

	reset(message = '') {
		this.request.abort();
		this.page = null;
		this.detail = null;
		this.confirming = null;
		this.offer = null;
		this.pending = null;
		this.resendable = false;
		this.applying = false;
		this.unsettled = false;
		this.owner = null;
		this.busy = false;
		this.login = false;
		this.notice = message;
	}

	/** Closes the data for an outside reason. An application in flight stays unknown. */
	interrupt(message = '') {
		if (this.applying || this.unsettled) this.unknown();
		else this.reset(message);
	}

	/** Later edits to the form must not remove this warning. Only a new search does. */
	private unknown() {
		this.reset(unknownResult);
		this.unsettled = true;
	}

	/** The person whose bookings are open. */
	get userID() {
		return this.owner?.userID;
	}

	lost() {
		const { applying } = this;
		this.reset(
			'ログインが必要です。セッションを確認してから、もう一度検索してください。' +
				(applying
					? '取消の申請結果は未確認です。「決済後も含むすべて」で予約の状況を確認してください。'
					: '')
		);
		this.login = true;
		this.unsettled = applying;
	}

	closeDetail() {
		this.detail = null;
		this.confirming = null;
		this.offer = null;
		this.pending = null;
		this.resendable = false;
		this.notice = '';
	}

	mount() {
		const pause = () => {
			if (this.owner || this.busy)
				this.interrupt('予約情報を閉じました。もう一度検索してください。');
		};
		const hide = () => {
			if (document.hidden) pause();
		};
		const tick = () => {
			this.now = Date.now();
			if (this.owner && this.now >= this.owner.expiresAtUnixSeconds * 1000) this.lost();
			if (this.confirming && this.now >= Date.parse(this.confirming.expiresAt))
				this.confirming = null;
			if (this.offer && this.now >= Date.parse(this.offer.firstUseAt)) {
				this.offer = null;
				this.notice = '最初の利用開始時刻を過ぎたため、この画面からは取消を申請できません。';
			}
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

	async authorize(signal: AbortSignal) {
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

	/** No visit of the open booking has started, including its zero-price lines. */
	get unused() {
		return !!this.detail?.items.every((item) => this.now < Date.parse(item.startsAt));
	}

	private canPreview(selected: Summary) {
		return (
			this.unused &&
			this.detail?.reservation === selected &&
			selected.actions.includes('preview_cancellation')
		);
	}

	/** An application whose result this tab never learned. A cancelled booking settles it. */
	private async unresolved(booking: Summary, token: string, signal: AbortSignal) {
		const pending = await readCancellation(booking, token);
		if (!pending || booking.status !== 'cancelled') return pending;
		await forgetCancellation(booking, token, signal);
		return null;
	}

	private async apply(
		api: ReturnType<typeof bookingClient>,
		action: Extract<Action, { type: 'apply' | 'resend' }>,
		token: string,
		signal: AbortSignal
	) {
		const booking = this.detail?.reservation;
		if (!booking) return;
		let pending: PendingCancellation;
		if (action.type === 'resend') pending = action.pending;
		else {
			const { currency, feeMinor, refundMinor } = action.offer;
			const { facilityID, reservationID } = booking;
			const requestID = crypto.randomUUID();
			pending = { facilityID, reservationID, requestID, currency, feeMinor, refundMinor };
			try {
				// Without the key a lost reply could never be looked up again.
				await saveCancellation(pending, token, signal);
			} catch {
				signal.throwIfAborted();
				this.notice =
					'申請の記録をこのブラウザーに保存できないため、取消を申請していません。施設にご連絡ください。';
				return;
			}
		}
		this.applying = true;
		try {
			await api.requestCancellation(pending);
		} catch (error) {
			signal.throwIfAborted();
			if (!(error instanceof BookingFailure) || error.status !== 409) throw error;
			if (!(await this.acceptedBefore(api, pending, signal))) {
				await forgetCancellation(pending, token, signal);
				this.reset(
					'取消を受け付けられませんでした。取消料や返金額、予約の状況が変わった可能性があります。もう一度検索して確認してください。'
				);
				return;
			}
		}
		await this.authorize(signal);
		await forgetCancellation(pending, token, signal);
		signal.throwIfAborted();
		this.reset(accepted(pending));
	}

	/**
	 * A 409 also covers a session that ended while the API waited for its locks, even if
	 * an earlier attempt with this key was accepted. Only a missing receipt for a session
	 * that is still valid settles it.
	 */
	private async acceptedBefore(
		api: ReturnType<typeof bookingClient>,
		pending: PendingCancellation,
		signal: AbortSignal
	) {
		await this.authorize(signal);
		try {
			await api.cancellationReceipt(pending);
			return true;
		} catch (error) {
			signal.throwIfAborted();
			if (!(error instanceof BookingFailure) || error.status !== 404) throw error;
			await this.authorize(signal);
			return false;
		}
	}

	private async lookup(
		api: ReturnType<typeof bookingClient>,
		pending: PendingCancellation,
		token: string,
		signal: AbortSignal
	) {
		try {
			await api.cancellationReceipt(pending);
		} catch (error) {
			signal.throwIfAborted();
			if (!(error instanceof BookingFailure) || error.status !== 404) throw error;
			// No receipt does not prove that the first application failed.
			await this.authorize(signal);
			this.resendable = true;
			this.notice =
				'この申請が受け付けられたことを確認できません。処理中の可能性があります。時間をおいて、もう一度確認してください。予約の状況が変わっている場合もあるため、予約の再検索もお試しください。';
			return;
		}
		await this.authorize(signal);
		await forgetCancellation(pending, token, signal);
		signal.throwIfAborted();
		this.reset(accepted(pending));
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
		if (action.type === 'preview' && (this.pending || !this.canPreview(action.selected))) return;
		if (action.type === 'apply' && (this.pending || this.offer !== action.offer)) return;
		if (
			(action.type === 'lookup' || action.type === 'resend') &&
			(this.pending !== action.pending || (action.type === 'resend' && !this.resendable))
		)
			return;
		const scope = this.scope;
		this.confirming = null;
		this.offer = null;
		this.unsettled = false;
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
				const pending = await this.unresolved(result.reservation, session.csrfToken, signal);
				signal.throwIfAborted();
				this.detail = result;
				this.pending = pending;
				this.resendable = false;
				if (this.page)
					this.page = {
						...this.page,
						reservations: this.page.reservations.map((value) =>
							value === action.selected ? result.reservation : value
						)
					};
			} else if (action.type === 'preview') {
				const { detail } = this;
				if (!detail) return;
				const offer = await api.previewCancellation(detail);
				await this.authorize(signal);
				this.offer = offer;
			} else if (action.type === 'lookup') {
				await this.lookup(api, action.pending, session.csrfToken, signal);
			} else if (action.type === 'apply' || action.type === 'resend') {
				await this.apply(api, action, session.csrfToken, signal);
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
			else if (this.applying || action.type === 'lookup') this.unknown();
			else if (action.type === 'preview' && status !== 429)
				this.reset(
					'取消料と返金予定額を確認できませんでした。取消は申請していません。もう一度検索して予約の状況を確認するか、施設にご連絡ください。'
				);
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
