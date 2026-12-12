import { describe, expect, it, vi } from 'vitest';
import { searchAvailability } from './availability';

const query = {
	facilityID: 'aaaaaaaa-0000-4000-8000-000000000001',
	kind: 'shared_sauna',
	startsAt: '2030-12-31T15:00:00Z',
	endsAt: '2030-12-31T16:00:00Z',
	people: 3
} as const;

const product = {
	facilityID: query.facilityID.toUpperCase(),
	id: 'BBBBBBBB-0000-4000-8000-000000000001',
	name: '川辺のサウナ',
	kind: query.kind,
	capacity: 5,
	minimumDurationMinutes: 60,
	maximumDurationMinutes: 180,
	minimumNights: 0,
	maximumNights: 0,
	published: true
};
const available = { remaining: 4, unit: 'seats', status: 'available', guaranteed: false };
const products = Array.from({ length: 9 }, (_, index) => ({
	...product,
	id: product.id.slice(0, -1) + (index + 1)
}));

describe('anonymous availability search', () => {
	it('sends only the catalog filter and exact UTC period to the fixed local service', async () => {
		const fetcher = vi
			.fn<(request: Request) => Promise<Response>>()
			.mockResolvedValueOnce(Response.json({ products: [product] }))
			.mockResolvedValueOnce(Response.json(available));
		expect(await searchAvailability(query, fetcher)).toEqual({
			items: [{ product, availability: available }],
			truncated: false
		});
		const base = `http://127.0.0.1:8080/facilities/${query.facilityID}/products`;
		expect(fetcher.mock.calls.map(([request]) => request.url)).toEqual([
			`${base}?kind=shared_sauna&limit=9`,
			`${base}/${product.id}/availability?startsAt=2030-12-31T15%3A00%3A00Z&endsAt=2030-12-31T16%3A00%3A00Z&people=3`
		]);
		for (const [request] of fetcher.mock.calls) {
			expect(request.method).toBe('GET');
			expect(request.redirect).toBe('error');
			expect(request.cache).toBe('no-store');
			expect(request.headers.has('Cookie')).toBe(false);
			expect(request.headers.has('Authorization')).toBe(false);
			expect(request.body).toBeNull();
		}
	});

	it.each([
		{ facilityID: '../staff' },
		{ startsAt: '2030-02-30T10:00:00Z' },
		{ startsAt: '2030-12-31T15:00:01Z' },
		{ startsAt: query.endsAt },
		{ endsAt: '2032-01-01T15:01:00Z' },
		{ people: 0 },
		{ people: 2147483648 },
		{ people: 1.5 }
	])('rejects an invalid search before network access %j', async (invalid) => {
		const fetcher = vi.fn();
		expect(await searchAvailability({ ...query, ...invalid }, fetcher)).toBeNull();
		expect(fetcher).not.toHaveBeenCalled();
	});

	it.each(
		[
			[{ ...product, published: false }],
			[{ ...product, facilityID: product.id }],
			[{ ...product, id: '../staff' }],
			[{ ...product, kind: 'day_tent' }],
			[{ ...product, capacity: 2147483648 }],
			[{ ...product, minimumDurationMinutes: 181 }],
			[{ ...product, maximumNights: 1 }],
			[{ ...product, internal: true }],
			[product, { ...product, id: product.id.toLowerCase() }],
			[...products, product]
		].map((entries) => ({ entries }))
	)('rejects inconsistent catalog rows before availability calls %#', async ({ entries }) => {
		const fetcher = vi.fn(async () => Response.json({ products: entries }));
		expect(await searchAvailability(query, fetcher)).toBeNull();
		expect(fetcher).toHaveBeenCalledTimes(1);
	});

	it('distinguishes an empty catalog from HTTP, parsing and transport failures', async () => {
		expect(await searchAvailability(query, async () => Response.json({ products: [] }))).toEqual({
			items: [],
			truncated: false
		});
		expect(
			await searchAvailability(query, async () => new Response('unavailable', { status: 503 }))
		).toBeNull();
		expect(await searchAvailability(query, async () => new Response('malformed'))).toBeNull();
		expect(
			await searchAvailability(query, async () => {
				throw new Error('unavailable');
			})
		).toBeNull();
	});

	it.each([
		{ ...available, remaining: 1, status: 'sold_out' },
		{ ...available, remaining: 0, status: 'closed' },
		{ ...available, status: 'party_too_large' }
	])('preserves the server status $status', async (availability) => {
		const people = availability.status === 'party_too_large' ? 6 : 3;
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ products: [product] }))
			.mockResolvedValueOnce(Response.json(availability));
		const result = await searchAvailability({ ...query, people }, fetcher);
		expect(result?.items[0].availability).toEqual(availability);
	});

	it.each(['private_sauna', 'day_tent', 'overnight_tent'] as const)(
		'one resource can serve a group for %s',
		async (kind) => {
			const overnight = kind === 'overnight_tent';
			const offering = {
				...product,
				kind,
				maximumDurationMinutes: 1440,
				minimumNights: overnight ? 1 : 0,
				maximumNights: overnight ? 1 : 0
			};
			const availability = { ...available, unit: 'resources', remaining: 1 };
			const fetcher = vi
				.fn()
				.mockResolvedValueOnce(Response.json({ products: [offering] }))
				.mockResolvedValueOnce(Response.json(availability));
			const result = await searchAvailability(
				{ ...query, kind, endsAt: overnight ? '2031-01-01T15:00:00Z' : query.endsAt },
				fetcher
			);
			expect(result?.items[0].availability).toEqual(availability);
		}
	);

	it.each([
		{ guaranteed: true },
		{ remaining: 1 },
		{ remaining: 3.5 },
		{ remaining: Number.MAX_SAFE_INTEGER + 1 },
		{ remaining: -1, status: 'sold_out' },
		{ unit: 'resources' },
		{ status: 'closed' },
		{ status: 'party_too_large' },
		{ status: 'sold_out' },
		{ status: 'unknown' },
		{ privateNote: 'not public' }
	])('does not present inconsistent inventory as a search result %j', async (change) => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ products: [product] }))
			.mockResolvedValueOnce(Response.json({ ...available, ...change }));
		const result = await searchAvailability(query, fetcher);
		expect(result?.items[0].availability).toBeNull();
	});

	it('limits lookups to the first eight products and preserves order across partial failures', async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ products }))
			.mockRejectedValueOnce(new Error('unavailable'))
			.mockResolvedValueOnce(new Response(null, { status: 404 }))
			.mockImplementation(async () => Response.json(available));
		const result = await searchAvailability(query, fetcher);
		expect(fetcher).toHaveBeenCalledTimes(9);
		expect(result?.truncated).toBe(true);
		expect(result?.items.map((item) => item.product)).toEqual(products.slice(0, 8));
		expect(result?.items.map((item) => item.availability)).toEqual([
			null,
			null,
			...Array(6).fill(available)
		]);
	});

	it('stops scheduling batches after the first rate limit response', async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(Response.json({ products }))
			.mockResolvedValueOnce(new Response(null, { status: 429 }))
			.mockResolvedValueOnce(Response.json(available));
		const result = await searchAvailability(query, fetcher);
		expect(fetcher).toHaveBeenCalledTimes(3);
		expect(result?.items.map((item) => item.availability)).toEqual([
			null,
			available,
			...Array(6).fill(null)
		]);
	});
});
