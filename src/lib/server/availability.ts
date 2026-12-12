import createClient from 'openapi-fetch';
import { z } from 'zod';
import type { components, paths } from '#lib/api/schema.js';

type Product = components['schemas']['ProductOffering'];
type Availability = components['schemas']['ProductAvailability'];
type Query = {
	facilityID: string;
	kind: components['schemas']['ProductKind'];
	startsAt: string;
	endsAt: string;
	people: number;
};
type SearchResult = {
	items: { product: Product; availability: Availability | null }[];
	truncated: boolean;
};

const displayLimit = 8;
const batchSize = 2;
const kindSchema = z.enum(['private_sauna', 'shared_sauna', 'day_tent', 'overnight_tent']);
const minute = z.iso.datetime({ precision: 0 }).endsWith(':00Z');
const positive = z.int32().positive();
const querySchema = z
	.strictObject({
		facilityID: z.guid(),
		kind: kindSchema,
		startsAt: minute,
		endsAt: minute,
		people: positive
	})
	.refine(({ startsAt, endsAt }) => {
		const duration = Date.parse(endsAt) - Date.parse(startsAt);
		return duration > 0 && duration <= 366 * 86_400_000;
	});

const productSchema = z
	.strictObject({
		facilityID: z.guid(),
		id: z.guid(),
		name: z.string().refine((name) => name.trim() !== '' && Array.from(name).length <= 200),
		kind: kindSchema,
		capacity: positive,
		minimumDurationMinutes: positive,
		maximumDurationMinutes: positive,
		minimumNights: z.int32().nonnegative(),
		maximumNights: z.int32().nonnegative(),
		published: z.literal(true)
	})
	.refine(
		(product) =>
			product.minimumDurationMinutes <= product.maximumDurationMinutes &&
			product.minimumNights <= product.maximumNights &&
			(product.kind === 'overnight_tent' ? product.minimumNights > 0 : product.maximumNights === 0)
	);
const catalogSchema = z.strictObject({
	products: z.array(productSchema).max(displayLimit + 1)
});

const availabilitySchema = z.strictObject({
	remaining: z.int().nonnegative(),
	unit: z.enum(['seats', 'resources']),
	status: z.enum(['available', 'closed', 'sold_out', 'party_too_large']),
	guaranteed: z.literal(false)
});

function matchesRequest(result: Availability, product: Product, people: number): boolean {
	const shared = product.kind === 'shared_sauna';
	if (result.unit !== (shared ? 'seats' : 'resources')) return false;
	if (result.status === 'closed') return result.remaining === 0;
	if (people > product.capacity) return result.status === 'party_too_large';
	return result.status === (result.remaining < (shared ? people : 1) ? 'sold_out' : 'available');
}

export async function searchAvailability(
	query: Query,
	fetcher: (request: Request) => Promise<Response> = fetch
): Promise<SearchResult | null> {
	const parsed = querySchema.safeParse(query);
	if (!parsed.success) return null;
	const { facilityID, kind, startsAt, endsAt, people } = parsed.data;
	const signal = AbortSignal.timeout(5000);
	const client = createClient<paths>({
		baseUrl: 'http://127.0.0.1:8080',
		fetch: fetcher,
		redirect: 'error',
		credentials: 'omit',
		cache: 'no-store',
		signal
	});

	const catalog = await client
		.GET('/facilities/{facilityID}/products', {
			params: { path: { facilityID }, query: { kind, limit: displayLimit + 1 } }
		})
		.catch(() => null);
	if (!catalog || catalog.response.status !== 200) return null;
	const parsedCatalog = catalogSchema.safeParse(catalog.data);
	if (!parsedCatalog.success) return null;
	const { products } = parsedCatalog.data;
	if (
		products.some(
			(p) => p.facilityID.toLowerCase() !== facilityID.toLowerCase() || p.kind !== kind
		) ||
		new Set(products.map((p) => p.id.toLowerCase())).size !== products.length
	)
		return null;

	// The API shares one rate limit across all anonymous searches.
	let rateLimited = false;
	async function checkProduct(item: SearchResult['items'][number]) {
		const result = await client
			.GET('/facilities/{facilityID}/products/{productID}/availability', {
				params: {
					path: { facilityID, productID: item.product.id },
					query: { startsAt, endsAt, people }
				}
			})
			.catch(() => null);
		if (result?.response.status === 429) rateLimited = true;
		if (result?.response.status !== 200) return;
		const availability = availabilitySchema.safeParse(result.data);
		if (availability.success && matchesRequest(availability.data, item.product, people)) {
			item.availability = availability.data;
		}
	}

	const items: SearchResult['items'] = products.slice(0, displayLimit).map((product) => ({
		product,
		availability: null
	}));
	for (let index = 0; index < items.length; index += batchSize) {
		if (rateLimited || signal.aborted) break;
		await Promise.all(items.slice(index, index + batchSize).map(checkProduct));
	}
	return { items, truncated: products.length > displayLimit };
}
