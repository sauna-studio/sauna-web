import { describe, expect, it, vi } from 'vitest';
import { authOrigin } from './auth-proxy.js';
import { proxyBooking } from './booking-proxy.js';
import { bodyLimit } from './proxy-body.js';

const facilityID = 'aaaaaaaa-0000-4000-8000-000000000001';
const quoteID = 'bbbbbbbb-0000-4000-8000-000000000002';
const holdID = 'cccccccc-0000-4000-8000-000000000003';
const reservationID = 'dddddddd-0000-4000-8000-000000000004';
const key = 'eeeeeeee-0000-4000-8000-000000000005';
const prefix = `facilities/${facilityID}`;
const quotePath = `${prefix}/cart-quotes`;
const holdPath = `${prefix}/inventory-holds`;
const reservePath = `${prefix}/reservations`;
const cancelPath = `${holdPath}/${holdID}/cancel`;
const session = '__Host-sauna-customer-session=' + 'a'.repeat(43);
const csrf = 'b'.repeat(43);
const visit = {
	productID: 'ffffffff-0000-4000-8000-000000000006',
	startsAt: '2100-01-01T06:00:00Z',
	endsAt: '2100-01-01T07:00:00Z',
	tents: 0
};
const cart = { people: 1, items: [visit] };
const quote = {
	facilityID: facilityID.toUpperCase(),
	quoteID,
	people: 1,
	issuedAt: '2100-01-01T05:50:00Z',
	expiresAt: visit.startsAt,
	currency: 'JPY',
	totalMinor: '500',
	guaranteed: false,
	items: [{ ...visit, kind: 'private_sauna', units: '1', unitPriceMinor: '500', totalMinor: '500' }]
};
const hold = { facilityID, quoteID, holdID, createdAt: quote.issuedAt, expiresAt: visit.startsAt };
const reservation = {
	facilityID,
	holdID,
	reservationID,
	expiresAt: hold.expiresAt,
	currency: 'JPY',
	totalMinor: '500',
	status: 'pending_payment',
	paymentStatus: 'not_started'
};

function input(
	path = quotePath,
	body: BodyInit | null = JSON.stringify(cart),
	signal?: AbortSignal
) {
	const url = new URL(`/booking/api/${path}`, authOrigin);
	const request = new Request(url, {
		method: 'POST',
		body,
		signal,
		duplex: 'half',
		headers: {
			Host: url.host,
			Origin: authOrigin,
			'Sec-Fetch-Site': 'same-origin',
			Cookie: `other=ignored; __Host-sauna-customer-flow=${'c'.repeat(43)}; ${session}; __Host-sauna-staff-session=ignored`,
			'X-Sauna-CSRF': csrf,
			'Content-Type': 'application/json',
			Authorization: 'ignored',
			'X-Forwarded-Host': 'elsewhere.invalid'
		}
	} as RequestInit);
	return { request, url, path };
}

async function run(
	{ request, url, path }: ReturnType<typeof input>,
	result = Response.json(quote)
) {
	const fetcher = vi.fn<typeof fetch>().mockResolvedValue(result);
	const response = await proxyBooking(request, url, path, fetcher);
	expect(response.headers.get('Cache-Control')).toBe('no-store');
	return { response, fetcher };
}

