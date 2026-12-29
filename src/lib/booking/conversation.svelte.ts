import type { AuthSession } from '#lib/auth/client.js';
import { sameID } from './cart.js';
import { BookingFailure, type Summary } from './client.js';
import { messageClient, messageText, type Message } from './messages.js';

type Access = {
	/** Rejects when the session ended or belongs to somebody else. */
	authorize(signal: AbortSignal): Promise<AuthSession>;
	lost(): void;
	readonly userID: string | undefined;
};
type Draft = { reservationID: string; userID: string; text: string; key: string | null };
type Booking = Pick<Summary, 'facilityID' | 'reservationID'>;

// The API shares one request limit among all customers.
const interval = 60_000;
const outdated = '新しいメッセージを確認できていません。通信状況をご確認ください。';

/**
 * The messages of the open booking. Everything stays in memory only. Reads do not check the
 * session again, because the API answers them for nobody but the person who made the booking.
 */
export class Conversation {
	/** Oldest first. */
	messages = $state.raw<Message[]>([]);
	hasEarlier = $state(false);
	loaded = $state(false);
	busy = $state(false);
	notice = $state('');
	text = $state('');
	/** Set once the text was sent and until the result is known. Repeating it cannot save it twice. */
	key = $state<string | null>(null);
	/** Closing the page must not lose what the same person wrote. */
	private drafts: Draft[] = [];
	private booking: Booking | null = null;
	private userID = '';
	private request = new AbortController();
	private checking = false;

	constructor(private access: Access) {}

	open(booking: Booking) {
		this.booking = booking;
		this.userID = this.access.userID ?? '';
		const own = (draft: Draft) => sameID(draft.reservationID, booking.reservationID);
		const draft = this.drafts.find(own);
		this.drafts = this.drafts.filter((other) => !own(other));
		if (draft && draft.userID === this.userID) {
			this.text = draft.text;
			this.key = draft.key;
		}
		const timer = setInterval(() => void this.check(), interval);
		void this.load();
		return () => {
			clearInterval(timer);
			this.close();
		};
	}

	private close() {
		if (this.booking && this.userID && (this.key || this.text.trim())) {
			const { userID, text, key } = this;
			this.drafts.push({ reservationID: this.booking.reservationID, userID, text, key });
		}
		this.request.abort();
		this.booking = null;
		this.messages = [];
		this.hasEarlier = false;
		this.loaded = false;
		this.busy = false;
		this.checking = false;
		this.notice = '';
		this.text = '';
		this.key = null;
	}

	private begin() {
		this.request.abort();
		this.request = new AbortController();
		return this.request.signal;
	}

	private client(signal: AbortSignal) {
		if (!this.booking) throw new BookingFailure(404);
		const { facilityID, reservationID } = this.booking;
		return messageClient(
			facilityID,
			reservationID,
			AbortSignal.any([signal, AbortSignal.timeout(15_000)])
		);
	}

	/** Runs one action of the person. It replaces a check in the background. */
	private async act(
		work: (signal: AbortSignal) => Promise<void>,
		failed: (status: number) => string
	) {
		if (this.busy || !this.booking) return;
		const signal = this.begin();
		this.busy = true;
		this.notice = '';
		try {
			await work(signal);
		} catch (error) {
			if (signal.aborted) return;
			const status = error instanceof BookingFailure ? error.status : 0;
			if (status === 401 || status === 403) this.access.lost();
			else this.notice = failed(status);
		} finally {
			if (!signal.aborted) this.busy = false;
		}
	}

	load() {
		return this.act(
			async (signal) => {
				const page = await this.client(signal).read();
				signal.throwIfAborted();
				this.messages = page.messages.toReversed();
				this.hasEarlier = page.more;
				this.loaded = true;
			},
			(status) =>
				status === 404
					? 'この予約のメッセージは表示できません。'
					: 'メッセージを取得できませんでした。時間をおいて、もう一度お試しください。'
		);
	}

	loadEarlier() {
		return this.act(
			async (signal) => {
				const before = this.messages[0]?.number;
				if (!before) return;
				const page = await this.client(signal).read({ before });
				signal.throwIfAborted();
				this.messages = [...page.messages.toReversed(), ...this.messages];
				this.hasEarlier = page.more;
			},
			() => '以前のメッセージを取得できませんでした。もう一度お試しください。'
		);
	}

	/** Appends every message after the last one. Returns whether the facility wrote any of them. */
	private async readNewer(signal: AbortSignal) {
		const api = this.client(signal);
		let replied = false;
		for (let more = true; more;) {
			const page = await api.read({ after: this.messages.at(-1)?.number ?? 0 });
			signal.throwIfAborted();
			this.messages = [...this.messages, ...page.messages];
			replied ||= page.messages.some(({ from }) => from === 'facility');
			more = page.more && page.messages.length > 0;
		}
		return replied;
	}

	private async check() {
		if (this.busy || this.checking || !this.loaded) return;
		this.checking = true;
		const signal = this.begin();
		try {
			const replied = await this.readNewer(signal);
			if (replied) this.notice = '施設から新しいメッセージが届きました。';
			else if (this.notice === outdated) this.notice = '';
		} catch (error) {
			if (signal.aborted) return;
			if (error instanceof BookingFailure && [401, 403].includes(error.status)) this.access.lost();
			// The next check tries again. Until then the list may be out of date.
			else this.notice = outdated;
		} finally {
			this.checking = false;
		}
	}

	send() {
		const checked = messageText(this.text);
		if ('problem' in checked) {
			this.notice = checked.problem;
			return Promise.resolve();
		}
		const resent = this.key !== null;
		return this.act(
			async (signal) => {
				const session = await this.access.authorize(signal);
				const key = (this.key ??= crypto.randomUUID());
				try {
					await this.client(signal).send(checked.text, key, session.csrfToken);
				} catch (error) {
					signal.throwIfAborted();
					// Only the first attempt can prove that nothing was saved.
					const status = error instanceof BookingFailure ? error.status : 0;
					if (!resent && [400, 401, 403, 404, 409, 413, 429].includes(status)) this.key = null;
					throw error;
				}
				signal.throwIfAborted();
				this.text = '';
				this.key = null;
				this.notice = '送信しました。';
				try {
					await this.readNewer(signal);
				} catch (error) {
					signal.throwIfAborted();
					if (error instanceof BookingFailure && [401, 403].includes(error.status)) throw error;
					this.notice = '送信しました。表示を更新できなかったため、少し待ってからご確認ください。';
				}
			},
			(status) => {
				const crowded =
					'短い時間に送信が集中しているか、1時間に送れる件数を超えました。時間をおいてお試しください。';
				if (this.key) return status === 429 ? crowded : '';
				if (status === 429) return '送信していません。' + crowded;
				if (status === 400) return '送信していません。内容を見直してください。';
				if (status === 0) return '送信していません。通信状況を確認して、もう一度お試しください。';
				return '送信していません。この予約にはメッセージを送れない状態です。';
			}
		);
	}

	/** Gives up on an attempt with an unknown result, so that another text can be written. */
	abandon() {
		if (this.busy) return;
		this.key = null;
		this.text = '';
		this.notice = '送り直しをやめました。先ほどのメッセージは、すでに届いている場合があります。';
	}
}
