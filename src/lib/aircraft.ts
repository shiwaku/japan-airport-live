import { angleDiff, bearing, type Airport, type RunwayEnd } from './airports.ts';

/** API から返す1機分（ADS-B の受信値を必要なものだけに絞ったもの） */
export interface Aircraft {
	hex: string;
	/** 便名（コールサイン）。ないこともある */
	flight: string | null;
	/** 機体記号 */
	reg: string | null;
	/** 機種（ICAO の型式コード） */
	type: string | null;
	lon: number;
	lat: number;
	/** 気圧高度（ft）。地上なら null */
	alt: number | null;
	onGround: boolean;
	/** 対地速度（kt） */
	gs: number | null;
	/** 進行方向（真方位、度） */
	track: number | null;
	/** 昇降率（ft/分）。上昇が正 */
	vrate: number | null;
	squawk: string | null;
	/** 最後に位置を受信してからの秒数 */
	seenPos: number | null;
}

/**
 * 画面に出す機体の名前。便名、なければ機体記号、それもなければ ICAO の 24 ビットアドレス。
 * 便名の欄に「N」のような短い値しか入っていない機体（自家用機・ヘリコプターなど）は、機体記号を使う。
 */
export function displayName(ac: Pick<Aircraft, 'flight' | 'reg' | 'hex'>): string {
	const flight = ac.flight && ac.flight.length >= 3 ? ac.flight : null;
	return flight ?? ac.reg ?? ac.flight ?? ac.hex;
}

export type Phase = 'arriving' | 'departing' | 'ground' | 'other';

export const PHASE_LABEL: Record<Phase, string> = {
	arriving: '着陸に向かう',
	departing: '離陸して上昇中',
	ground: '地上',
	other: 'そのほか（通過など）'
};

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null =>
	typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/** adsb.lol・adsb.fi（どちらも ADSBExchange v2 互換）の1機分を Aircraft にする */
export function normalize(raw: Record<string, unknown>): Aircraft | null {
	const lon = num(raw.lon);
	const lat = num(raw.lat);
	const hex = str(raw.hex);
	if (lon === null || lat === null || hex === null) return null;
	const onGround = raw.alt_baro === 'ground';
	return {
		hex,
		flight: str(raw.flight),
		reg: str(raw.r),
		type: str(raw.t),
		lon,
		lat,
		alt: onGround ? null : num(raw.alt_baro),
		onGround,
		gs: num(raw.gs),
		track: num(raw.track) ?? num(raw.true_heading),
		vrate: num(raw.baro_rate) ?? num(raw.geom_rate),
		squawk: str(raw.squawk),
		seenPos: num(raw.seen_pos)
	};
}

/** 2点間の距離（km）。球面の余弦定理 */
export function distanceKm(a: [number, number], b: [number, number]): number {
	const r = Math.PI / 180;
	const c =
		Math.sin(a[1] * r) * Math.sin(b[1] * r) +
		Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
	return 6371 * Math.acos(Math.min(1, Math.max(-1, c)));
}

/** 着陸・離陸の途中とみなす高度の上限（ft） */
const ARRIVAL_MAX_ALT = 12000;
const DEPARTURE_MAX_ALT = 15000;
/** 降下中・上昇中とみなす昇降率（ft/分） */
const VRATE_THRESHOLD = 300;

/**
 * 空港との関係で機体を分ける。ADS-B には行き先がないので、高度と昇降率と向きからの推定。
 * 近くの別の空港（羽田なら成田・調布など）に降りる機体も「着陸に向かう」に入ることがある。
 */
export function phaseOf(ac: Aircraft, airport: Airport): Phase {
	if (ac.onGround) return 'ground';
	if (ac.alt === null) return 'other';
	const pos: [number, number] = [ac.lon, ac.lat];
	const toAirport = bearing(pos, airport.center);
	const heading = ac.track;
	const facingAirport = heading !== null && angleDiff(heading, toAirport) < 90;
	if (ac.alt < ARRIVAL_MAX_ALT && ac.vrate !== null && ac.vrate <= -VRATE_THRESHOLD) {
		return facingAirport || ac.alt < 3000 ? 'arriving' : 'other';
	}
	if (ac.alt < DEPARTURE_MAX_ALT && ac.vrate !== null && ac.vrate >= VRATE_THRESHOLD) {
		return !facingAirport || ac.alt < 3000 ? 'departing' : 'other';
	}
	// 最終進入中は昇降率が小さく出ることがあるので、低くて空港に向かっていれば着陸とみなす
	if (ac.alt < 2500 && facingAirport && distanceKm(pos, airport.center) < 15) return 'arriving';
	return 'other';
}

