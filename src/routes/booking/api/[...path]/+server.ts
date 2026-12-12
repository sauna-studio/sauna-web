import { proxyBooking } from '#lib/server/booking-proxy.js';
import type { RequestHandler } from './$types';

const handle: RequestHandler = ({ request, url, params }) =>
	proxyBooking(request, url, params.path ?? '');

export const GET = handle;
export const POST = handle;
