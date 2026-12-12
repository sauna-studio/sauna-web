import { expect, it } from 'vitest';
import {
	addItem,
	cartBody,
	connectedDates,
	matchesCart,
	matchesHold,
	money,
	type Line,
	type Cart,
	type Quote
} from './cart.js';

const facilityID = 'aaaaaaaa-0000-4000-8000-000000000001';
const people = 3;
const line: Line = {
	name: '共用',
	kind: 'shared_sauna',
	productID: 'bbbbbbbb-0000-4000-8000-000000000001',
	startsAt: '2033-01-01T14:00:00Z',
	endsAt: '2033-01-01T15:00:00Z',
	tents: 0
};
const tent: Line = {
	name: 'テント',
	kind: 'overnight_tent',
	productID: 'cccccccc-0000-4000-8000-000000000001',
	startsAt: '2032-12-31T06:00:00Z',
	endsAt: '2033-01-01T01:00:00Z',
	tents: 2
};
const cart: Cart = { facilityID, people, items: [line] };
const product = {
	id: line.productID,
	facilityID,
	name: line.name,
	kind: line.kind,
	published: true as const,
	capacity: 5,
	minimumDurationMinutes: 30,
	maximumDurationMinutes: 180,
	minimumNights: 0,
	maximumNights: 0
};
const search = {
	facilityID,
	people,
	kind: line.kind,
	startsAt: line.startsAt,
	endsAt: line.endsAt
};
it('keeps exact server units, prices and product names out of requests', () => {
	expect(cartBody(cart)).toEqual({
		people,
		items: [{ productID: line.productID, startsAt: line.startsAt, endsAt: line.endsAt, tents: 0 }]
	});
	expect(money('9007199254740993', 'JPY')).toBe('9,007,199,254,740,993円');
	expect(money('199', 'USD')).toBe('199 USD（最小単位）');
});
it('requires one facility and party, rejects overlap, allows adjacent slots', () => {
	expect(addItem(null, search, product, 0, 5)).toEqual(cart);
	expect(addItem(cart, search, product, 0, 5)).toMatch('重なって');
	expect(addItem(cart, { ...search, people: 2 }, product, 0, 5)).toMatch('人数');
	expect(addItem({ ...cart, facilityID: line.productID }, search, product, 0, 5)).toMatch('施設');
	expect(
		addItem(
			cart,
			{ ...search, startsAt: line.endsAt, endsAt: '2033-01-01T16:00:00Z' },
			product,
			0,
			5
		)
	).toHaveProperty('items.length', 2);
	expect(addItem({ ...cart, items: Array(16).fill(line) }, search, product, 0, 5)).toMatch('16件');
});
it.each(['day_tent', 'overnight_tent'] as const)(
	'changes only the matching %s line at the cart limit',
	(kind) => {
		const selection = { ...tent, kind };
		const previous = {
			...cart,
			items: [
				line,
				selection,
				...Array.from({ length: 14 }, (_, i) => ({
					...line,
					productID: 'aaaaaaaa-0000-4000-8000-' + String(i).padStart(12, '0')
				}))
			]
		};
		const request = { ...search, startsAt: selection.startsAt, endsAt: selection.endsAt, kind };
		const offer = { ...product, id: selection.productID.toUpperCase(), kind, name: selection.name };
		expect(addItem(previous, request, offer, 2, 3)).toBe(previous);
		expect(addItem(previous, request, offer, 3, 3)).toEqual({
			...previous,
			items: previous.items.with(1, { ...selection, tents: 3 })
		});
		expect(previous.items[1].tents).toBe(2);
	}
);
it('keeps search availability, facility, party, kind and both timestamps as boundaries for tent edits', () => {
	const previous = { ...cart, items: [tent] };
	const request = { ...search, startsAt: tent.startsAt, endsAt: tent.endsAt, kind: tent.kind };
	const offer = { ...product, id: tent.productID, kind: tent.kind, name: tent.name };
	for (const quantity of [0, -1, 1.5, 4, NaN]) {
		expect(addItem(previous, request, offer, quantity, 3)).toMatch('張数');
	}
	expect(addItem(previous, { ...request, people: 2 }, offer, 3, 3)).toMatch('人数');
	expect(addItem({ ...previous, facilityID: line.productID }, request, offer, 3, 3)).toMatch(
		'施設'
	);
	expect(addItem(previous, { ...request, startsAt: '2032-12-31T07:00:00Z' }, offer, 3, 3)).toMatch(
		'重なって'
	);
	expect(addItem(previous, { ...request, endsAt: '2033-01-01T03:00:00Z' }, offer, 3, 3)).toMatch(
		'重なって'
	);
	expect(
		addItem(previous, { ...request, kind: 'day_tent' }, { ...offer, kind: 'day_tent' }, 3, 3)
	).toMatch('重なって');
});
it('covers checkout day in JST, independent of selection order, without letting midnight extend a day visit', () => {
	expect(connectedDates([])).toBe(false);
	expect(connectedDates([line, tent])).toBe(true);
	expect(connectedDates([tent, line])).toBe(true);
	const tomorrow = { ...line, startsAt: line.endsAt, endsAt: '2033-01-01T16:00:00Z' };
	expect(connectedDates([tent, tomorrow])).toBe(false);
	expect(connectedDates([line, tomorrow])).toBe(false);
	expect(
		connectedDates([
			tent,
			{ ...tent, startsAt: '2033-01-01T06:00:00Z', endsAt: '2033-01-02T01:00:00Z' },
			tomorrow
		])
	).toBe(true);
});

const quote: Quote = {
	facilityID: facilityID.toUpperCase(),
	people,
	quoteID: 'dddddddd-0000-4000-8000-000000000001',
	issuedAt: '2032-01-01T00:00:00Z',
	expiresAt: '2032-01-01T00:10:00Z',
	guaranteed: false,
	currency: 'JPY',
	totalMinor: '3000',
	items: [
		{
			...cartBody(cart).items[0],
			productID: line.productID.toUpperCase(),
			kind: line.kind,
			unitPriceMinor: '1000',
			units: '3',
			totalMinor: '3000'
		}
	]
};
it('binds a quote to every submitted item, kind, facility and party', () => {
	expect(matchesCart(cart, quote)).toBe(true);
	for (const change of [
		{ productID: facilityID },
		{ startsAt: tent.startsAt },
		{ endsAt: tent.endsAt },
		{ kind: tent.kind },
		{ tents: 2 }
	]) {
		expect(matchesCart(cart, { ...quote, items: [{ ...quote.items[0], ...change }] })).toBe(false);
	}
	expect(matchesCart(cart, { ...quote, people: 2 })).toBe(false);
	expect(matchesCart(cart, { ...quote, facilityID: line.productID })).toBe(false);
	expect(matchesCart(cart, { ...quote, items: [] })).toBe(false);
});
it('checks that holds were started during this quote and never outlast the first use', () => {
	const hold = {
		facilityID,
		quoteID: quote.quoteID,
		holdID: 'eeeeeeee-0000-4000-8000-000000000001',
		createdAt: quote.issuedAt,
		expiresAt: '2032-01-01T00:15:00Z'
	};
	expect(matchesHold(quote, hold)).toBe(true);
	for (const change of [
		{ quoteID: facilityID },
		{ facilityID: hold.holdID },
		{ createdAt: quote.expiresAt },
		{ expiresAt: line.endsAt }
	])
		expect(matchesHold(quote, { ...hold, ...change })).toBe(false);
});
