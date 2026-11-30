import { ADSB_CACHE_SECONDS, ADSB_PRIMARY } from '$app/env/private';
import { error, json } from '@sveltejs/kit';
import { env } from 'cloudflare:workers';
import { AIRPORTS, isAirportCode, type AirportCode } from '#lib/airports.ts';
import {
	fetchAircraft,
	getAircraft,
	type AdsbOptions,
	type AircraftResponse
} from '#lib/server/adsb.ts';
import type { RequestHandler } from './$types';

/**
 * 取り置きは Durable Object（workers/aircraft-hub）1 つにまとめ、何人が見ていても取得元への
 * 問い合わせを空港ごとに取り置きの秒数に 1 回にする。取得そのものはこの Worker でする
 * （Durable Object から外への通信は IP アドレスが決まっていて、adsb.lol の回数を使い切っていることがあるため）。
 * Durable Object がない（Node や、hub を動かしていない開発時）か、無料枠を超えるなどして呼べないときは、
 * この Worker の中だけの取り置きで直接取る。
 */
async function load(code: AirportCode, options: AdsbOptions): Promise<AircraftResponse> {
	// adapter-cloudflare では、バインディングは platform ではなく cloudflare:workers の env から読む
	const hub = env.AIRCRAFT_HUB?.getByName('hub');
	let claim: { body: AircraftResponse | null; fetch: boolean } | undefined;
	if (hub) {
		try {
			claim = await hub.claim(code, options.cacheSeconds);
		} catch (e) {
			console.warn('aircraft-hub を呼べなかったので直接取る:', e);
		}
	}
	if (!hub || !claim) return getAircraft(AIRPORTS[code], options);
	if (claim.body && !claim.fetch) return claim.body;
	// 取りに行く役になった（か、まだ一度も取れていない）
	try {
		const body = await fetchAircraft(AIRPORTS[code], options);
		await hub.store(code, body).catch((e) => console.warn('aircraft-hub に書けなかった:', e));
		return body;
	} catch (e) {
		// 取れなければ古い値を返す（画面は取得時刻で古さがわかる）
		if (claim.body) return claim.body;
		throw e;
	}
}

export const GET: RequestHandler = async ({ params }) => {
	const code = params.code.toUpperCase();
	if (!isAirportCode(code)) error(404, `未対応の空港: ${params.code}`);
	const options: AdsbOptions = {
		primary: ADSB_PRIMARY === 'adsb.fi' ? 'adsb.fi' : 'adsb.lol',
		cacheSeconds: ADSB_CACHE_SECONDS
	};
	try {
		const data = await load(code, options);
		return json(data, { headers: { 'Cache-Control': 'no-store' } });
	} catch (e) {
		error(502, e instanceof Error ? e.message : 'ADS-B を取得できなかった');
	}
};
