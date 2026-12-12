import { z } from 'zod';
import {
	holdSchema,
	quoteRequestSchema,
	quoteSchema,
	reservationSchema
} from '#lib/booking/schemas.js';
import { authOrigin } from './auth-proxy.js';
import { bodyLimit, boundedBody, discard } from './proxy-body.js';

const cookieName = '__Host-sauna-customer-session';
const token = /^[A-Za-z0-9_-]{43}$/;
const guid = z.guid();
const responseHeaders = {
	'Cache-Control': 'no-store',
	Pragma: 'no-cache',
	'X-Content-Type-Options': 'nosniff'
};
const operations = {
	'cart-quotes': { input: quoteRequestSchema, output: quoteSchema },
	'inventory-holds': { input: z.strictObject({ quoteID: guid }), output: holdSchema },
	reservations: { input: z.strictObject({ holdID: guid }), output: reservationSchema }
};

function failure(status: number) {
	return Response.json(
		{ message: '予約操作を完了できませんでした。' },
		{ status, headers: responseHeaders }
	);
}

function route(path: string) {
	const parts = path.split('/');
	const [prefix, facilityID, resource, holdID, cancel] = parts;
	if (prefix !== 'facilities' || !guid.safeParse(facilityID).success) return null;
	if (
		parts.length === 3 &&
		(resource === 'cart-quotes' || resource === 'inventory-holds' || resource === 'reservations')
	)
		return { facilityID, resource, operation: operations[resource] };
	if (
		parts.length === 5 &&
		resource === 'inventory-holds' &&
		guid.safeParse(holdID).success &&
		cancel === 'cancel'
	)
		return { facilityID, resource: 'cancel', operation: null };
	return null;
}

function jsonType(headers: Headers) {
	return headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() === 'application/json';
}

function decode(bytes: Uint8Array): unknown {
	return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

export async function proxyBooking(
	request: Request,
	url: URL,
	path: string,
	fetcher: typeof fetch = fetch
): Promise<Response> {
	const target = route(path);
	const input = request.headers;
	if (
		!target ||
		request.method !== 'POST' ||
		url.origin !== authOrigin ||
		input.get('Host') !== new URL(authOrigin).host ||
		url.search ||
		url.pathname !== `/booking/api/${path}`
	)
		return failure(404);
	if (input.get('Origin') !== authOrigin || input.get('Sec-Fetch-Site') !== 'same-origin')
		return failure(403);

	const sessions = (input.get('Cookie') ?? '')
		.split(';')
		.map((c) => c.trim())
		.filter((c) => c.startsWith(cookieName + '='));
	if (!sessions.length) return failure(401);
	if (sessions.length !== 1 || !token.test(sessions[0].slice(cookieName.length + 1)))
		return failure(400);
	const csrf = input.get('X-Sauna-CSRF');
	if (!csrf || !token.test(csrf)) return failure(403);
	const headers = new Headers({ Origin: authOrigin, Cookie: sessions[0], 'X-Sauna-CSRF': csrf });
	const key = input.get('Idempotency-Key');
	if (target.resource === 'inventory-holds') {
		if (!key || !guid.safeParse(key).success) return failure(400);
		headers.set('Idempotency-Key', key);
	} else if (key !== null) return failure(400);

	const declared = input.get('Content-Length');
	if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > bodyLimit))
		return failure(413);
	if (input.has('Content-Encoding')) return failure(400);
	const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
	let body: Uint8Array;
	try {
		signal.throwIfAborted();
		body = await boundedBody(request.body, signal);
	} catch {
		return failure(signal.aborted ? 503 : 413);
	}
	if (target.operation) {
		if (!jsonType(input)) return failure(400);
		try {
			if (!target.operation.input.safeParse(decode(body)).success) return failure(400);
		} catch {
			return failure(400);
		}
		headers.set('Content-Type', 'application/json');
	} else if (body.length) return failure(400);

	try {
		const upstream = await fetcher(`http://127.0.0.1:8080/${path}`, {
			method: 'POST',
			headers,
			// Re-encoding would hide duplicate keys from the API's strict decoder.
			body: body.length ? new Uint8Array(body).buffer : undefined,
			cache: 'no-store',
			redirect: 'error',
			signal
		});
		if (upstream.redirected || signal.aborted || !upstream.ok) {
			discard(upstream.body);
			return failure(
				[400, 401, 403, 404, 409, 413, 429].includes(upstream.status) ? upstream.status : 503
			);
		}
		if (!target.operation && upstream.status === 204)
			return new Response(null, { status: 204, headers: responseHeaders });
		if (!target.operation || upstream.status !== 200 || !jsonType(upstream.headers)) {
			discard(upstream.body);
			return failure(503);
		}
		const result = target.operation.output.safeParse(
			decode(await boundedBody(upstream.body, signal))
		);
		if (!result.success || result.data.facilityID.toLowerCase() !== target.facilityID.toLowerCase())
			return failure(503);
		return Response.json(result.data, { headers: responseHeaders });
	} catch {
		return failure(503);
	}
}
