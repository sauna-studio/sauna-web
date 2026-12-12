import type { LayoutServerLoad } from './$types';

// The initial document's policy also governs client-side navigation to the cart.
export const load: LayoutServerLoad = ({ setHeaders }) => {
	setHeaders({
		'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
		'X-Frame-Options': 'DENY',
		'Referrer-Policy': 'no-referrer'
	});
};
