import { z } from 'zod';
import {
	cancellationPreviewRequestSchema,
	cancellationPreviewSchema,
	cancellationReceiptRequestSchema,
	cancellationReceiptSchema,
	cancellationRequestSchema,
	checkoutRequestSchema,
	checkoutSchema,
	holdSchema,
	quoteRequestSchema,
	quoteSchema,
	reservationDetailSchema,
	reservationHistoryDetailSchema,
	reservationHistoryPageSchema,
	reservationPageSchema,
	reservationSchema
} from '#lib/booking/schemas.js';
import {
	matchesRange,
	messagePageSchema,
	messageReceiptSchema,
	messageRequestSchema,
	pageSize
} from '#lib/booking/messages.js';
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
	'checkout-sessions': { input: checkoutRequestSchema, output: checkoutSchema },
	'cart-quotes': { input: quoteRequestSchema, output: quoteSchema },
	'inventory-holds': { input: z.strictObject({ quoteID: guid }), output: holdSchema },
	reservations: { input: z.strictObject({ holdID: guid }), output: reservationSchema }
};
const cancellations = {
	preview: { input: cancellationPreviewRequestSchema, output: cancellationPreviewSchema },
	request: { input: cancellationRequestSchema, output: cancellationReceiptSchema },
	receipt: { input: cancellationReceiptRequestSchema, output: cancellationReceiptSchema }
};
const place = z
	.string()
	.regex(/^(?:0|[1-9][0-9]{0,9})$/)
	.transform(Number)
	.pipe(z.int32());
const messageQuery = z
	.strictObject({
		limit: z.literal(String(pageSize)),
		before: place.optional(),
		after: place.optional()
	})
	.refine(({ before, after }) => before === undefined || after === undefined);
const pageQuery = z.strictObject({
	scope: z.enum(['before_checkout', 'history']),
	limit: z
		.string()
		.regex(/^(?:[1-9]|1[0-9]|20)$/)
		.optional(),
	before: guid.optional()
});

function failure(status: number) {
	return Response.json(
		{ message: '予約操作を完了できませんでした。' },
		{ status, headers: responseHeaders }
	);
}

/** Rejects encoded aliases, empty components and duplicates before converting to an object. */
function parameters(url: URL) {
	const params = url.searchParams;
	const plain =
		url.search === '?' + params.toString() && new Set(params.keys()).size === params.size;
	return url.search.length <= 128 && plain ? Object.fromEntries(params) : null;
}

function messageRead(url: URL) {
	const query = messageQuery.safeParse(parameters(url));
	if (!query.success) return null;
	const { before, after } = query.data;
	return {
		input: null,
		output: messagePageSchema.refine((page) => matchesRange(page, { before, after }))
	};
}

type Row = { facilityID: string; reservationID: string };
function reservationRead(url: URL, facilityID: string, reservationID?: string) {
	if (reservationID) {
		const requested = ({ reservation }: { reservation: Row }) =>
			reservation.facilityID.toLowerCase() === facilityID.toLowerCase() &&
			reservation.reservationID.toLowerCase() === reservationID.toLowerCase();
		if (url.search === '?scope=before_checkout')
			return { input: null, output: reservationDetailSchema.refine(requested) };
		if (url.search === '?scope=history')
			return { input: null, output: reservationHistoryDetailSchema.refine(requested) };
		return null;
	}
	const query = pageQuery.safeParse(parameters(url));
	if (!query.success) return null;
	const limit = Number(query.data.limit ?? 10);
	const before = query.data.before?.toLowerCase();
	const requested = ({ reservations, nextBefore }: { reservations: Row[]; nextBefore?: string }) =>
		reservations.length <= limit &&
		(!nextBefore || reservations.length === limit) &&
		reservations.every(
			(row) =>
				row.facilityID.toLowerCase() === facilityID.toLowerCase() &&
				row.reservationID.toLowerCase() !== before
		);
	return {
		input: null,
		output:
			query.data.scope === 'history'
				? reservationHistoryPageSchema.refine(requested)
				: reservationPageSchema.refine(requested)
	};
}

