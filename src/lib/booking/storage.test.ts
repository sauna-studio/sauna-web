import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import {
	clearCancellations,
	forgetCancellation,
	readCancellation,
	readProgress,
	saveCancellation
} from './storage.js';

const token = 'a'.repeat(43);
const { signal } = new AbortController();
const booking = (last: number) => ({
	facilityID: 'aaaaaaaa-0000-4000-8000-000000000001',
	reservationID: `bbbbbbbb-0000-4000-8000-00000000000${last}`
});
const pending = (last: number) => ({
	...booking(last),
	requestID: `eeeeeeee-0000-4000-8000-00000000000${last}`,
	currency: 'JPY',
	feeMinor: '0',
	refundMinor: '500'
});
const name = 'sauna.cancellation.v1';
let items: Map<string, string>;

beforeEach(() => {
	items = new Map();
	vi.stubGlobal('sessionStorage', {
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => void items.set(key, value),
		removeItem: (key: string) => void items.delete(key)
	});
});
afterEach(() => vi.unstubAllGlobals());

it('opens cart records in the stored v1 format', async () => {
	// Written out here so that a change to the shared code cannot lose saved carts.
	const label = new TextEncoder().encode('sauna.cart.v1');
	const salt = new Uint8Array(16).fill(1);
	const iv = new Uint8Array(12).fill(2);
	const material = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(token),
		'HKDF',
		false,
		['deriveKey']
	);
	const key = await crypto.subtle.deriveKey(
		{ name: 'HKDF', hash: 'SHA-256', salt, info: label },
		material,
		{ name: 'AES-GCM', length: 256 },
		false,
		['encrypt']
	);
	const cipher = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv, additionalData: label },
		key,
		new TextEncoder().encode('{}')
	);
	items.set(
		'sauna.cart.v1',
		'v1.' + new Uint8Array([...salt, ...iv, ...new Uint8Array(cipher)]).toBase64()
	);
	// The schema rejects the empty record only after it was decrypted.
	await expect(readProgress(token)).rejects.toBeInstanceOf(ZodError);
	await expect(readProgress('b'.repeat(43))).rejects.not.toBeInstanceOf(ZodError);
});

describe('unresolved cancellations', () => {
	it('keeps one application per booking without readable identifiers', async () => {
		await saveCancellation(pending(1), token, signal);
		await saveCancellation(pending(2), token, signal);
		await saveCancellation({ ...pending(1), requestID: pending(3).requestID }, token, signal);
		expect(items.get(name)).toMatch(/^v1\./);
		expect(atob(items.get(name)!.slice(3)).includes('bbbbbbbb')).toBe(false);
		expect((await readCancellation(booking(1), token))?.requestID).toBe(pending(3).requestID);
		await forgetCancellation(booking(1), token, signal);
		expect(await readCancellation(booking(1), token)).toBeNull();
		expect(await readCancellation(booking(2), token)).toEqual(pending(2));
		await forgetCancellation(booking(2), token, signal);
		expect(items.size).toBe(0);
	});
	it('cannot be opened by another login, after a change or as a cart', async () => {
		await saveCancellation(pending(1), token, signal);
		expect(await readCancellation(booking(1), 'b'.repeat(43))).toBeNull();
		items.set('sauna.cart.v1', items.get(name)!);
		await expect(readProgress(token)).rejects.toThrow();
		items.set(name, items.get(name)!.slice(0, -8) + 'AAAAAAA=');
		expect(await readCancellation(booking(1), token)).toBeNull();
		clearCancellations();
		expect(items.has(name)).toBe(false);
	});
	it('saves nothing after the page was closed', async () => {
		await expect(saveCancellation(pending(1), token, AbortSignal.abort())).rejects.toThrow();
		expect(items.size).toBe(0);
	});
});
