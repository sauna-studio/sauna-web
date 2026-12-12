import { proxyBooking } from '#lib/server/booking-proxy.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ request, url, params }) =>
	proxyBooking(request, url, params.path ?? '');
