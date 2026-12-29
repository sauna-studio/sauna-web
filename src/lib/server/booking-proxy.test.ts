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
const checkoutPath = `${prefix}/checkout-sessions`;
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
		`${checkoutPath}/${reservationID}`,
		`${checkoutPath}?return=elsewhere`,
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

describe('checkout for a pending reservation', () => {
	const checkoutURL = 'https://checkout.stripe.com/c/pay/cs_test_synthetic#sample';
	const link = { reservationID, checkoutURL, expiresAt: reservation.expiresAt };
	const checkout = () => input(checkoutPath, JSON.stringify({ reservationID }));

	it('sends only the selected reservation to the fixed API and returns a private response', async () => {
		const { response, fetcher } = await run(
			checkout(),
			Response.json(link, {
				headers: {
					'Cache-Control': 'no-store',
					'Set-Cookie': 'ignored',
					Location: 'https://elsewhere.invalid'
				}
			})
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(link);
		expect(response.headers.has('Location')).toBe(false);
		expect(response.headers.has('Set-Cookie')).toBe(false);
		const [url, options] = fetcher.mock.calls[0];
		expect(url).toBe(`http://127.0.0.1:8080/${checkoutPath}`);
		expect(options?.method).toBe('POST');
		expect(options?.redirect).toBe('error');
		expect(options?.cache).toBe('no-store');
		const headers = new Headers(options?.headers);
		expect(headers.get('Cookie') === session && headers.get('X-Sauna-CSRF') === csrf).toBe(true);
		expect(await new Response(options?.body).json()).toEqual({ reservationID });
	});

	it('refuses user-supplied payment parameters and unauthenticated requests before sending', async () => {
		for (const body of [
			{},
			{ holdID },
			{ reservationID, totalMinor: '1' },
			{ reservationID, checkoutURL }
		]) {
			const { fetcher, response } = await run(input(checkoutPath, JSON.stringify(body)));
			expect(response.status).toBe(400);
			expect(fetcher).not.toHaveBeenCalled();
		}
		for (const name of ['Cookie', 'X-Sauna-CSRF', 'Origin', 'Sec-Fetch-Site']) {
			const call = checkout();
			call.request.headers.delete(name);
			const { fetcher, response } = await run(call);
			expect(response.status).toBe(name === 'Cookie' ? 401 : 403);
			expect(fetcher).not.toHaveBeenCalled();
		}
	});

	it('rejects mismatched reservations and unsafe destinations without echoing a checkout link', async () => {
		expect((await run(checkout(), Response.json(link))).response.status).toBe(503);
		for (const value of [
			{ ...link, reservationID: holdID },
			{ ...link, debug: true },
			{ ...link, expiresAt: '2000-01-01T00:00:00Z' },
			...[
				'http://checkout.stripe.com/c/pay/cs_test_example',
				'https://checkout.stripe.com.evil.invalid/c/pay/cs_test_example',
				'https://checkout.stripe.com@evil.invalid/c/pay/cs_test_example',
				'https://checkout.stripe.com:443/c/pay/cs_test_example',
				'https://checkout.stripe.com/c/pay/cs_live_example',
				'https://checkout.stripe.com/c/pay/cs_test_',
				'https://checkout.stripe.com/c/pay/cs_test_a/../other',
				'https://checkout.stripe.com/c/pay/cs_test_a%2Fother',
				checkoutURL + '\n',
				checkoutURL + '\\',
				checkoutURL + 'x'.repeat(4096)
			].map((url) => ({ ...link, checkoutURL: url }))
		]) {
			const { response } = await run(
				checkout(),
				Response.json(value, { headers: { 'Cache-Control': 'no-store' } })
			);
			expect(response.status).toBe(503);
			expect((await response.text()).includes('stripe')).toBe(false);
		}
	});
});

describe('before-checkout reservation reads', () => {
	const detailPath = reservePath + '/' + reservationID;
	const scope = '?scope=before_checkout';
	const row = { ...reservation, createdAt: hold.createdAt };
	const page = { reservations: [row] };
	const line = {
		productID: visit.productID,
		productName: 'Synthetic sauna',
		startsAt: visit.startsAt,
		endsAt: visit.endsAt,
		quantity: 1,
		unitPriceMinor: '500',
		totalMinor: '500'
	};
	const detail = { reservation: row, items: [line] };
	function read(path = reservePath, search = scope, signal?: AbortSignal) {
		const url = new URL('/booking/api/' + path + search, authOrigin);
		const request = new Request(url, {
			signal,
			headers: {
				Host: url.host,
				'Sec-Fetch-Site': 'same-origin',
				'Sec-Fetch-Mode': 'cors',
				'Sec-Fetch-Dest': 'empty',
				Cookie: 'other=ignored; ' + session + '; __Host-sauna-staff-session=ignored',
				Authorization: 'ignored'
			}
		});
		return { request, url, path };
	}

	it('forwards only the fixed origin and customer session on a validated page request', async () => {
		const search = scope + '&limit=1&before=' + key;
		const result = {
			reservations: [{ ...row, facilityID: facilityID.toUpperCase() }],
			nextBefore: reservationID
		};
		const call = read(reservePath, search);
		call.request.headers.set('X-Sauna-CSRF', csrf);
		const { response, fetcher } = await run(
			call,
			Response.json(result, { headers: { 'Set-Cookie': session, 'X-Untrusted': 'ignored' } })
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(result);
		expect(response.headers.has('Set-Cookie')).toBe(false);
		expect(response.headers.has('X-Untrusted')).toBe(false);
		const [target, options] = fetcher.mock.calls[0];
		expect(target).toBe('http://127.0.0.1:8080/' + reservePath + search);
		expect(options?.method).toBe('GET');
		expect(options?.body).toBeUndefined();
		expect(options?.redirect).toBe('error');
		expect(options?.cache).toBe('no-store');
		expect(options?.signal).toBeInstanceOf(AbortSignal);
		const forwarded = new Headers(options?.headers);
		expect([...forwarded.keys()].sort()).toEqual(['cookie', 'origin']);
		expect(forwarded.get('Cookie') === session).toBe(true);
		expect(forwarded.get('Origin')).toBe(authOrigin);
	});
	it('checks the requested reservation ID without requiring uppercase UUIDs or a CSRF header', async () => {
		const call = read(detailPath);
		call.request.headers.set('Origin', authOrigin);
		call.request.headers.set('Sec-Fetch-Mode', 'same-origin');
		const result = {
			...detail,
			reservation: { ...row, reservationID: reservationID.toUpperCase() }
		};
		const { response, fetcher } = await run(call, Response.json(result));
		expect(await response.json()).toEqual(result);
		expect(fetcher.mock.calls[0][0]).toBe('http://127.0.0.1:8080/' + detailPath + scope);
	});
	it('allows an empty last page and the upper limit in any parameter order', async () => {
		for (const search of [scope, '?limit=20&before=' + key + '&scope=before_checkout']) {
			const { response } = await run(
				read(reservePath, search),
				Response.json({ reservations: [] })
			);
			expect(await response.json()).toEqual({ reservations: [] });
		}
	});
	it.each([
		['Host', 'localhost:5174', 404],
		['Origin', 'null', 403],
		['Origin', 'http://localhost:5174', 403],
		['Sec-Fetch-Site', 'same-site', 403],
		['Sec-Fetch-Site', 'none', 403],
		['Sec-Fetch-Site', null, 403],
		['Sec-Fetch-Mode', 'navigate', 403],
		['Sec-Fetch-Mode', 'no-cors', 403],
		['Sec-Fetch-Mode', null, 403],
		['Sec-Fetch-Dest', 'document', 403],
		['Sec-Fetch-Dest', 'image', 403],
		['Sec-Fetch-Dest', null, 403],
		['Cookie', null, 401],
		['Cookie', '__Host-sauna-staff-session=ignored', 401],
		['Cookie', session + '; ' + session, 400],
		['Cookie', session + 'x', 400],
		['Idempotency-Key', key, 400],
		['Content-Encoding', 'gzip', 400],
		['Content-Length', '1', 400],
		['Transfer-Encoding', 'chunked', 400]
	] as const)(
		'rejects unsafe GET headers before contacting the API (%#)',
		async (name, value, status) => {
			const call = read();
			if (value === null) call.request.headers.delete(name);
			else call.request.headers.set(name, value);
			const { response, fetcher } = await run(call);
			expect(response.status).toBe(status);
			expect(fetcher).not.toHaveBeenCalled();
		}
	);
	it('rejects non-read endpoints, malformed IDs and unapproved methods', async () => {
		for (const call of [
			read(quotePath),
			read(holdPath),
			read(cancelPath),
			read(prefix + '/checkout-sessions'),
			read('facilities/unknown/reservations'),
			read(reservePath + '/invalid'),
			read(detailPath + '/cancel'),
			input(detailPath),
			input(reservePath + scope)
		]) {
			const { response, fetcher } = await run(call);
			expect(response.status).toBe(404);
			expect(fetcher).not.toHaveBeenCalled();
		}
	});
	it('refuses aliases, duplicates, missing scope, invalid cursors and unsupported detail filters', async () => {
		for (const call of [
			...[
				'',
				'?scope=all',
				'?scope=before%5Fcheckout',
				'?%73cope=before_checkout',
				...[
					'&',
					'&&limit=1',
					'&scope=before_checkout',
					'&userID=' + key,
					'&__proto__=ignored',
					'&limit=',
					'&limit=0',
					'&limit=01',
					'&limit=21',
					'&limit=1.0',
					'&limit=1&limit=1',
					'&before=',
					'&before=unknown',
					'&before=' + key + '&before=' + key
				].map((suffix) => scope + suffix)
			].map((search) => read(reservePath, search)),
			read(detailPath, ''),
			read(detailPath, scope + '&limit=1'),
			read(detailPath, scope + '&before=' + key)
		]) {
			const { response, fetcher } = await run(call);
			expect(response.status).toBe(400);
			expect(fetcher).not.toHaveBeenCalled();
		}
	});
	it('fails closed for other facilities, unrelated reservations, repeated anchors and page size mismatches', async () => {
		const foreign = { ...row, facilityID: key };
		const other = { ...row, reservationID: key, holdID: quoteID };
		for (const [call, result] of [
			[read(), { reservations: [foreign] }],
			[read(), { ...page, nextBefore: reservationID }],
			[read(reservePath, scope + '&before=' + reservationID.toUpperCase()), page],
			[read(reservePath, scope + '&limit=1'), { reservations: [row, other] }],
			[read(detailPath), { ...detail, reservation: foreign }],
			[read(detailPath), { ...detail, reservation: other }],
			[read(detailPath), { ...detail, items: [{ ...line, totalMinor: '400' }] }],
			[read(detailPath), { ...detail, customerName: 'ignored' }],
			[read(detailPath), page],
			[read(), detail]
		] as const) {
			const { response } = await run(call, Response.json(result));
			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({ message: '予約操作を完了できませんでした。' });
		}
	});
	it('does not return private upstream content on errors or malformed responses', async () => {
		for (const reply of [
			new Response('private', { status: 401 }),
			new Response('private', { status: 404 }),
			new Response(null, { status: 204 }),
			Response.json(page, { status: 201 }),
			new Response('private'),
			Response.json('x'.repeat(bodyLimit + 1)),
			new Response(null, { status: 302, headers: { location: 'https://example.invalid' } })
		]) {
			const { response } = await run(read(), reply);
			expect(response.status).toBe([401, 404].includes(reply.status) ? reply.status : 503);
			expect(await response.json()).toEqual({ message: '予約操作を完了できませんでした。' });
		}
	});
	it('cancels an in-flight response on browser abort', async () => {
		const controller = new AbortController();
		const cancel = vi.fn();
		const reply = new Response(new ReadableStream({ cancel }), {
			headers: { 'Content-Type': 'application/json' }
		});
		const pending = run(read(reservePath, scope, controller.signal), reply);
		await vi.waitFor(() => expect(reply.body?.locked).toBe(true));
		controller.abort();
		expect((await pending).response.status).toBe(503);
		expect(cancel).toHaveBeenCalledOnce();
	});
});

describe('reservation history reads', () => {
	const detailPath = reservePath + '/' + reservationID;
	const scope = '?scope=history';
	const entry = {
		...reservation,
		createdAt: hold.createdAt,
		status: 'confirmed',
		paymentStatus: 'paid',
		refundStatus: 'none',
		needsReview: false,
		actions: ['preview_cancellation']
	};
	const page = { scope: 'history', reservations: [entry] };
	const line = {
		productID: visit.productID,
		productName: 'Synthetic sauna',
		startsAt: visit.startsAt,
		endsAt: visit.endsAt,
		quantity: 1,
		unitPriceMinor: '500',
		totalMinor: '500'
	};
	const detail = { scope: 'history', reservation: entry, items: [line] };
	const earlier = { ...reservation, createdAt: hold.createdAt };
	function read(path = reservePath, search = scope) {
		const url = new URL('/booking/api/' + path + search, authOrigin);
		const request = new Request(url, {
			headers: {
				Host: url.host,
				'Sec-Fetch-Site': 'same-origin',
				'Sec-Fetch-Mode': 'cors',
				'Sec-Fetch-Dest': 'empty',
				Cookie: session
			}
		});
		return { request, url, path };
	}

	it('forwards the explicit scope and returns the matching page or detail', async () => {
		for (const [call, result] of [
			[read(), page],
			[read(reservePath, scope + '&limit=1&before=' + key), { ...page, nextBefore: reservationID }],
			[read(), { scope: 'history', reservations: [] }],
			[read(detailPath), detail]
		] as const) {
			const { response, fetcher } = await run(call, Response.json(result));
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(result);
			expect(fetcher.mock.calls[0][0]).toBe('http://127.0.0.1:8080/' + call.path + call.url.search);
		}
	});
	it('never accepts the reply of one scope for the other, even when the page is empty', async () => {
		for (const [call, result] of [
			[read(), { reservations: [] }],
			[read(), { reservations: [earlier] }],
			[read(detailPath), { reservation: earlier, items: [line] }],
			[read(reservePath, '?scope=before_checkout'), { scope: 'history', reservations: [] }],
			[read(reservePath, '?scope=before_checkout'), page],
			[read(detailPath, '?scope=before_checkout'), detail]
		] as const) {
			const { response } = await run(call, Response.json(result));
			expect(response.status).toBe(503);
		}
	});
	it('rejects unrelated bookings, provider identifiers and unavailable history', async () => {
		for (const [call, result] of [
			[read(), { ...page, reservations: [{ ...entry, facilityID: key }] }],
			[read(), { ...page, nextBefore: reservationID }],
			[read(reservePath, scope + '&before=' + reservationID), page],
			[read(), { ...page, reservations: [{ ...entry, paymentID: 'pi_synthetic' }] }],
			[read(detailPath), { ...detail, reservation: { ...entry, reservationID: key } }],
			[read(detailPath), { ...detail, items: [{ ...line, totalMinor: '400' }] }]
		] as const) {
			const { response } = await run(call, Response.json(result));
			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({ message: '予約操作を完了できませんでした。' });
		}
		const { response } = await run(read(), new Response('private', { status: 503 }));
		expect(response.status).toBe(503);
		expect(await response.text()).not.toContain('private');
	});
	it('refuses mixed scopes and detail filters before contacting the API', async () => {
		for (const call of [
			read(reservePath, scope + '&scope=before_checkout'),
			read(reservePath, '?scope=History'),
			read(reservePath, scope + '&userID=' + key),
			read(detailPath, scope + '&limit=1'),
			read(detailPath, scope + '&')
		]) {
			const { response, fetcher } = await run(call);
			expect(response.status).toBe(400);
			expect(fetcher).not.toHaveBeenCalled();
		}
	});
});

describe('cancellation of a confirmed booking', () => {
	const base = `${prefix}/reservation-cancellations`;
	const requestID = 'eeeeeeee-0000-4000-8000-000000000009';
	const terms = { currency: 'JPY', feeMinor: '0', refundMinor: '500' };
	const offer = {
		...terms,
		customerRule: 'at_least_24_hours_before',
		firstUseAt: '2100-01-01T06:00:00Z'
	};
	const receipt = { ...terms, acceptedAt: '2099-12-30T06:00:00.000001Z' };
	const secret = { headers: { 'Cache-Control': 'no-store' } };
	const send = (suffix: string, body: object, idempotency?: string) => {
		const call = input(base + suffix, JSON.stringify(body));
		if (idempotency) call.request.headers.set('Idempotency-Key', idempotency);
		else call.request.headers.delete('Idempotency-Key');
		return call;
	};

	it('forwards each operation once with only its own fields', async () => {
		for (const [suffix, body, idempotency, reply] of [
			['/preview', { reservationID }, undefined, offer],
			['', { reservationID, ...terms }, requestID, receipt],
			['/receipt', { reservationID, requestID }, undefined, receipt]
		] as const) {
			const { response, fetcher } = await run(
				send(suffix, body, idempotency),
				Response.json(reply, secret)
			);
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(reply);
			expect(response.headers.get('Cache-Control')).toBe('no-store');
			expect(fetcher).toHaveBeenCalledTimes(1);
			const [target, options] = fetcher.mock.calls[0];
			expect(target).toBe('http://127.0.0.1:8080/' + base + suffix);
			expect(await new Response(options?.body).json()).toEqual(body);
			const forwarded = new Headers(options?.headers);
			expect(forwarded.get('Idempotency-Key')).toBe(idempotency ?? null);
			expect(forwarded.get('X-Sauna-CSRF') === csrf).toBe(true);
		}
	});
	it('rejects missing or misplaced keys, mixed amounts and extra fields before the API', async () => {
		const request = { reservationID, ...terms };
		for (const call of [
			send('', request),
			send('', request, 'not-a-key'),
			send('', request, 'eeeeeeee-0000-1000-8000-000000000009'),
			send('/preview', { reservationID }, requestID),
			send('/receipt', { reservationID, requestID }, requestID),
			send('', { ...request, feeMinor: '500' }, requestID),
			send('', { ...request, refundMinor: '0' }, requestID),
			send('', { ...request, refundMinor: 500 }, requestID),
			send('', { ...request, requestID }, requestID),
			send('', { ...request, reason: 'facility' }, requestID),
			send('/preview', { reservationID, currency: 'JPY' }),
			send('/receipt', { reservationID }),
			send('/receipt', { reservationID, requestID: 'eeeeeeee-0000-1000-8000-000000000009' })
		]) {
			const { response, fetcher } = await run(call);
			expect(response.status).toBe(400);
			expect(fetcher).not.toHaveBeenCalled();
		}
		for (const suffix of ['/other', '/preview/' + reservationID, '/']) {
			const { response, fetcher } = await run(send(suffix, { reservationID }));
			expect(response.status).toBe(404);
			expect(fetcher).not.toHaveBeenCalled();
		}
		const unsafe = send('', request, requestID);
		unsafe.request.headers.delete('X-Sauna-CSRF');
		const { response, fetcher } = await run(unsafe);
		expect(response.status).toBe(403);
		expect(fetcher).not.toHaveBeenCalled();
	});
	it('does not pass on receipts for other terms, cacheable replies or malformed offers', async () => {
		const request = () => send('', { reservationID, ...terms }, requestID);
		const preview = () => send('/preview', { reservationID });
		for (const [call, reply, init] of [
			[request(), { ...receipt, feeMinor: '500', refundMinor: '0' }, secret],
			[request(), { ...receipt, refundMinor: '499' }, secret],
			[request(), { ...receipt, currency: 'USD' }, secret],
			[request(), { ...receipt, acceptedAt: '2099-12-30T06:00:00Z' }, secret],
			[request(), { ...receipt, refundID: 're_synthetic' }, secret],
			[request(), receipt, undefined],
			[request(), offer, secret],
			[preview(), offer, undefined],
			[preview(), { ...offer, feeMinor: '1' }, secret],
			[preview(), { ...offer, customerRule: 'manual_review' }, secret],
			[
				preview(),
				{ ...offer, customerRule: 'before_start', feeMinor: '500', refundMinor: '0' },
				secret
			]
		] as const) {
			const { response } = await run(call, Response.json(reply, init));
			expect(response.status).toBe(503);
			expect(await response.json()).toEqual({ message: '予約操作を完了できませんでした。' });
		}
	});
});

describe('messages about a booking', () => {
	const messagesPath = `${reservePath}/${reservationID}/messages`;
	const message = (number: number) => ({
		number,
		from: number % 2 ? 'customer' : 'facility',
		text: 'タオルはありますか？\nhttps://example.invalid',
		sentAt: '2100-01-01T00:00:00.000001Z'
	});
	const page = (...numbers: number[]) => ({ messages: numbers.map(message), more: false });
	function read(search = '') {
		const call = input(messagesPath, null);
		const url = new URL(call.url.href + search);
		const headers = new Headers(call.request.headers);
		for (const name of ['X-Sauna-CSRF', 'Content-Type']) headers.delete(name);
		headers.set('Sec-Fetch-Mode', 'cors');
		headers.set('Sec-Fetch-Dest', 'empty');
		return { ...call, url, request: new Request(url, { headers }) };
	}
	function write(body: unknown, retryKey: string | null = key, path = messagesPath) {
		const call = input(path, JSON.stringify(body));
		if (retryKey) call.request.headers.set('Idempotency-Key', retryKey);
		return call;
	}

	it('reads one contiguous page in the requested direction', async () => {
		for (const [search, numbers] of [
			['?limit=25', [3, 2, 1]],
			['?limit=25&before=3', [2, 1]],
			['?limit=25&after=0', [1, 2]],
			['?after=2147483647&limit=25', []]
		] as const) {
			const { response, fetcher } = await run(read(search), Response.json(page(...numbers)));
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(page(...numbers));
			const [url, options] = fetcher.mock.calls[0];
			expect(url).toBe(`http://127.0.0.1:8080/${messagesPath}${search}`);
			expect([...new Headers(options?.headers).keys()].sort()).toEqual(['cookie', 'origin']);
		}
		for (const [search, reply] of [
			['?limit=25', page(...Array.from({ length: 26 }, (_, index) => 26 - index))],
			['?limit=25&before=3', page(3, 2)],
			['?limit=25&after=1', page(3, 4)],
			['?limit=25', { ...page(1), conversation: {} }],
			['?limit=25', { messages: [{ ...message(2), senderName: '佐藤' }], more: false }]
		] as const) {
			const { response } = await run(read(search), Response.json(reply));
			expect(response.status).toBe(503);
			expect(await response.text()).not.toContain('佐藤');
		}
	});

	it('passes on a full page of the longest messages', async () => {
		const long = {
			messages: Array.from({ length: 25 }, (_, index) => ({
				...message(2147483647 - index),
				text: '👨'.repeat(1000)
			})),
			more: true
		};
		const { response } = await run(read('?limit=25'), Response.json(long));
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(long);
	});

	it('sends one text with its retry key and returns only the number', async () => {
		const { response, fetcher } = await run(write({ text: 'はい' }), Response.json({ number: 7 }));
		expect(await response.json()).toEqual({ number: 7 });
		const [url, options] = fetcher.mock.calls[0];
		expect(url).toBe('http://127.0.0.1:8080/' + messagesPath);
		expect(new Headers(options?.headers).get('Idempotency-Key')).toBe(key);
		expect(JSON.parse(new TextDecoder().decode(options?.body as ArrayBuffer))).toEqual({
			text: 'はい'
		});
		const leak = await run(write({ text: 'はい' }), Response.json({ number: 7, senderID: key }));
		expect(leak.response.status).toBe(503);
		for (const status of [404, 409, 429]) {
			const refused = await run(write({ text: 'はい' }), new Response(null, { status }));
			expect(refused.response.status).toBe(status);
		}
	});

	it('refuses other operations, fields and queries before the API', async () => {
		for (const [call, status] of [
			[read(''), 400],
			[read('?limit=50'), 400],
			[read('?limit=25&limit=25'), 400],
			...[
				'before=3&after=1',
				'after=-1',
				'after=01',
				'after=2147483648',
				'after=1&after=2',
				'from=facility'
			].map((query) => [read('?limit=25&' + query), 400] as const),
			[write({ text: 'a' }, null), 400],
			[write({ text: 'a' }, 'x'), 400],
			[write({ text: '' }), 400],
			[write({ text: 'a', seenNumber: 1 }), 400],
			[write({ text: 'a'.repeat(4001) }), 400],
			[write({ text: 'a' }, key, messagesPath + '/dismiss'), 404],
			[write({ text: 'a' }, key, 'staff/' + messagesPath), 404],
			[write({ text: 'a' }, key, `${reservePath}/x/messages`), 404]
		] as const) {
			const { response, fetcher } = await run(call);
			expect(response.status).toBe(status);
			expect(fetcher).not.toHaveBeenCalled();
		}
	});
});