describe('booking proxy', () => {
	it('sends session and CSRF only to the local API and never passes response headers through', async () => {
		const { response, fetcher } = await run(
			input(),
			Response.json(quote, {
				headers: {
					'Set-Cookie': session,
					'X-Debug': 'ignored',
					Location: 'https://elsewhere.invalid'
				}
			})
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(quote);
		expect(response.headers.has('Set-Cookie')).toBe(false);
		expect(response.headers.has('X-Debug')).toBe(false);
		expect(response.headers.has('Location')).toBe(false);
		const [url, options] = fetcher.mock.calls[0];
		expect(url).toBe(`http://127.0.0.1:8080/${quotePath}`);
		expect(options?.redirect).toBe('error');
		expect(options?.signal).toBeInstanceOf(AbortSignal);
		expect(options?.method).toBe('POST');
		const headers = new Headers(options?.headers);
		expect([...headers.keys()].sort()).toEqual([
			'content-type',
			'cookie',
			'origin',
			'x-sauna-csrf'
		]);
		expect(headers.get('Cookie') === session).toBe(true);
		expect(headers.get('X-Sauna-CSRF') === csrf).toBe(true);
		expect(headers.get('Origin')).toBe(authOrigin);
	});
	it('preserves the hold retry key, reserves from a hold, and cancels without a body', async () => {
		const attempt = input(holdPath, JSON.stringify({ quoteID }));
		attempt.request.headers.set('Idempotency-Key', key);
		const held = await run(attempt, Response.json(hold));
		expect(await held.response.json()).toEqual(hold);
		expect(new Headers(held.fetcher.mock.calls[0][1]?.headers).get('Idempotency-Key')).toBe(key);
		const pending = await run(
			input(reservePath, JSON.stringify({ holdID })),
			Response.json(reservation)
		);
		expect(await pending.response.json()).toEqual(reservation);
		const cancel = await run(input(cancelPath, null), new Response(null, { status: 204 }));
		expect(cancel.response.status).toBe(204);
		expect(cancel.fetcher.mock.calls[0][1]?.body).toBeUndefined();
	});
	it('does not normalize duplicate JSON keys away before API validation', async () => {
		const body = `{"people":1,"people":2,"items":[${JSON.stringify(visit)}]}`;
		const { response, fetcher } = await run(
			input(quotePath, body),
			new Response(null, { status: 400 })
		);
		expect(response.status).toBe(400);
		expect(await new Response(fetcher.mock.calls[0][1]?.body).text()).toBe(body);
	});
	it.each([
		`${prefix}/checkout-sessions`,
		`${quotePath}/${quoteID}`,
		`${quotePath}?unexpected=true`,
		`${holdPath}/malformed/cancel`,
		`${cancelPath}/extra`,
		`${prefix}/../cart-quotes`,
		'facilities/invalid/cart-quotes',
		'auth/session',
		'https://elsewhere.invalid'
	])('does not expose %s', async (path) => {
		const { response, fetcher } = await run(input(path));
		expect(response.status).toBe(404);
		expect(fetcher).not.toHaveBeenCalled();
	});
	it('refuses a different authority, an encoded path alias and a different method', async () => {
		for (const change of ['origin', 'alias', 'method']) {
			const call = input();
			if (change === 'origin') call.url.host = 'elsewhere.invalid';
			if (change === 'alias')
				call.url.pathname = call.url.pathname.replace('cart-quotes', '%63art-quotes');
			if (change === 'method')
				call.request = new Request(call.url, { headers: call.request.headers });
			const { response, fetcher } = await run(call);
			expect(response.status).toBe(404);
			expect(fetcher).not.toHaveBeenCalled();
		}
	});
	it.each([
		['Origin', null, 403],
		['Origin', 'null', 403],
		['Origin', 'http://localhost:5174', 403],
		['Host', 'elsewhere.invalid', 404],
		['Host', null, 404],
		['Sec-Fetch-Site', 'same-site', 403],
		['Sec-Fetch-Site', null, 403],
		['X-Sauna-CSRF', null, 403],
		['X-Sauna-CSRF', 'malformed', 403],
		['Cookie', null, 401],
		['Cookie', session + '; ' + session, 400],
		['Cookie', session + 'x', 400],
		['Cookie', '__Host-sauna-staff-session=ignored', 401],
		['Content-Encoding', 'gzip', 400],
		['Content-Length', String(bodyLimit + 1), 413],
		['Content-Type', 'text/plain', 400],
		['Idempotency-Key', key, 400]
	] as const)('rejects a missing, malformed or disallowed %s (%#)', async (name, value, status) => {
		const call = input();
		if (value === null) call.request.headers.delete(name);
		else call.request.headers.set(name, value);
		const { response, fetcher } = await run(call);
		expect(response.status).toBe(status);
		expect(fetcher).not.toHaveBeenCalled();
	});
	it.each([null, 'invalid', key + ',' + key])(
		'requires one UUID as the hold retry key (%#)',
		async (value) => {
			const call = input(holdPath, JSON.stringify({ quoteID }));
			if (value) call.request.headers.set('Idempotency-Key', value);
			const { response, fetcher } = await run(call);
			expect(response.status).toBe(400);
			expect(fetcher).not.toHaveBeenCalled();
		}
	);
	it.each([
		[quotePath, JSON.stringify({ ...cart, totalMinor: '1' })],
		[reservePath, JSON.stringify({ holdID, status: 'confirmed' })],
		[cancelPath, '{}'],
		[quotePath, '{'],
		[quotePath, null],
		[quotePath, 'x'.repeat(bodyLimit + 1)]
	] as const)('rejects invalid bodies before forwarding (%#)', async (path, body) => {
		const { response, fetcher } = await run(input(path, body));
		expect(response.status).toBe(body && body.length > bodyLimit ? 413 : 400);
		expect(fetcher).not.toHaveBeenCalled();
	});
	it.each([400, 401, 403, 404, 409, 413, 429, 503, 500, 302])(
		'discards upstream error details for %i',
		async (status) => {
			const { response } = await run(input(), new Response('upstream detail', { status }));
			expect(response.status).toBe([500, 302].includes(status) ? 503 : status);
			expect(await response.text()).not.toContain('upstream detail');
		}
	);
	it('rejects unknown fields, wrong facilities, invalid content and unexpected success codes', async () => {
		for (const reply of [
			Response.json({ ...quote, extra: 'upstream detail' }),
			Response.json({ ...quote, facilityID: holdID }),
			new Response('upstream detail'),
			Response.json('x'.repeat(bodyLimit + 1)),
			new Response(null, { status: 204 }),
			Response.json(quote, { status: 201 })
		]) {
			const { response } = await run(input(), reply);
			expect(response.status).toBe(503);
			expect(await response.text()).not.toContain('upstream detail');
		}
	});
	it('aborts a stalled upload before the API can mutate inventory', async () => {
		const abort = new AbortController();
		const cancel = vi.fn();
		const pending = run(input(quotePath, new ReadableStream({ cancel }), abort.signal));
		abort.abort();
		const { response, fetcher } = await pending;
		expect(response.status).toBe(503);
		expect(cancel).toHaveBeenCalledOnce();
		expect(fetcher).not.toHaveBeenCalled();
	});
});