/** 滑走路の向きを推定する範囲 */
const RUNWAY_MAX_DIST_KM = 12;
const RUNWAY_MAX_ALT = 3000;
const RUNWAY_MIN_GS = 90;
const RUNWAY_MAX_ANGLE = 20;
/** 延長した中心線からの横ずれ（km）の上限 */
const RUNWAY_MAX_OFFSET_KM = 1.5;

export interface RunwayUse {
	hex: string;
	flight: string | null;
	designator: string;
	kind: 'arrival' | 'departure';
}

/** 点 p の、線分 a→b の延長線からの横ずれ（km）と、a からの前後の位置（km、b 側が正） */
function alongCross(
	p: [number, number],
	a: [number, number],
	b: [number, number]
): { along: number; cross: number } {
	const k = Math.cos((a[1] * Math.PI) / 180) * 111.32;
	const [px, py] = [(p[0] - a[0]) * k, (p[1] - a[1]) * 110.57];
	const [bx, by] = [(b[0] - a[0]) * k, (b[1] - a[1]) * 110.57];
	const len = Math.hypot(bx, by);
	return { along: (px * bx + py * by) / len, cross: (px * by - py * bx) / len };
}

/**
 * 低く飛んでいる機体の向きと位置から、どの滑走路をどちら向きに使っているかを推定する。
 * 着陸か離陸かは昇降率で、なければ滑走路の手前か先かで決める。
 */
export function runwayUseOf(ac: Aircraft, airport: Airport): RunwayUse | null {
	if (ac.onGround || ac.alt === null || ac.track === null) return null;
	if (ac.alt > RUNWAY_MAX_ALT || (ac.gs ?? 0) < RUNWAY_MIN_GS) return null;
	const pos: [number, number] = [ac.lon, ac.lat];
	if (distanceKm(pos, airport.center) > RUNWAY_MAX_DIST_KM) return null;

	let best: { end: RunwayEnd; along: number; cross: number } | null = null;
	for (const rw of airport.runways) {
		for (const end of rw.ends) {
			if (angleDiff(ac.track, end.heading) > RUNWAY_MAX_ANGLE) continue;
			const { along, cross } = alongCross(pos, end.threshold, end.end);
			if (Math.abs(cross) > RUNWAY_MAX_OFFSET_KM) continue;
			if (!best || Math.abs(cross) < Math.abs(best.cross)) best = { end, along, cross };
		}
	}
	if (!best) return null;
	let kind: RunwayUse['kind'];
	if (ac.vrate !== null && Math.abs(ac.vrate) >= VRATE_THRESHOLD) {
		kind = ac.vrate < 0 ? 'arrival' : 'departure';
	} else {
		// 進入端より手前にいれば着陸、先にいれば離陸
		kind = best.along < 0 ? 'arrival' : 'departure';
	}
	return { hex: ac.hex, flight: ac.flight, designator: best.end.designator, kind };
}

/** '34L' → '34' */
export const runwayNumber = (designator: string): string => designator.replace(/[LRC]$/, '');

export interface FlowEstimate {
	/** 運用の名前。決められなければ null */
	name: string | null;
	/** 着陸に使われている滑走路（多い順） */
	arrivals: { designator: string; count: number }[];
	/** 離陸に使われている滑走路（多い順） */
	departures: { designator: string; count: number }[];
}

function countBy(uses: RunwayUse[]): { designator: string; count: number }[] {
	const m = new Map<string, number>();
	for (const u of uses) m.set(u.designator, (m.get(u.designator) ?? 0) + 1);
	return [...m]
		.map(([designator, count]) => ({ designator, count }))
		.sort((a, b) => b.count - a.count || a.designator.localeCompare(b.designator));
}

/** 直近の滑走路の使われ方から、運用を推定する。着陸を優先し、なければ離陸から決める */
export function estimateFlow(uses: RunwayUse[], airport: Airport): FlowEstimate {
	const arrivals = countBy(uses.filter((u) => u.kind === 'arrival'));
	const departures = countBy(uses.filter((u) => u.kind === 'departure'));
	let name: string | null = null;
	const topArr = arrivals[0];
	if (topArr) {
		const n = runwayNumber(topArr.designator);
		name = airport.flowNames[n] ?? `${n} に着陸`;
	} else if (departures[0]) {
		name = `${runwayNumber(departures[0].designator)} から離陸`;
	}
	return { name, arrivals, departures };
}
