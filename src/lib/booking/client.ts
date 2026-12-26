import createClient from 'openapi-fetch';
import type { components, paths } from '#lib/api/schema.js';
import {
	cartBody,
	matchesCart,
	matchesHold,
	sameID,
	type Cart,
	type Quote,
	type Hold
} from './cart.js';
import type { z } from 'zod';
import {
	cancellationPreviewSchema,
	cancellationReceiptSchema,
	checkoutSchema,
	type pendingCancellationSchema,
	quoteSchema,
	holdSchema,
	reservationSchema,
	reservationPageSchema,
	reservationDetailSchema,
	reservationHistoryPageSchema,
	reservationHistoryDetailSchema
} from './schemas.js';

export class BookingFailure extends Error {
	constructor(readonly status: number) {
		super('Booking request failed');
	}
}
type Schemas = components['schemas'];
export type Scope = 'before_checkout' | 'history';
export type Summary = Schemas['ReservationHistoryEntry'];
export type Page = Pick<Schemas['ReservationHistoryPage'], 'reservations' | 'nextBefore'>;
export type CancellationOffer = Schemas['CancellationPreview'];
export type PendingCancellation = z.infer<typeof pendingCancellationSchema>;
export type Detail = Pick<Schemas['ReservationHistoryDetail'], 'reservation' | 'items'>;

// The earlier scope has no actions of its own. Every pending booking in it
// has no checkout attempt, so these are the operations that the page offers.
function beforeCheckout(value: Schemas['ReservationSummary']): Summary {
	const actions: Summary['actions'] =
		value.status !== 'pending_payment'
			? []
			: value.totalMinor === '0'
				? ['cancel_hold']
				: ['start_checkout', 'cancel_hold'];
	return { ...value, refundStatus: 'none', needsReview: false, actions };
}

// A reply that arrives late must not reopen a booking that was already closed.
function regresses(from: Summary, to: Summary) {
	if (to.status === 'under_review' || from.status === 'under_review') return false;
	return (
		(to.status === 'pending_payment' && from.status !== 'pending_payment') ||
		(to.paymentStatus === 'not_started' && from.paymentStatus === 'checkout_started') ||
		(from.status === 'cancelled' && to.status !== 'cancelled')
	);
}
export const canCheckout = ({ actions }: Summary) =>
	actions.includes('start_checkout') || actions.includes('resume_checkout');
