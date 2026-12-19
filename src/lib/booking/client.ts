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
import {
	checkoutSchema,
	quoteSchema,
	holdSchema,
	reservationSchema,
	reservationPageSchema,
	reservationDetailSchema
} from './schemas.js';

export class BookingFailure extends Error {
	constructor(readonly status: number) {
		super('Booking request failed');
	}
}
export type Summary = components['schemas']['ReservationSummary'];
const origin = 'http://localhost:5173' as const;
function verify(response: Response, status = 200) {
	if (response.status !== status) throw new BookingFailure(response.status);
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
		async list(before?: string) {
			const { response, data } = await api.GET('/facilities/{facilityID}/reservations', {
				params: {
					path,
					header: { Origin: origin },
					query: { scope: 'before_checkout', limit: 10, before }
				}
			});
			verify(response);
			const page = reservationPageSchema.parse(data);
			if (
				page.reservations.some(
					(item) =>
						!sameID(item.facilityID, facilityID) || (before && sameID(before, item.reservationID))
				)
			)
				throw new BookingFailure(503);
			return page;
		},
		async detail(selected: Summary) {
			if (!sameID(selected.facilityID, facilityID)) throw new BookingFailure(400);
			const { response, data } = await api.GET(
				'/facilities/{facilityID}/reservations/{reservationID}',
				{
					params: {
						path: { ...path, reservationID: selected.reservationID },
						header: { Origin: origin },
						query: { scope: 'before_checkout' }
					}
				}
			);
			verify(response);
			const detail = reservationDetailSchema.parse(data);
			const record = detail.reservation;
			if (
				!sameID(record.facilityID, facilityID) ||
				!sameID(record.reservationID, selected.reservationID) ||
				!sameID(record.holdID, selected.holdID) ||
				record.totalMinor !== selected.totalMinor ||
				record.currency !== selected.currency ||
				record.expiresAt !== selected.expiresAt ||
				record.createdAt !== selected.createdAt ||
				(selected.status === 'cancelled' && record.status !== 'cancelled') ||
				(selected.status === 'expired' && record.status === 'pending_payment')
			)
				throw new BookingFailure(503);
			return detail;
		},
		async checkout(selected: Summary) {
			if (
				!sameID(selected.facilityID, facilityID) ||
				selected.status !== 'pending_payment' ||
				selected.paymentStatus !== 'not_started' ||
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
