import createClient from 'openapi-fetch';
import { z } from 'zod';
import type { components, paths } from '#lib/api/schema.js';
import { BookingFailure } from './client.js';

type Schemas = components['schemas'];
export type Message = Schemas['BookingMessage'];
/** The latest messages come newest first, like older ones. Newer ones come oldest first. */
export type Range = { before?: number; after?: number };
/** Larger pages of long messages would not fit in one reply of the proxy. */
export const pageSize = 25;

const number = z.int32().positive();
const length = (text: string) => [...text].length;

export const messagePageSchema = z.strictObject({
	messages: z
		.array(
			z.strictObject({
				number,
				from: z.enum(['customer', 'facility']),
				text: z
					.string()
					.min(1)
					.refine((text) => length(text) <= 1000),
				sentAt: z.iso.datetime({ precision: 6 })
			})
		)
		.max(pageSize),
	more: z.boolean()
}) satisfies z.ZodType<Schemas['BookingMessagePage']>;
export const messageRequestSchema = z.strictObject({
	text: z
		.string()
		.min(1)
		.refine((text) => length(text) <= 4000)
}) satisfies z.ZodType<Schemas['BookingMessageRequest']>;
export const messageReceiptSchema = z.strictObject({ number }) satisfies z.ZodType<
	Schemas['BookingMessageReceipt']
>;

/** Numbers have no gaps, so a page that skips or repeats one cannot be trusted. */
export function matchesRange({ messages }: { messages: { number: number }[] }, range: Range) {
	const { before, after } = range;
	if (after !== undefined)
		return messages.every((item, index) => item.number === after + 1 + index);
	const newest = before === undefined ? messages[0]?.number : before - 1;
	return messages.every((item, index) => item.number === newest - index);
}

export const messageLimit = 1000;
/** The text as the API stores it, or what the customer has to change. */
export function messageText(raw: string): { text: string } | { problem: string; count: number } {
	const text = raw.replaceAll('\r\n', '\n').replaceAll('\t', ' ').trim();
	const count = length(text);
	if (count > messageLimit)
		return { problem: `${messageLimit}文字以内にしてください（いま${count}文字）。`, count };
	if (/\p{Cc}|\p{Cs}|\p{Zl}|\p{Zp}|\p{Bidi_Control}/u.test(text.replaceAll('\n', '')))
		return { problem: '使えない文字が含まれています。文字だけを入力し直してください。', count };
	if (!/[^\p{Z}\p{C}\p{Default_Ignorable_Code_Point}\u2800]/u.test(text))
		return { problem: 'メッセージを入力してください。', count };
	return { text };
}

export function messageClient(facilityID: string, reservationID: string, signal: AbortSignal) {
	const api = createClient<paths>({
		baseUrl: window.location.origin + '/booking/api',
		credentials: 'same-origin',
		redirect: 'error',
		cache: 'no-store',
		signal
	});
	const route = '/facilities/{facilityID}/reservations/{reservationID}/messages';
	const path = { facilityID, reservationID };
	const Origin = 'http://localhost:5173';
	return {
		async read(range: Range = {}) {
			const { response, data } = await api.GET(route, {
				params: { path, header: { Origin }, query: { limit: pageSize, ...range } }
			});
			if (response.status !== 200) throw new BookingFailure(response.status);
			const page = messagePageSchema.parse(data);
			if (!matchesRange(page, range)) throw new BookingFailure(503);
			return page;
		},
		async send(text: string, key: string, csrf: string) {
			const { response, data } = await api.POST(route, {
				params: { path, header: { Origin, 'X-Sauna-CSRF': csrf, 'Idempotency-Key': key } },
				body: { text }
			});
			if (response.status !== 200) throw new BookingFailure(response.status);
			return messageReceiptSchema.parse(data).number;
		}
	};
}
