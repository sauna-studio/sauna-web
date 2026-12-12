import { z } from 'zod';
import { cartSchema, recoverySchema, matchesCart, type Cart, type Progress } from './cart.js';
import { quoteSchema } from './schemas.js';

const key = 'sauna.cart.v1';
const encode = new TextEncoder();
const label = encode.encode(key);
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
async function sessionKey(token: string, salt: Uint8Array<ArrayBuffer>) {
	const material = await crypto.subtle.importKey('raw', encode.encode(token), 'HKDF', false, [
		'deriveKey'
	]);
	return crypto.subtle.deriveKey(
		{ name: 'HKDF', hash: 'SHA-256', salt, info: label },
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		['decrypt', 'encrypt']
	);
}
export async function saveProgress(
	cart: Cart,
	progress: Progress,
	token: string,
	signal: AbortSignal
) {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const data = encode.encode(JSON.stringify({ cart, progress }));
	const cipher = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: label },
		await sessionKey(token, salt),
		data
	);
	signal.throwIfAborted();
	sessionStorage.setItem(
		key,
		'v1.' + new Uint8Array([...salt, ...iv, ...new Uint8Array(cipher)]).toBase64()
	);
}
export function readSelection() {
	const raw = sessionStorage.getItem(key);
	if (!raw) return null;
	if (raw.startsWith('v1.')) return 'protected';
	return cartSchema.parse(JSON.parse(raw));
}
export async function readProgress(token: string) {
	const raw = sessionStorage.getItem(key);
	if (!raw?.startsWith('v1.') || raw.length > 150000) throw new Error('Missing cart');
	const bytes = Uint8Array.fromBase64(raw.slice(3));
	const plain = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: bytes.slice(16, 28), additionalData: label },
		await sessionKey(token, bytes.slice(0, 16)),
		bytes.slice(28)
	);
	return snapshot.parse(JSON.parse(new TextDecoder().decode(plain)));
}