const origin = 'http://localhost:5173' as const;
function verify(response: Response, status = 200) {
	if (response.status !== status) throw new BookingFailure(response.status);
}
function verifyReceipt(pending: PendingCancellation, data: unknown) {
	const receipt = cancellationReceiptSchema.parse(data);
	if (
		receipt.currency !== pending.currency ||
		receipt.feeMinor !== pending.feeMinor ||
		receipt.refundMinor !== pending.refundMinor
	)
		throw new BookingFailure(503);
}
export function bookingClient(facilityID: string, csrf: string, signal: AbortSignal) {
	const api = createClient<paths>({
		baseUrl: window.location.origin + '/booking/api',
		credentials: 'same-origin',
		redirect: 'error',
		cache: 'no-store',
		signal
	});
	const header = { Origin: origin, 'X-Sauna-CSRF': csrf } as const;
	const path = { facilityID };
	return {
		async quote(cart: Cart) {
			if (!sameID(facilityID, cart.facilityID)) throw new BookingFailure(400);
			const { response, data } = await api.POST('/facilities/{facilityID}/cart-quotes', {
				params: { path, header },
				body: cartBody(cart)
			});
			verify(response);
			const quote = quoteSchema.parse(data);
			if (!matchesCart(cart, quote)) throw new BookingFailure(503);
			return quote;
		},
		async hold(quote: Quote, key: string) {
			if (!sameID(facilityID, quote.facilityID)) throw new BookingFailure(400);
			const { response, data } = await api.POST('/facilities/{facilityID}/inventory-holds', {
				params: { path, header: { ...header, 'Idempotency-Key': key } },
				body: { quoteID: quote.quoteID }
			});
			verify(response);
			const hold = holdSchema.parse(data);
			if (!matchesHold(quote, hold)) throw new BookingFailure(503);
			return hold;
		},
		async reserve(quote: Quote, hold: Hold) {
			if (!sameID(facilityID, quote.facilityID) || !matchesHold(quote, hold))
				throw new BookingFailure(400);
			const { response, data } = await api.POST('/facilities/{facilityID}/reservations', {
				params: { path, header },
				body: { holdID: hold.holdID }
			});
			verify(response);
			const pending = reservationSchema.parse(data);
			if (
				!sameID(pending.facilityID, facilityID) ||
				!sameID(pending.holdID, hold.holdID) ||
				pending.expiresAt !== hold.expiresAt ||
				pending.currency !== quote.currency ||
				pending.totalMinor !== quote.totalMinor
			)
				throw new BookingFailure(503);
		},
		async list(scope: Scope, before?: string): Promise<Page> {
			const { response, data } = await api.GET('/facilities/{facilityID}/reservations', {
				params: {
					path,
					header: { Origin: origin },
					query: { scope, limit: 10, before }
				}
			});
			verify(response);
			const page =
				scope === 'history'
					? reservationHistoryPageSchema.parse(data)
					: reservationPageSchema.parse(data);
			if (
				page.reservations.some(
					(item) =>
						!sameID(item.facilityID, facilityID) || (before && sameID(before, item.reservationID))
				)
			)
				throw new BookingFailure(503);
			return {
				reservations: 'scope' in page ? page.reservations : page.reservations.map(beforeCheckout),
				nextBefore: page.nextBefore
			};
		},
		async detail(scope: Scope, selected: Summary): Promise<Detail> {
			if (!sameID(selected.facilityID, facilityID)) throw new BookingFailure(400);
			const { response, data } = await api.GET(
				'/facilities/{facilityID}/reservations/{reservationID}',
				{
					params: {
						path: { ...path, reservationID: selected.reservationID },
						header: { Origin: origin },
						query: { scope }
					}
				}
			);
			verify(response);
			const detail =
				scope === 'history'
					? reservationHistoryDetailSchema.parse(data)
					: reservationDetailSchema.parse(data);
			const record = 'scope' in detail ? detail.reservation : beforeCheckout(detail.reservation);
			if (
				!sameID(record.facilityID, facilityID) ||
				!sameID(record.reservationID, selected.reservationID) ||
				!sameID(record.holdID, selected.holdID) ||
				record.totalMinor !== selected.totalMinor ||
				record.currency !== selected.currency ||
				record.expiresAt !== selected.expiresAt ||
				record.createdAt !== selected.createdAt ||
				regresses(selected, record)
			)
				throw new BookingFailure(503);
			return { reservation: record, items: detail.items };
		},
		async checkout(selected: Summary) {
			if (
				!sameID(selected.facilityID, facilityID) ||
				!canCheckout(selected) ||
				selected.totalMinor === '0' ||
				Date.now() >= Date.parse(selected.expiresAt)
			)
				throw new BookingFailure(409);
			const { response, data } = await api.POST('/facilities/{facilityID}/checkout-sessions', {
				params: { path, header },
				body: { reservationID: selected.reservationID }
			});
			verify(response);
			const result = checkoutSchema.safeParse(data);
			if (
				!result.success ||
				!sameID(result.data.reservationID, selected.reservationID) ||
				result.data.expiresAt !== selected.expiresAt
			)
				throw new BookingFailure(503);
			return result.data.checkoutURL;
		},
		async previewCancellation({ reservation, items }: Detail) {
			if (!sameID(reservation.facilityID, facilityID)) throw new BookingFailure(400);
			const { response, data } = await api.POST(
				'/facilities/{facilityID}/reservation-cancellations/preview',
				{ params: { path, header }, body: { reservationID: reservation.reservationID } }
			);
			verify(response);
			const offer = cancellationPreviewSchema.parse(data);
			const first = Math.min(...items.map((item) => Date.parse(item.startsAt)));
			if (
				offer.currency !== reservation.currency ||
				BigInt(offer.feeMinor) + BigInt(offer.refundMinor) !== BigInt(reservation.totalMinor) ||
				Date.parse(offer.firstUseAt) !== first
			)
				throw new BookingFailure(503);
			return offer;
		},
		async requestCancellation(pending: PendingCancellation) {
			const { reservationID, requestID, currency, feeMinor, refundMinor } = pending;
			if (!sameID(pending.facilityID, facilityID)) throw new BookingFailure(400);
			const { response, data } = await api.POST(
				'/facilities/{facilityID}/reservation-cancellations',
				{
					params: { path, header: { ...header, 'Idempotency-Key': requestID } },
					body: { reservationID, currency, feeMinor, refundMinor }
				}
			);
			verify(response);
			verifyReceipt(pending, data);
		},
		async cancellationReceipt(pending: PendingCancellation) {
			const { reservationID, requestID } = pending;
			if (!sameID(pending.facilityID, facilityID)) throw new BookingFailure(400);
			const { response, data } = await api.POST(
				'/facilities/{facilityID}/reservation-cancellations/receipt',
				{ params: { path, header }, body: { reservationID, requestID } }
			);
			verify(response);
			verifyReceipt(pending, data);
		},
		async cancel(hold: Pick<Hold, 'facilityID' | 'holdID'>) {
			if (!sameID(facilityID, hold.facilityID)) throw new BookingFailure(400);
			const { response } = await api.POST(
				'/facilities/{facilityID}/inventory-holds/{holdID}/cancel',
				{ params: { path: { ...path, holdID: hold.holdID }, header } }
			);
			verify(response, 204);
		}
	};
}
