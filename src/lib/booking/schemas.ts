import { z } from 'zod';
import type { components } from '#lib/api/schema.js';

type Schemas = components['schemas'];
const timestamp = z.iso.datetime({ precision: 0 });
export const checkoutRequestSchema = z.strictObject({
	reservationID: z.guid()
}) satisfies z.ZodType<Schemas['CheckoutSessionRequest']>;

// The URL parser normalizes ports and path components. Check the original
// authority and session path before the browser has a chance to rewrite them.
export const checkoutSchema = z.strictObject({
	reservationID: z.guid(),
	expiresAt: timestamp,
	checkoutURL: z
		.string()
		.max(4096)
		.regex(/^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_[A-Za-z0-9_-]{1,247}(?:[?#][!-~]*)?$/)
		.refine((value) => !value.includes('\\') && !/\s/.test(value))
}) satisfies z.ZodType<Schemas['CheckoutSessionResponse']>;

const minute = timestamp.endsWith(':00Z');
const currency = z.string().regex(/^[A-Z]{3}$/);
const people = z.int32().positive();
const maxInt64 = 9223372036854775807n;
const amount = z
	.string()
	.refine((value) => /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= maxInt64, {
		abort: true
	});
const visit = z.strictObject({
	productID: z.guid(),
	startsAt: minute,
	endsAt: minute,
	tents: z.int32().nonnegative()
});

export const quoteRequestSchema = z.strictObject({
	people,
	items: z.array(visit).min(1).max(16)
}) satisfies z.ZodType<Schemas['CartQuoteRequest']>;

const quoteItem = visit
	.extend({
		kind: z.enum(['private_sauna', 'shared_sauna', 'day_tent', 'overnight_tent']),
		unitPriceMinor: amount,
		units: amount.refine((units) => units !== '0'),
		totalMinor: amount
	})
	.refine(
		(item) =>
			item.startsAt < item.endsAt &&
			(item.kind === 'day_tent' || item.kind === 'overnight_tent') === item.tents > 0 &&
			BigInt(item.unitPriceMinor) * BigInt(item.units) === BigInt(item.totalMinor)
	);

export const quoteSchema = z
	.strictObject({
		facilityID: z.guid(),
		quoteID: z.guid(),
		people,
		issuedAt: timestamp,
		expiresAt: timestamp,
		currency,
		totalMinor: amount,
		guaranteed: z.literal(false),
		items: z.array(quoteItem).min(1).max(16)
	})
	.refine(
		(quote) =>
			quote.issuedAt < quote.expiresAt &&
			quote.items.every((item) => quote.expiresAt <= item.startsAt) &&
			quote.items.reduce((sum, item) => sum + BigInt(item.totalMinor), 0n) ===
				BigInt(quote.totalMinor)
	) satisfies z.ZodType<Schemas['CartQuoteResponse']>;

export const holdSchema = z
	.strictObject({
		facilityID: z.guid(),
		quoteID: z.guid(),
		holdID: z.guid(),
		createdAt: timestamp,
		expiresAt: timestamp
	})
	.refine((hold) => hold.createdAt < hold.expiresAt) satisfies z.ZodType<
	Schemas['InventoryHoldResponse']
>;

export const reservationSchema = z.strictObject({
	reservationID: z.guid(),
	facilityID: z.guid(),
	holdID: z.guid(),
	status: z.literal('pending_payment'),
	paymentStatus: z.literal('not_started'),
	expiresAt: timestamp,
	currency,
	totalMinor: amount
}) satisfies z.ZodType<Schemas['PendingReservation']>;

const reservationSummary = reservationSchema
	.extend({
		status: z.enum(['pending_payment', 'cancelled', 'expired']),
		createdAt: timestamp
	})
	.refine(({ createdAt, expiresAt }) => createdAt < expiresAt) satisfies z.ZodType<
	Schemas['ReservationSummary']
>;

type Row = Pick<
	Schemas['ReservationSummary'],
	'reservationID' | 'holdID' | 'facilityID' | 'createdAt'
>;
function consistentPage({
	reservations,
	nextBefore
}: {
	reservations: Row[];
	nextBefore?: string;
}) {
	const ids = reservations.map((row) => row.reservationID.toLowerCase());
	const holds = reservations.map((row) => row.holdID.toLowerCase());
	// Creation times are rounded to whole seconds on the wire. Only the API sees exact ties.
	return (
		new Set(ids).size === ids.length &&
		new Set(holds).size === holds.length &&
		(!nextBefore || nextBefore.toLowerCase() === ids.at(-1)) &&
		reservations.every(
			(row, i) =>
				row.facilityID.toLowerCase() === reservations[0].facilityID.toLowerCase() &&
				(i === 0 || row.createdAt <= reservations[i - 1].createdAt)
		)
	);
}

export const reservationPageSchema = z
	.strictObject({
		reservations: z.array(reservationSummary).max(20),
		nextBefore: z.guid().optional()
	})
	.refine(consistentPage) satisfies z.ZodType<Schemas['ReservationPage']>;

const reservationLine = z
	.strictObject({
		productID: z.guid(),
		productName: z.string().refine((name) => name.trim() !== '' && Array.from(name).length <= 200),
		startsAt: timestamp,
		endsAt: timestamp,
		quantity: z.int32().positive(),
		unitPriceMinor: amount,
		totalMinor: amount
	})
	.refine(
		(line) =>
			line.startsAt < line.endsAt &&
			BigInt(line.unitPriceMinor) * BigInt(line.quantity) === BigInt(line.totalMinor)
	) satisfies z.ZodType<Schemas['ReservationLine']>;

const matchesTotal = (items: { totalMinor: string }[], total: string) =>
	items.reduce((sum, item) => sum + BigInt(item.totalMinor), 0n) === BigInt(total);

export const reservationDetailSchema = z
	.strictObject({
		reservation: reservationSummary,
		items: z.array(reservationLine).min(1).max(16)
	})
	.refine(
		({ reservation, items }) =>
			items.every((item) => reservation.expiresAt <= item.startsAt) &&
			matchesTotal(items, reservation.totalMinor)
	) satisfies z.ZodType<Schemas['ReservationDetail']>;

type Entry = Schemas['ReservationHistoryEntry'];
// The booking, payment and refund are separate facts, but only these
// combinations occur. Any other one would produce a misleading explanation.
const historyStates: Record<
	Entry['status'],
	Partial<Record<Entry['paymentStatus'], Entry['refundStatus'][]>>
> = {
	pending_payment: { not_started: ['none'], checkout_started: ['none'] },
	processing: { processing: ['none'], paid: ['pending', 'failed'] },
	awaiting_confirmation: { paid: ['none'] },
	confirmed: { paid: ['none'] },
	expired: { not_started: ['none'], expired: ['none'], paid: ['succeeded'] },
	cancelled: { not_started: ['none'], paid: ['not_required', 'pending', 'succeeded', 'failed'] },
	under_review: { unknown: ['none'] }
};

const reservationHistoryEntry = z
	.strictObject({
		reservationID: z.guid(),
		facilityID: z.guid(),
		holdID: z.guid(),
		status: z.enum([
			'pending_payment',
			'processing',
			'awaiting_confirmation',
			'confirmed',
			'expired',
			'cancelled',
			'under_review'
		]),
		paymentStatus: z.enum([
			'not_started',
			'checkout_started',
			'processing',
			'paid',
			'expired',
			'unknown'
		]),
		refundStatus: z.enum(['none', 'not_required', 'pending', 'succeeded', 'failed']),
		needsReview: z.boolean(),
		cancelledBy: z.literal('facility').optional(),
		refundHandling: z.enum(['facility_refund', 'facility_checked']).optional(),
		actions: z
			.array(z.enum(['start_checkout', 'resume_checkout', 'cancel_hold', 'preview_cancellation']))
			.max(2),
		createdAt: timestamp,
		expiresAt: timestamp,
		currency,
		totalMinor: amount
	})
	.refine((entry) => {
		const { status, paymentStatus, refundStatus, actions } = entry;
		// An action that contradicts the state could invite a second payment.
		const allowed = {
			start_checkout:
				status === 'pending_payment' && paymentStatus === 'not_started' && entry.totalMinor !== '0',
			resume_checkout: status === 'pending_payment' && paymentStatus === 'checkout_started',
			cancel_hold: status === 'pending_payment' && paymentStatus === 'not_started',
			preview_cancellation: status === 'confirmed' && paymentStatus === 'paid'
		};
		return (
			entry.createdAt < entry.expiresAt &&
			!!historyStates[status][paymentStatus]?.includes(refundStatus) &&
			(entry.needsReview || (status !== 'under_review' && refundStatus !== 'failed')) &&
			(!entry.needsReview || !actions.length) &&
			// The facility can only cancel a paid booking, and always refunds it.
			(!entry.cancelledBy ||
				(status === 'cancelled' && !['none', 'not_required'].includes(refundStatus))) &&
			// A confirmed refund says more than a statement by the facility.
			(!entry.refundHandling ||
				(status === 'cancelled' && ['pending', 'failed'].includes(refundStatus))) &&
			new Set(actions).size === actions.length &&
			actions.every((action) => allowed[action])
		);
	}) satisfies z.ZodType<Schemas['ReservationHistoryEntry']>;

export const reservationHistoryPageSchema = z
	.strictObject({
		scope: z.literal('history'),
		reservations: z.array(reservationHistoryEntry).max(20),
		nextBefore: z.guid().optional()
	})
	.refine(consistentPage) satisfies z.ZodType<Schemas['ReservationHistoryPage']>;

export const reservationHistoryDetailSchema = z
	.strictObject({
		scope: z.literal('history'),
		reservation: reservationHistoryEntry,
		items: z.array(reservationLine).min(1).max(16)
	})
	// Do not compare the hold deadline with the visit here. A paid booking must
	// stay readable even if that rule for new holds changes later.
	.refine(({ reservation, items }) =>
		matchesTotal(items, reservation.totalMinor)
	) satisfies z.ZodType<Schemas['ReservationHistoryDetail']>;

const requestID = z.uuidv4();
const cancellationTerms = { currency, feeMinor: amount, refundMinor: amount };
// The whole booking is either refunded or kept. Zero or mixed amounts would
// mean a policy that this page cannot explain.
const wholeAmount = (terms: { feeMinor: string; refundMinor: string }) =>
	(terms.feeMinor === '0') !== (terms.refundMinor === '0');

export const cancellationPreviewRequestSchema = z.strictObject({
	reservationID: z.guid()
}) satisfies z.ZodType<Schemas['CancellationPreviewRequest']>;

export const cancellationRequestSchema = z
	.strictObject({ reservationID: z.guid(), ...cancellationTerms })
	.refine(wholeAmount) satisfies z.ZodType<Schemas['CancellationRequest']>;

export const cancellationReceiptRequestSchema = z.strictObject({
	reservationID: z.guid(),
	requestID
}) satisfies z.ZodType<Schemas['CancellationReceiptRequest']>;

export const cancellationPreviewSchema = z
	.strictObject({
		...cancellationTerms,
		customerRule: z.enum(['before_start', 'at_least_24_hours_before']),
		firstUseAt: minute
	})
	.refine(
		(offer) =>
			wholeAmount(offer) && (offer.customerRule !== 'before_start' || offer.feeMinor === '0')
	) satisfies z.ZodType<Schemas['CancellationPreview']>;

export const cancellationReceiptSchema = z
	.strictObject({ ...cancellationTerms, acceptedAt: z.iso.datetime({ precision: 6 }) })
	.refine(wholeAmount) satisfies z.ZodType<Schemas['CancellationReceipt']>;

export const pendingCancellationSchema = z
	.strictObject({ facilityID: z.guid(), reservationID: z.guid(), requestID, ...cancellationTerms })
	.refine(wholeAmount);
