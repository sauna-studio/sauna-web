import createClient from 'openapi-fetch';
import type { paths } from '#lib/api/schema.js';
import {
	cartBody,
	matchesCart,
	matchesHold,
	sameID,
	type Cart,
	type Quote,
	type Hold
} from './cart.js';
import { quoteSchema, holdSchema, reservationSchema } from './schemas.js';

export class BookingFailure extends Error {
	constructor(readonly status: number) {
		super('Booking request failed');
	}
}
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
	const header = { Origin: 'http://localhost:5173', 'X-Sauna-CSRF': csrf } as const;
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
		async cancel(hold: Hold) {
			if (!sameID(facilityID, hold.facilityID)) throw new BookingFailure(400);
			const { response } = await api.POST(
				'/facilities/{facilityID}/inventory-holds/{holdID}/cancel',
				{ params: { path: { ...path, holdID: hold.holdID }, header } }
			);
			verify(response, 204);
		}
	};
}
