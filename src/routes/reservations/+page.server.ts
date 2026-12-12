import { z } from 'zod';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url, setHeaders }) => {
	setHeaders({ 'Cache-Control': 'no-store' });
	const selected = z
		.guid()
		.safeParse(url.searchParams.get('facilityID') ?? process.env.SAUNA_PUBLIC_FACILITY_ID);
	return { facilityID: selected.success ? selected.data : '' };
};