function route(method: string, url: URL, path: string) {
	const parts = path.split('/');
	const [prefix, facilityID, resource, id, cancel] = parts;
	if (prefix !== 'facilities' || !guid.safeParse(facilityID).success) return null;
	const messages =
		parts.length === 5 &&
		resource === 'reservations' &&
		guid.safeParse(id).success &&
		cancel === 'messages';
	if (messages && method === 'GET')
		return { facilityID, resource: 'messages', operation: messageRead(url) };
	if (method === 'GET') {
		if (
			resource !== 'reservations' ||
			!(parts.length === 3 || (parts.length === 4 && guid.safeParse(id).success))
		)
			return null;
		return { facilityID, resource, operation: reservationRead(url, facilityID, id) };
	}
	if (method !== 'POST' || url.search) return null;
	if (messages)
		return {
			facilityID,
			resource: 'message',
			operation: { input: messageRequestSchema, output: messageReceiptSchema }
		};
	if (
		parts.length === 3 &&
		(resource === 'cart-quotes' ||
			resource === 'inventory-holds' ||
			resource === 'reservations' ||
			resource === 'checkout-sessions')
	)
		return { facilityID, resource, operation: operations[resource] };
	if (resource === 'reservation-cancellations') {
		if (parts.length === 3)
			return { facilityID, resource: 'cancellation-request', operation: cancellations.request };
		if (parts.length === 4 && (id === 'preview' || id === 'receipt'))
			return { facilityID, resource: 'cancellation-' + id, operation: cancellations[id] };
		return null;
	}
	if (
		parts.length === 5 &&
		resource === 'inventory-holds' &&
		guid.safeParse(id).success &&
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
	const target = route(request.method, url, path);
	const read = request.method === 'GET';
	const input = request.headers;
	if (
		!target ||
		url.origin !== authOrigin ||
		input.get('Host') !== new URL(authOrigin).host ||
		url.pathname !== `/booking/api/${path}`
	)
		return failure(404);
	const origin = input.get('Origin');
	if (
		input.get('Sec-Fetch-Site') !== 'same-origin' ||
		(origin !== authOrigin && !(read && origin === null))
	)
		return failure(403);
	if (read) {
		// Same-origin GET fetches may omit Origin. Navigation and subresources are not API clients.
		const mode = input.get('Sec-Fetch-Mode');
		if ((mode !== 'same-origin' && mode !== 'cors') || input.get('Sec-Fetch-Dest') !== 'empty')
			return failure(403);
		if (!target.operation) return failure(400);
	}

	const sessions = (input.get('Cookie') ?? '')
		.split(';')
		.map((c) => c.trim())
		.filter((c) => c.startsWith(cookieName + '='));
	if (!sessions.length) return failure(401);
	if (sessions.length !== 1 || !token.test(sessions[0].slice(cookieName.length + 1)))
		return failure(400);
	const headers = new Headers({ Origin: authOrigin, Cookie: sessions[0] });
	if (!read) {
		const csrf = input.get('X-Sauna-CSRF');
		if (!csrf || !token.test(csrf)) return failure(403);
		headers.set('X-Sauna-CSRF', csrf);
	}
	const key = input.get('Idempotency-Key');
	if (target.resource === 'inventory-holds' || target.resource === 'message') {
		if (!key || !guid.safeParse(key).success) return failure(400);
		headers.set('Idempotency-Key', key);
	} else if (target.resource === 'cancellation-request') {
		if (!key || !z.uuidv4().safeParse(key).success) return failure(400);
		headers.set('Idempotency-Key', key);
	} else if (key !== null) return failure(400);

	const declared = input.get('Content-Length');
	if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > bodyLimit))
		return failure(413);
	if (input.has('Content-Encoding')) return failure(400);
	if (read && ((declared !== null && declared !== '0') || input.has('Transfer-Encoding')))
		return failure(400);
	const upstreamURL = `http://127.0.0.1:8080/${path}${url.search}`;
	const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
	let body: Uint8Array;
	try {
		signal.throwIfAborted();
		body = await boundedBody(request.body, signal);
	} catch {
		return failure(signal.aborted ? 503 : 413);
	}
	let checkoutID: string | undefined;
	let confirmed: z.infer<typeof cancellationRequestSchema> | undefined;
	if (target.operation?.input) {
		if (!jsonType(input)) return failure(400);
		try {
			const parsed = target.operation.input.safeParse(decode(body));
			if (!parsed.success) return failure(400);
			if ('reservationID' in parsed.data) checkoutID = parsed.data.reservationID;
			if (target.resource === 'cancellation-request')
				confirmed = cancellationRequestSchema.parse(parsed.data);
		} catch {
			return failure(400);
		}
		headers.set('Content-Type', 'application/json');
	} else if (body.length) return failure(400);

	try {
		const upstream = await fetcher(upstreamURL, {
			method: request.method,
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
		if (
			!result.success ||
			('checkoutURL' in result.data &&
				(upstream.headers.get('Cache-Control')?.toLowerCase() !== 'no-store' ||
					result.data.reservationID.toLowerCase() !== checkoutID?.toLowerCase() ||
					Date.parse(result.data.expiresAt) <= Date.now())) ||
			('feeMinor' in result.data &&
				upstream.headers.get('Cache-Control')?.toLowerCase() !== 'no-store') ||
			// A receipt for other terms must not look like consent to them.
			(confirmed &&
				!(
					'feeMinor' in result.data &&
					result.data.currency === confirmed.currency &&
					result.data.feeMinor === confirmed.feeMinor &&
					result.data.refundMinor === confirmed.refundMinor
				)) ||
			('facilityID' in result.data &&
				result.data.facilityID.toLowerCase() !== target.facilityID.toLowerCase())
		)
			return failure(503);
		return Response.json(result.data, { headers: responseHeaders });
	} catch {
		return failure(503);
	}
}
