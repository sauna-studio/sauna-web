import { z } from 'zod';
import type { components } from '#lib/api/schema.js';
import { quoteRequestSchema, quoteSchema, holdSchema } from './schemas.js';

type Schemas = components['schemas'];
export type Quote = Schemas['CartQuoteResponse'];
export type Hold = Schemas['InventoryHoldResponse'];

const lineSchema = quoteRequestSchema.shape.items.element
	.extend({
		name: z.string().trim().min(1).max(400),
		kind: z.enum(['shared_sauna', 'private_sauna', 'day_tent', 'overnight_tent'])
	})
	.refine((item) => item.startsAt < item.endsAt && item.kind.endsWith('_tent') === item.tents > 0);
export const cartSchema = z.strictObject({
	facilityID: z.guid(),
	people: z.int32().positive(),
	items: z
		.array(lineSchema)
		.min(1)
		.max(16)
		.refine(
			(items) =>
				new Set(items.map((item) => item.productID.toLowerCase() + item.startsAt)).size ===
				items.length
		)
});
export type Line = z.infer<typeof lineSchema>;
export type Cart = z.infer<typeof cartSchema>;
export type Search = Omit<Schemas['CartQuoteItemRequest'], 'productID' | 'tents'> &
	Pick<Cart, 'facilityID' | 'people'> & { kind: Line['kind'] };
export const sameID = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const calendar = new Intl.DateTimeFormat('sv-SE', {
	timeZone: 'Asia/Tokyo',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit'
});
const clock = new Intl.DateTimeFormat('ja-JP', {
	timeZone: 'Asia/Tokyo',
	hourCycle: 'h23',
	hour: '2-digit',
	minute: '2-digit'
});
const day = (s: string) => calendar.format(new Date(s));
export const displayTime = (s: string) => day(s) + ' ' + clock.format(new Date(s));
export function interval(line: Pick<Line, 'startsAt' | 'endsAt'>) {
	return (
		displayTime(line.startsAt) +
		' 〜 ' +
		(day(line.startsAt) === day(line.endsAt)
			? clock.format(new Date(line.endsAt))
			: displayTime(line.endsAt))
	);
}
export function money(amount: string, currency: string) {
	const digits = BigInt(amount).toLocaleString('ja-JP');
	return currency === 'JPY' ? digits + '円' : digits + ' ' + currency + '（最小単位）';
}

export function matchingTent(
	cart: Cart | null,
	search: Search,
	product: Schemas['ProductOffering']
) {
	if (
		!cart ||
		!search.kind.endsWith('_tent') ||
		product.kind !== search.kind ||
		!sameID(cart.facilityID, search.facilityID) ||
		!sameID(product.facilityID, search.facilityID) ||
		cart.people !== search.people
	)
		return;
	return cart.items.find(
		(item) =>
			item.kind === search.kind &&
			sameID(item.productID, product.id) &&
			item.startsAt === search.startsAt &&
			item.endsAt === search.endsAt
	);
}

export function addItem(
	cart: Cart | null,
	search: Search,
	product: Schemas['ProductOffering'],
	tents: number,
	remaining: number
): Cart | string {
	if (!sameID(product.facilityID, search.facilityID) || product.kind !== search.kind)
		return '検索をやり直してください。';
	if (cart && !sameID(cart.facilityID, search.facilityID))
		return '同じ施設の商品を選ぶか、カートを空にしてください。';
	if (cart && cart.people !== search.people) return 'カートと同じ人数で検索してください。';
	const existing = matchingTent(cart, search, product);
	if (!existing && cart && cart.items.length >= 16) return '一度に選べるのは16件までです。';
	const { startsAt, endsAt, kind, facilityID, people } = search;
	const line = lineSchema.safeParse({
		productID: product.id,
		name: product.name,
		kind,
		startsAt,
		endsAt,
		tents
	});
	if (!line.success || !Number.isSafeInteger(remaining) || tents > remaining)
		return '利用日時とテントの張数を確認してください。';
	const items = cart?.items ?? [];
	if (
		items.some(
			(i) =>
				i !== existing &&
				sameID(i.productID, product.id) &&
				i.startsAt < endsAt &&
				startsAt < i.endsAt
		)
	)
		return '同じ商品の利用時間が重なっています。利用日時を確認してください。';
	if (cart && existing) {
		if (existing.tents === tents) return cart;
		return { ...cart, items: items.with(items.indexOf(existing), { ...existing, tents }) };
	}
	return { facilityID, people, items: [...items, line.data] };
}

export function cartBody(cart: Cart): Schemas['CartQuoteRequest'] {
	return {
		people: cart.people,
		items: cart.items.map(({ productID, startsAt, endsAt, tents }) => ({
			productID,
			startsAt,
			endsAt,
			tents
		}))
	};
}
export function matchesCart(cart: Cart, quote: Quote) {
	return (
		sameID(cart.facilityID, quote.facilityID) &&
		cart.people === quote.people &&
		cart.items.length === quote.items.length &&
		cart.items.every((line, index) => {
			const item = quote.items[index];
			return (
				sameID(line.productID, item.productID) &&
				line.kind === item.kind &&
				line.startsAt === item.startsAt &&
				line.endsAt === item.endsAt &&
				line.tents === item.tents
			);
		})
	);
}
export function matchesHold(quote: Quote, hold: Hold) {
	return (
		sameID(quote.facilityID, hold.facilityID) &&
		sameID(quote.quoteID, hold.quoteID) &&
		hold.createdAt >= quote.issuedAt &&
		hold.createdAt < quote.expiresAt &&
		quote.items.every((i) => hold.expiresAt <= i.startsAt)
	);
}

export const recoverySchema = z
	.discriminatedUnion('stage', [
		z.strictObject({ stage: z.literal('holding'), quote: quoteSchema, key: z.uuid() }),
		z.strictObject({
			stage: z.enum(['held', 'reserving', 'pending', 'cancelling']),
			quote: quoteSchema,
			hold: holdSchema
		})
	])
	.refine((item) => item.stage === 'holding' || matchesHold(item.quote, item.hold));
export type Recovery = z.infer<typeof recoverySchema>;
export type Progress = Recovery | { stage: 'quoted'; quote: Quote };

export function connectedDates(items: Line[]) {
	if (!items.length) return false;
	const sorted = [...items].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
	let through = day(sorted[0].startsAt);
	for (const item of sorted) {
		if (day(item.startsAt) > through) return false;
		if (item.kind === 'overnight_tent' && day(item.endsAt) > through) through = day(item.endsAt);
	}
	return true;
}
