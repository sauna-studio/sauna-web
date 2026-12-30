import { describe, expect, it } from 'vitest';
import {
	holdSchema,
	quoteRequestSchema,
	quoteSchema,
	reservationSchema,
	reservationDetailSchema,
	reservationHistoryDetailSchema,
	reservationHistoryPageSchema,
	reservationPageSchema
} from './schemas.js';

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

describe('before-checkout reservations', () => {
	const row = {
		facilityID,
		holdID,
		reservationID: 'abcdefab-0000-4000-8000-000000000010',
		status: 'pending_payment',
		paymentStatus: 'not_started',
		createdAt: issuedAt,
		expiresAt,
		currency: 'JPY',
		totalMinor: item.totalMinor
	};
	const second = {
		...row,
		reservationID: quoteID,
		holdID: 'abcdefab-0000-4000-8000-000000000011',
		status: 'expired'
	};
	const line = {
		productID: visit.productID,
		productName: '川辺のサウナ',
		startsAt: visit.startsAt,
		endsAt: visit.endsAt,
		quantity: 2,
		unitPriceMinor: item.unitPriceMinor,
		totalMinor: item.totalMinor
	};
	const detail = { reservation: row, items: [line] };

	it('accepts an empty page and preserves rows, terminal states and the last cursor', () => {
		expect(reservationPageSchema.parse({ reservations: [] })).toEqual({ reservations: [] });
		const page = {
			reservations: [second, { ...row, status: 'cancelled' }],
			nextBefore: row.reservationID.toUpperCase()
		};
		expect(reservationPageSchema.parse(page)).toEqual(page);
	});
	it('rejects duplicates, mixed facilities, reordered dates and unrelated cursors', () => {
		for (const invalid of [
			{ reservations: [], nextBefore: row.reservationID },
			{ reservations: [row], nextBefore: second.reservationID },
			{ reservations: [row], nextBefore: null },
			{ reservations: [row], userID: 'hidden' },
			{ reservations: [row, { ...second, reservationID: row.reservationID.toUpperCase() }] },
			{ reservations: [row, { ...second, holdID: row.holdID }] },
			{ reservations: [row, { ...second, facilityID: holdID }] },
			{ reservations: [row, { ...second, createdAt: '2100-01-01T05:50:01Z' }] },
			{
				reservations: Array.from({ length: 21 }, (_, i) => ({
					...row,
					reservationID: row.reservationID.slice(0, -2) + String(i).padStart(2, '0'),
					holdID: row.holdID.slice(0, -2) + String(i).padStart(2, '0')
				}))
			}
		])
			expect(reservationPageSchema.safeParse(invalid).success).toBe(false);
	});
	it('rejects invalid or private summary fields in both views', () => {
		for (const change of [
			{ reservationID: '' },
			{ holdID: 'unknown' },
			{ facilityID: 'unknown' },
			{ status: 'confirmed' },
			{ paymentStatus: 'paid' },
			{ createdAt: expiresAt },
			{ expiresAt: '2100-02-30T00:00:00Z' },
			{ currency: 'jpy' },
			{ totalMinor: '9223372036854775808' },
			{ totalMinor: 'invalid' },
			{ customerName: 'hidden' }
		]) {
			const reservation = { ...row, ...change };
			expect(reservationPageSchema.safeParse({ reservations: [reservation] }).success).toBe(false);
			expect(reservationDetailSchema.safeParse({ ...detail, reservation }).success).toBe(false);
		}
	});
	it('retains exact line totals and counts product names by Unicode code points', () => {
		const extra = {
			...line,
			productName: '♨'.repeat(199) + '🌊',
			quantity: 1,
			unitPriceMinor: '1',
			totalMinor: '1'
		};
		const precise = {
			reservation: { ...row, totalMinor: '9007199254740995' },
			items: [line, extra]
		};
		expect(reservationDetailSchema.parse(precise)).toEqual(precise);
		expect(reservationDetailSchema.safeParse({ ...precise, reservation: row }).success).toBe(false);
		const free = { ...line, quantity: 2147483647, unitPriceMinor: '0', totalMinor: '0' };
		const zero = { reservation: { ...row, totalMinor: '0' }, items: Array(16).fill(free) };
		expect(reservationDetailSchema.safeParse(zero).success).toBe(true);
		expect(
			reservationDetailSchema.safeParse({ ...zero, items: Array(17).fill(free) }).success
		).toBe(false);
	});
	it('rejects malformed snapshots even when the overall amount matches', () => {
		expect(reservationDetailSchema.safeParse({ ...detail, items: [] }).success).toBe(false);
		expect(reservationDetailSchema.safeParse({ ...detail, checkoutURL: 'hidden' }).success).toBe(
			false
		);
		for (const change of [
			{ productID: 'invalid' },
			{ productName: ' ' },
			{ productName: '🌊'.repeat(201) },
			{ startsAt: '2100-01-01T05:59:59Z' },
			{ endsAt: visit.startsAt },
			{ quantity: 0 },
			{ quantity: 1.5 },
			{ quantity: 2147483648 },
			{ quantity: '2' },
			{ unitPriceMinor: '01' },
			{ unitPriceMinor: 'bad' },
			{ unitPriceMinor: '4503599627370498' },
			{ totalMinor: 'bad' },
			{ extra: 'hidden' }
		])
			expect(
				reservationDetailSchema.safeParse({ ...detail, items: [{ ...line, ...change }] }).success
			).toBe(false);
	});
});

