import { z } from 'zod';
import type { PageServerLoad } from './$types';
export const load: PageServerLoad = ({ url, setHeaders }) => {
	setHeaders({ 'Cache-Control': 'no-store' });
	const facility = z.guid().safeParse(url.searchParams.get('facilityID'));
	return { facilityID: facility.success ? facility.data : null };
};
