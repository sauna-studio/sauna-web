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

export const reservationPageSchema = z
	.strictObject({
		reservations: z.array(reservationSummary).max(20),
		nextBefore: z.guid().optional()
	})
	.refine(({ reservations, nextBefore }) => {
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
	}) satisfies z.ZodType<Schemas['ReservationPage']>;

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

export const reservationDetailSchema = z
	.strictObject({
		reservation: reservationSummary,
		items: z.array(reservationLine).min(1).max(16)
	})
	.refine(
		({ reservation, items }) =>
			items.every((item) => reservation.expiresAt <= item.startsAt) &&
			items.reduce((sum, item) => sum + BigInt(item.totalMinor), 0n) ===
				BigInt(reservation.totalMinor)
	) satisfies z.ZodType<Schemas['ReservationDetail']>;
