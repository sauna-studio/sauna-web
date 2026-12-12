import type { components } from '../../src/lib/api/schema.js';

type Product = components['schemas']['ProductOffering'];
type Availability = components['schemas']['ProductAvailability'];

const offers: {
	kind: Product['kind'];
	name: string;
	capacity: number;
	status: Availability['status'] | null;
	remaining: number;
}[] = [
	{ kind: 'private_sauna', name: '川の棟', capacity: 4, status: 'closed', remaining: 0 },
	{ kind: 'private_sauna', name: '山の棟', capacity: 2, status: 'party_too_large', remaining: 1 },
	{ kind: 'private_sauna', name: '森の棟', capacity: 4, status: null, remaining: 0 },
	{ kind: 'shared_sauna', name: '共用の間', capacity: 6, status: 'sold_out', remaining: 2 },
	{ kind: 'day_tent', name: '川辺のテント', capacity: 4, status: 'available', remaining: 1 },
	{ kind: 'overnight_tent', name: '林間テント', capacity: 4, status: 'available', remaining: 1 }
];

function catalog(facilityID: string): Product[] {
	return offers.map(({ kind, name, capacity }, index) => ({
		facilityID,
		id: `bbbbbbbb-0000-4000-8000-00000000000${index + 1}`,
		name,
		kind,
		capacity,
		minimumDurationMinutes: 60,
		maximumDurationMinutes: 1440,
		minimumNights: kind === 'overnight_tent' ? 1 : 0,
		maximumNights: kind === 'overnight_tent' ? 1 : 0,
		published: true
	}));
}

// Browser routing cannot intercept the server's requests during SSR.
const originalFetch = globalThis.fetch;
const searchedDayTents = new Set<string>();
globalThis.fetch = async (input, init) => {
	const url = new URL(input instanceof Request ? input.url : input);
	if (url.origin !== 'http://127.0.0.1:8080' || !url.pathname.startsWith('/facilities/')) {
		return originalFetch(input, init);
	}
	const request = new Request(input, init);
	const match = /^\/facilities\/([^/]+)\/products(?:\/([^/]+)\/availability)?$/.exec(url.pathname);
	if (
		!match ||
		request.method !== 'GET' ||
		request.headers.has('cookie') ||
		request.headers.has('authorization')
	) {
		return new Response(null, { status: 400 });
	}
	const [, facilityID, productID] = match;
	const products = catalog(facilityID);
	const query = url.searchParams;
	if (!productID) {
		const kind = query.get('kind');
		if (!kind || query.get('limit') !== '9' || query.size !== 2)
			return new Response(null, { status: 400 });
		if (facilityID === 'aaaaaaaa-0000-4000-8000-000000000002')
			return Response.json({ products: [] });
		if (facilityID === 'aaaaaaaa-0000-4000-8000-000000000003')
			return new Response(null, { status: 503 });
		return Response.json({ products: products.filter((product) => product.kind === kind) });
	}

	const offer = offers[products.findIndex((product) => product.id === productID)];
	if (!offer) return new Response(null, { status: 404 });
	if (
		offer.kind === 'shared_sauna' &&
		query.size === 3 &&
		query.get('startsAt') === '2033-01-01T14:00:00Z' &&
		query.get('endsAt') === '2033-01-01T15:00:00Z' &&
		query.get('people') === '4'
	) {
		return Response.json({
			unit: 'seats',
			status: 'available',
			remaining: 4,
			guaranteed: false
		} satisfies Availability);
	}
	const overnight = offer.kind === 'overnight_tent';
	if (
		query.size !== 3 ||
		query.get('startsAt') !== (overnight ? '2032-12-31T06:30:00Z' : '2032-12-31T14:00:00Z') ||
		query.get('endsAt') !== (overnight ? '2033-01-01T01:15:00Z' : '2032-12-31T15:00:00Z') ||
		query.get('people') !== (overnight ? '4' : '3')
	)
		return new Response(null, { status: 400 });

	if (offer.status === null) return new Response(null, { status: 503 });
	const result: Availability = {
		unit: offer.kind === 'shared_sauna' ? 'seats' : 'resources',
		status: offer.status,
		remaining: offer.remaining,
		guaranteed: false
	};
	if (offer.kind === 'day_tent') {
		if (searchedDayTents.has(facilityID)) {
			result.status = 'sold_out';
			result.remaining = 0;
		}
		searchedDayTents.add(facilityID);
	}
	return Response.json(result);
};
