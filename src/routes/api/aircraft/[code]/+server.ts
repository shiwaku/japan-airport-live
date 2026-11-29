import { error, json } from '@sveltejs/kit';
import { AIRPORTS, isAirportCode } from '#lib/airports.ts';
import { getAircraft } from '#lib/server/adsb.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
	const code = params.code.toUpperCase();
	if (!isAirportCode(code)) error(404, `未対応の空港: ${params.code}`);
	try {
		const data = await getAircraft(AIRPORTS[code]);
		return json(data, { headers: { 'Cache-Control': 'no-store' } });
	} catch (e) {
		error(502, e instanceof Error ? e.message : 'ADS-B を取得できなかった');
	}
};
