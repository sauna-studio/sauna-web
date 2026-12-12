import { z } from 'zod';
import type { components } from '#lib/api/schema.js';

type Schemas = components['schemas'];
const timestamp = z.iso.datetime({ precision: 0 });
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
