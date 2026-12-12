import { readSearch } from '#lib/forms/availability.js';
import { searchAvailability } from '#lib/server/availability.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url, setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
	const { values, minDate, issue, query } = readSearch(
		url.searchParams,
		process.env.SAUNA_PUBLIC_FACILITY_ID
	);
	return {
		values,
		minDate,
		issue,
		submitted: !!query,
		result: query ? await searchAvailability(query) : null
	};
};
