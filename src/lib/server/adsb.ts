import { normalize, type Aircraft } from '#lib/aircraft.ts';
import type { Airport } from '#lib/airports.ts';

/**
 * ADS-B の受信データを取る。adsb.lol と adsb.fi はどちらも ADSBExchange v2 互換の API で、
 * 同じ受信局のデータをかなり共有しているが、受信局の数は adsb.lol の方が多い（新千歳のまわりで差が出る）。
 *
 * - adsb.lol: 1日500回まで（応答の x-ratelimit-* で残りがわかる）。データは ODbL
 * - adsb.fi: 1秒1回まで。日の上限はない。非商用
 *
 * 既定は adsb.lol で、残りが少なくなったら（または断られたら）上限が戻るまで adsb.fi に切り替える。
 * どちらも同じ空港の結果をしばらく使い回し、利用回数を抑える。
 */

export type SourceName = 'adsb.lol' | 'adsb.fi';

export interface AircraftResponse {
	airport: string;
	source: SourceName;
	/** データの時刻（UNIX ミリ秒） */
	now: number;
	/** このサーバーが取得した時刻（UNIX ミリ秒） */
	fetchedAt: number;
	/** adsb.lol の残り回数（わかるときだけ） */
	quota: { remaining: number; limit: number; resetAt: number } | null;
	aircraft: Aircraft[];
}

/** 空港から半径何海里を取るか（約74km） */
const RADIUS_NM = 40;

/** adsb.lol の残りがこの回数以下になったら adsb.fi に切り替える */
const LOL_RESERVE = 20;

const USER_AGENT = 'japan-airport-live/0.1';

/** 取得の設定。SvelteKit の環境変数から読み、Durable Object にも渡す */
export interface AdsbOptions {
	/** 先に使う取得元 */
	primary: SourceName;
	/** 同じ空港の結果を使い回す秒数 */
	cacheSeconds: number;
}

let lolQuota: AircraftResponse['quota'] = null;

function lolAvailable(): boolean {
	if (!lolQuota) return true;
	if (Date.now() >= lolQuota.resetAt) return true;
	return lolQuota.remaining > LOL_RESERVE;
}

/** 'x-ratelimit-limit: 500, 500;w=86400' のような値から最初の数を取る */
function firstInt(v: string | null): number | null {
	if (!v) return null;
	const n = parseInt(v, 10);
	return Number.isFinite(n) ? n : null;
}

async function fetchLol(
	airport: Airport
): Promise<Omit<AircraftResponse, 'airport' | 'fetchedAt'>> {
	const [lon, lat] = airport.center;
	const res = await fetch(`https://api.adsb.lol/v2/point/${lat}/${lon}/${RADIUS_NM}`, {
		headers: { 'User-Agent': USER_AGENT }
	});
	const remaining = firstInt(res.headers.get('x-ratelimit-remaining'));
	const limit = firstInt(res.headers.get('x-ratelimit-limit'));
	const reset = firstInt(res.headers.get('x-ratelimit-reset'));
	if (remaining !== null && limit !== null && reset !== null) {
		lolQuota = { remaining, limit, resetAt: Date.now() + reset * 1000 };
	}
	if (res.status === 429) {
		lolQuota = {
			remaining: 0,
			limit: limit ?? 0,
			resetAt: Date.now() + (reset ?? 3600) * 1000
		};
	}
	if (!res.ok) throw new Error(`adsb.lol: ${res.status}`);
	const json = (await res.json()) as { ac?: Record<string, unknown>[]; now?: number };
	return {
		source: 'adsb.lol',
		now: json.now ?? Date.now(),
		quota: lolQuota,
		aircraft: (json.ac ?? []).map(normalize).filter((a) => a !== null)
	};
}

/** adsb.fi は1秒1回までなので、呼び出しのあいだを空ける */
let fiLast = 0;
let fiQueue: Promise<unknown> = Promise.resolve();

function fetchFi(airport: Airport): Promise<Omit<AircraftResponse, 'airport' | 'fetchedAt'>> {
	const run = async () => {
		const wait = fiLast + 1100 - Date.now();
		if (wait > 0) await new Promise((r) => setTimeout(r, wait));
		fiLast = Date.now();
		const [lon, lat] = airport.center;
		const res = await fetch(
			`https://opendata.adsb.fi/api/v2/lat/${lat}/lon/${lon}/dist/${RADIUS_NM}`,
			{ headers: { 'User-Agent': USER_AGENT } }
		);
		if (!res.ok) throw new Error(`adsb.fi: ${res.status}`);
		const json = (await res.json()) as { aircraft?: Record<string, unknown>[]; now?: number };
		return {
			source: 'adsb.fi' as const,
			// adsb.fi の now は秒のことがある
			now: json.now ? (json.now < 1e12 ? json.now * 1000 : json.now) : Date.now(),
			quota: lolQuota,
			aircraft: (json.aircraft ?? []).map(normalize).filter((a) => a !== null)
		};
	};
	const p = fiQueue.then(run, run);
	fiQueue = p.catch(() => undefined);
	return p;
}

export async function fetchAircraft(
	airport: Airport,
	{ primary }: Pick<AdsbOptions, 'primary'>
): Promise<AircraftResponse> {
	const order: SourceName[] =
		primary === 'adsb.lol' && lolAvailable() ? ['adsb.lol', 'adsb.fi'] : ['adsb.fi', 'adsb.lol'];
	// どの取得元がなぜだめだったかを、まとめてエラーにする
	const errors: string[] = [];
	for (const source of order) {
		if (source === 'adsb.lol' && !lolAvailable()) {
			errors.push(`adsb.lol: 残り ${lolQuota?.remaining ?? '?'} 回のため使わない`);
			continue;
		}
		try {
			const r = source === 'adsb.lol' ? await fetchLol(airport) : await fetchFi(airport);
			return { ...r, airport: airport.code, fetchedAt: Date.now() };
		} catch (e) {
			errors.push(e instanceof Error ? e.message : String(e));
		}
	}
	throw new Error(errors.join(' / ') || 'ADS-B を取得できなかった');
}

const cache = new Map<string, { at: number; value: Promise<AircraftResponse> }>();

/** 同じ空港はキャッシュの秒数のあいだ同じ結果を返す（取得中の要求も相乗りさせる） */
export function getAircraft(airport: Airport, options: AdsbOptions): Promise<AircraftResponse> {
	const hit = cache.get(airport.code);
	if (hit && Date.now() - hit.at < options.cacheSeconds * 1000) return hit.value;
	const value = fetchAircraft(airport, options);
	cache.set(airport.code, { at: Date.now(), value });
	// 失敗した結果は使い回さない
	value.catch(() => cache.delete(airport.code));
	return value;
}