describe('reservation history', () => {
	const row = {
		facilityID,
		holdID,
		reservationID: 'abcdefab-0000-4000-8000-000000000010',
		status: 'confirmed',
		paymentStatus: 'paid',
		refundStatus: 'none',
		needsReview: false,
		actions: ['preview_cancellation'],
		createdAt: issuedAt,
		expiresAt,
		currency: 'JPY',
		totalMinor: item.totalMinor
	};
	const page = (change: object = {}) => ({
		scope: 'history',
		reservations: [{ ...row, ...change }]
	});
	const accepts = (change: object) => reservationHistoryPageSchema.safeParse(page(change)).success;

	it('accepts each state that the API can report', () => {
		for (const [status, paymentStatus, refundStatus, needsReview, actions] of [
			['pending_payment', 'not_started', 'none', false, ['start_checkout', 'cancel_hold']],
			['pending_payment', 'not_started', 'none', false, ['cancel_hold']],
			['pending_payment', 'not_started', 'none', true, []],
			['pending_payment', 'checkout_started', 'none', false, ['resume_checkout']],
			['processing', 'processing', 'none', false, []],
			['processing', 'processing', 'none', true, []],
			['processing', 'paid', 'pending', false, []],
			['processing', 'paid', 'pending', true, []],
			['processing', 'paid', 'failed', true, []],
			['awaiting_confirmation', 'paid', 'none', false, []],
			['awaiting_confirmation', 'paid', 'none', true, []],
			['confirmed', 'paid', 'none', false, []],
			['confirmed', 'paid', 'none', false, ['preview_cancellation']],
			['confirmed', 'paid', 'none', true, []],
			['expired', 'not_started', 'none', false, []],
			['expired', 'expired', 'none', false, []],
			['expired', 'expired', 'none', true, []],
			['expired', 'paid', 'succeeded', false, []],
			['expired', 'paid', 'succeeded', true, []],
			['cancelled', 'not_started', 'none', false, []],
			['cancelled', 'paid', 'not_required', false, []],
			['cancelled', 'paid', 'not_required', true, []],
			['cancelled', 'paid', 'pending', false, []],
			['cancelled', 'paid', 'pending', true, []],
			['cancelled', 'paid', 'succeeded', false, []],
			['cancelled', 'paid', 'succeeded', true, []],
			['cancelled', 'paid', 'failed', true, []],
			['under_review', 'unknown', 'none', true, []]
		])
			expect(accepts({ status, paymentStatus, refundStatus, needsReview, actions })).toBe(true);
	});
	it('accepts a statement by the facility only while the refund is unconfirmed', () => {
		const cancelled = { status: 'cancelled', actions: [], refundHandling: 'facility_refund' };
		expect(accepts({ ...cancelled, refundStatus: 'pending' })).toBe(true);
		expect(accepts({ ...cancelled, refundStatus: 'failed', needsReview: true })).toBe(true);
		expect(
			accepts({ ...cancelled, refundStatus: 'pending', refundHandling: 'facility_checked' })
		).toBe(true);
		for (const change of [
			{ ...cancelled, refundStatus: 'succeeded' },
			{ ...cancelled, refundStatus: 'not_required' },
			{ ...cancelled, refundStatus: 'pending', refundHandling: 'refunded_in_stripe' },
			{ ...cancelled, refundStatus: 'pending', refundHandling: null },
			{ refundHandling: 'facility_refund' }
		])
			expect(accepts(change)).toBe(false);
	});
	it('accepts a cancellation by the facility only with a refund', () => {
		const cancelled = { status: 'cancelled', actions: [], cancelledBy: 'facility' };
		expect(accepts({ ...cancelled, refundStatus: 'pending' })).toBe(true);
		expect(accepts({ ...cancelled, refundStatus: 'succeeded' })).toBe(true);
		expect(accepts({ ...cancelled, refundStatus: 'failed', needsReview: true })).toBe(true);
		for (const change of [
			{ ...cancelled, refundStatus: 'not_required' },
			{ ...cancelled, paymentStatus: 'not_started' },
			{ ...cancelled, refundStatus: 'pending', cancelledBy: 'customer' },
			{ ...cancelled, refundStatus: 'pending', cancelledBy: null },
			{ ...cancelled, refundStatus: 'pending', closureReason: 'flood' },
			{ cancelledBy: 'facility' },
			{ status: 'processing', refundStatus: 'pending', actions: [], cancelledBy: 'facility' }
		])
			expect(accepts(change)).toBe(false);
	});
	it('rejects actions and reviews that contradict the state', () => {
		for (const change of [
			{ actions: ['start_checkout'] },
			{ actions: ['cancel_hold'] },
			{ needsReview: true },
			{ actions: ['preview_cancellation', 'preview_cancellation'] },
			{ status: 'awaiting_confirmation' },
			{ status: 'under_review', paymentStatus: 'unknown', actions: [] },
			{ status: 'under_review', needsReview: true, actions: [] },
			{ paymentStatus: 'unknown', needsReview: true, actions: [] },
			{ status: 'cancelled', refundStatus: 'failed', actions: [] },
			{ paymentStatus: 'not_started', actions: [] },
			{ refundStatus: 'succeeded', actions: [] },
			{ status: 'expired', actions: [] },
			{ status: 'cancelled', actions: [] },
			{ status: 'processing', actions: [] },
			{ status: 'awaiting_confirmation', paymentStatus: 'processing', actions: [] },
			{ status: 'pending_payment', paymentStatus: 'checkout_started', actions: ['start_checkout'] },
			{ status: 'pending_payment', paymentStatus: 'not_started', actions: ['resume_checkout'] },
			{
				status: 'pending_payment',
				paymentStatus: 'not_started',
				actions: ['start_checkout'],
				totalMinor: '0'
			},
			{ status: 'processing', paymentStatus: 'processing', actions: ['resume_checkout'] }
		])
			expect(accepts(change)).toBe(false);
	});
	it('rejects unknown values, private fields and a missing scope', () => {
		for (const change of [
			{ status: 'draft' },
			{ paymentStatus: 'refunded' },
			{ refundStatus: 'unknown' },
			{ actions: ['pay'] },
			{ needsReview: 'false' },
			{ createdAt: expiresAt },
			{ sessionID: 'hidden' }
		])
			expect(accepts(change)).toBe(false);
		expect(reservationHistoryPageSchema.safeParse({ reservations: [] }).success).toBe(false);
		expect(reservationPageSchema.safeParse({ scope: 'history', reservations: [] }).success).toBe(
			false
		);
		const twice = { scope: 'history', reservations: [row, { ...row, reservationID: quoteID }] };
		expect(reservationHistoryPageSchema.safeParse(twice).success).toBe(false);
	});
	it('keeps a paid booking readable when the visit precedes the old hold deadline', () => {
		const line = {
			productID: visit.productID,
			productName: '川辺のサウナ',
			startsAt: issuedAt,
			endsAt: visit.endsAt,
			quantity: 2,
			unitPriceMinor: item.unitPriceMinor,
			totalMinor: item.totalMinor
		};
		const detail = { scope: 'history', reservation: row, items: [line] };
		expect(reservationHistoryDetailSchema.parse(detail)).toEqual(detail);
		for (const invalid of [
			{ ...detail, reservation: { ...row, totalMinor: '1' } },
			{ ...detail, items: [] },
			{ reservation: row, items: [line] }
		])
			expect(reservationHistoryDetailSchema.safeParse(invalid).success).toBe(false);
	});
});
