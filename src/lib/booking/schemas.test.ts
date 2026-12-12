import { describe, expect, it } from 'vitest';
import { holdSchema, quoteRequestSchema, quoteSchema, reservationSchema } from './schemas.js';

const facilityID = '10000000-0000-4000-8000-000000000001';
const quoteID = '20000000-0000-4000-8000-000000000002';
const holdID = '30000000-0000-4000-8000-000000000003';
const issuedAt = '2100-01-01T05:50:00Z';
const expiresAt = '2100-01-01T06:00:00Z';
const visit = {
	productID: '40000000-0000-4000-8000-000000000004',
	startsAt: expiresAt,
	endsAt: '2100-01-01T07:00:00Z',
	tents: 0
};
const item = {
	...visit,
	kind: 'shared_sauna',
	units: '2',
	unitPriceMinor: '4503599627370497',
	totalMinor: '9007199254740994'
};
const quote = {
	facilityID,
	quoteID,
	people: 2,
	issuedAt,
	expiresAt,
	currency: 'JPY',
	totalMinor: item.totalMinor,
	guaranteed: false,
	items: [item]
};

describe('cart contracts', () => {
	it('accepts precise decimal integers and multi-line totals above Number.MAX_SAFE_INTEGER', () => {
		const tent = {
			...item,
			kind: 'day_tent',
			tents: 1,
			units: '1',
			unitPriceMinor: '1',
			totalMinor: '1'
		};
		const result = quoteSchema.parse({
			...quote,
			items: [item, tent],
			totalMinor: '9007199254740995'
		});
		expect(result.totalMinor).toBe('9007199254740995');
		expect(result.items[0].unitPriceMinor).toBe('4503599627370497');
		expect(quoteSchema.safeParse({ ...result, totalMinor: '9007199254740996' }).success).toBe(
			false
		);
	});
	it('validates line products even if the submitted grand total agrees with the incorrect line', () => {
		const changed = { ...item, totalMinor: '9007199254740995' };
		expect(
			quoteSchema.safeParse({ ...quote, totalMinor: changed.totalMinor, items: [changed] }).success
		).toBe(false);
	});
	it.each(['01', '1.0', '1e3', '-1', '1\n', '+1', '', '9223372036854775808', 1, null])(
		'rejects noncanonical or out-of-range amounts without throwing during validation (%#)',
		(value) => {
			for (const field of ['units', 'unitPriceMinor', 'totalMinor']) {
				expect(
					quoteSchema.safeParse({ ...quote, items: [{ ...item, [field]: value }] }).success
				).toBe(false);
			}
			expect(quoteSchema.safeParse({ ...quote, totalMinor: value }).success).toBe(false);
		}
	);
	it('keeps zero prices valid, units positive, and both magnitude bounds exact', () => {
		for (const totalMinor of ['0', '9223372036854775807']) {
			const line = {
				...item,
				kind: 'private_sauna',
				units: '1',
				unitPriceMinor: totalMinor,
				totalMinor
			};
			expect(quoteSchema.safeParse({ ...quote, items: [line], totalMinor }).success).toBe(true);
		}
		expect(
			quoteSchema.safeParse({
				...quote,
				items: [{ ...item, units: '0', totalMinor: '0' }],
				totalMinor: '0'
			}).success
		).toBe(false);
	});
	it('rejects unexpected fields, mismatched units, invalid intervals and guaranteed quotes', () => {
		for (const change of [
			{ guaranteed: true },
			{ expiresAt: issuedAt },
			{ expiresAt: '2100-01-01T06:00:01Z' },
			{ issuedAt: '2100-01-01T05:50:00.000Z' },
			{ items: [] },
			{ extra: true },
			{ people: 0 }
		])
			expect(quoteSchema.safeParse({ ...quote, ...change }).success).toBe(false);
		for (const change of [
			{ tents: 1 },
			{ kind: 'day_tent' },
			{ unknown: 1 },
			{ endsAt: visit.startsAt },
			{ endsAt: '2100-01-01T07:00:01Z' }
		]) {
			expect(quoteSchema.safeParse({ ...quote, items: [{ ...item, ...change }] }).success).toBe(
				false
			);
		}
	});
	it('accepts only a headcount and up to sixteen unpriced visits', () => {
		expect(quoteRequestSchema.safeParse({ people: 1, items: Array(16).fill(visit) }).success).toBe(
			true
		);
		expect(quoteRequestSchema.safeParse({ people: 1, items: Array(17).fill(visit) }).success).toBe(
			false
		);
		expect(quoteRequestSchema.safeParse({ people: 1, items: [item] }).success).toBe(false);
	});
	it('admits only positive hold intervals and unpaid pending reservations', () => {
		const hold = { facilityID, quoteID, holdID, createdAt: issuedAt, expiresAt };
		expect(holdSchema.safeParse(hold).success).toBe(true);
		expect(holdSchema.safeParse({ ...hold, expiresAt: issuedAt }).success).toBe(false);
		const pending = {
			facilityID,
			holdID,
			reservationID: quoteID,
			status: 'pending_payment',
			paymentStatus: 'not_started',
			expiresAt,
			currency: 'JPY',
			totalMinor: '0'
		};
		expect(reservationSchema.safeParse(pending).success).toBe(true);
		for (const change of [
			{ status: 'confirmed' },
			{ paymentStatus: 'paid' },
			{ checkoutURL: 'https://example.invalid' }
		]) {
			expect(reservationSchema.safeParse({ ...pending, ...change }).success).toBe(false);
		}
	});
});
