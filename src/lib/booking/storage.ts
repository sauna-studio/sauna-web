import { z } from 'zod';
import {
	cartSchema,
	recoverySchema,
	matchesCart,
	sameID,
	type Cart,
	type Progress
} from './cart.js';
import { pendingCancellationSchema, quoteSchema } from './schemas.js';
import type { PendingCancellation } from './client.js';

const key = 'sauna.cart.v1';
const encode = new TextEncoder();
const snapshot = z
	.strictObject({
		cart: cartSchema,
		progress: z.union([
			z.strictObject({ stage: z.literal('quoted'), quote: quoteSchema }),
			recoverySchema
		])
	})
	.refine((record) => matchesCart(record.cart, record.progress.quote));

export function clearCart() {
	try {
		sessionStorage.removeItem(key);
	} catch {
		/* Storage is unavailable in some private sessions. */
	}
}
export function hasCart() {
	try {
		return !!sessionStorage.getItem(key);
	} catch {
		return false;
	}
}

export function saveSelection(cart: Cart | null) {
	if (!cart) {
		clearCart();
		return;
	}
	sessionStorage.setItem(key, JSON.stringify(cart));
}

// The token stays in memory. A different login must not recover a previous
// visitor's quote, hold or retry key from a shared browser.
async function sessionKey(name: string, token: string, salt: Uint8Array<ArrayBuffer>) {
	const material = await crypto.subtle.importKey('raw', encode.encode(token), 'HKDF', false, [
		'deriveKey'
	]);
	return crypto.subtle.deriveKey(
		{ name: 'HKDF', hash: 'SHA-256', salt, info: encode.encode(name) },
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		['decrypt', 'encrypt']
	);
}
async function seal(name: string, value: unknown, token: string, signal: AbortSignal) {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const cipher = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: encode.encode(name) },
		await sessionKey(name, token, salt),
		encode.encode(JSON.stringify(value))
	);
	signal.throwIfAborted();
	sessionStorage.setItem(
		name,
		'v1.' + new Uint8Array([...salt, ...iv, ...new Uint8Array(cipher)]).toBase64()
	);
}
async function open(name: string, token: string): Promise<unknown> {
	const raw = sessionStorage.getItem(name);
	if (!raw?.startsWith('v1.') || raw.length > 150000) throw new Error('Missing record');
	const bytes = Uint8Array.fromBase64(raw.slice(3));
	const plain = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: bytes.slice(16, 28), additionalData: encode.encode(name) },
		await sessionKey(name, token, bytes.slice(0, 16)),
		bytes.slice(28)
	);
	return JSON.parse(new TextDecoder().decode(plain));
}
export function saveProgress(cart: Cart, progress: Progress, token: string, signal: AbortSignal) {
	return seal(key, { cart, progress }, token, signal);
}
export function readSelection() {
	const raw = sessionStorage.getItem(key);
	if (!raw) return null;
	if (raw.startsWith('v1.')) return 'protected';
	return cartSchema.parse(JSON.parse(raw));
}
export async function readProgress(token: string) {
	return snapshot.parse(await open(key, token));
}

const cancellationKey = 'sauna.cancellation.v1';
const cancellationList = z.array(pendingCancellationSchema).max(20);
const matches = (
	pending: PendingCancellation,
	booking: Pick<PendingCancellation, 'facilityID' | 'reservationID'>
) =>
	sameID(pending.facilityID, booking.facilityID) &&
	sameID(pending.reservationID, booking.reservationID);

// A record from another login cannot be opened. It must not block this customer.
async function cancellations(token: string) {
	try {
		return cancellationList.parse(await open(cancellationKey, token));
	} catch {
		return [];
	}
}
export async function readCancellation(
	booking: Pick<PendingCancellation, 'facilityID' | 'reservationID'>,
	token: string
) {
	return (await cancellations(token)).find((pending) => matches(pending, booking)) ?? null;
}
/** Keeps the application key until its result is known. Throws when it cannot be stored. */
export async function saveCancellation(
	pending: PendingCancellation,
	token: string,
	signal: AbortSignal
) {
	const others = (await cancellations(token)).filter((other) => !matches(other, pending));
	await seal(cancellationKey, cancellationList.parse([...others, pending]), token, signal);
}
/** The key ends with the session, so nobody can read these records after signing out. */
export function clearCancellations() {
	try {
		sessionStorage.removeItem(cancellationKey);
	} catch {
		/* Storage is unavailable in some private sessions. */
	}
}
export async function forgetCancellation(
	booking: Pick<PendingCancellation, 'facilityID' | 'reservationID'>,
	token: string,
	signal: AbortSignal
) {
	const all = await cancellations(token);
	const others = all.filter((other) => !matches(other, booking));
	if (others.length === all.length) return;
	if (others.length) await seal(cancellationKey, others, token, signal);
	else sessionStorage.removeItem(cancellationKey);
}
