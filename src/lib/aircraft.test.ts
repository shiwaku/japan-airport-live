import { describe, expect, it } from 'vitest';
import { AIRPORTS, buildRunway } from './airports.ts';
import {
	displayName,
	estimateFlow,
	normalize,
	phaseOf,
	runwayUseOf,
	type Aircraft
} from './aircraft.ts';

const HND = AIRPORTS.HND;
const CTS = AIRPORTS.CTS;

function ac(over: Partial<Aircraft>): Aircraft {
	return {
		hex: 'abc123',
		flight: 'TEST1',
		reg: null,
		type: 'B738',
		lon: 0,
		lat: 0,
		alt: 3000,
		onGround: false,
		gs: 150,
		track: 0,
		vrate: 0,
		squawk: null,
		seenPos: 0,
		...over
	};
}

/** 滑走路の進入端から、進行方向の逆へ km だけ戻った点 */
function before(designator: string, airport = HND, km = 4): [number, number] {
	const end = airport.runways.flatMap((r) => r.ends).find((e) => e.designator === designator)!;
	const r = (((end.heading + 180) % 360) * Math.PI) / 180;
	const [lon, lat] = end.threshold;
	return [
		lon + (km * Math.sin(r)) / (111.32 * Math.cos((lat * Math.PI) / 180)),
		lat + (km * Math.cos(r)) / 110.57
	];
}

describe('buildRunway', () => {
	it('番号を正しい向きに割り当てる', () => {
		const a = HND.runways.find((r) => r.ref === '16R/34L')!;
		const e34 = a.ends.find((e) => e.designator === '34L')!;
		const e16 = a.ends.find((e) => e.designator === '16R')!;
		// 34 は北北西（偏角を足して 330度前後）、16 は南南東
		expect(e34.heading).toBeGreaterThan(320);
		expect(e34.heading).toBeLessThan(345);
		expect(e16.heading).toBeGreaterThan(140);
		expect(e16.heading).toBeLessThan(165);
	});

	it('中心線の向きが ref と逆に並んでいても扱える', () => {
		const rw = buildRunway('01/19', [
			[141.69, 42.79],
			[141.69, 42.76]
		]);
		expect(rw.ends[0].designator).toBe('19');
		expect(rw.ends[1].designator).toBe('01');
	});
});

describe('normalize', () => {
	it('地上の機体は高度を null にする', () => {
		const a = normalize({ hex: 'x', lat: 35, lon: 139, alt_baro: 'ground', flight: 'JAL1  ' });
		expect(a?.onGround).toBe(true);
		expect(a?.alt).toBeNull();
		expect(a?.flight).toBe('JAL1');
	});
	it('位置がなければ捨てる', () => {
		expect(normalize({ hex: 'x', alt_baro: 1000 })).toBeNull();
	});
});

describe('runwayUseOf', () => {
	it('34L の手前を北へ降下していれば 34L への着陸', () => {
		const end = HND.runways.flatMap((r) => r.ends).find((e) => e.designator === '34L')!;
		const [lon, lat] = before('34L');
		const use = runwayUseOf(ac({ lon, lat, alt: 1300, track: end.heading, vrate: -700 }), HND);
		expect(use).toMatchObject({ designator: '34L', kind: 'arrival' });
	});

	it('新千歳の 19R への着陸を、平行な 19L と区別する', () => {
		const end = CTS.runways.flatMap((r) => r.ends).find((e) => e.designator === '19R')!;
		const [lon, lat] = before('19R', CTS);
		const use = runwayUseOf(ac({ lon, lat, alt: 1300, track: end.heading, vrate: -700 }), CTS);
		expect(use).toMatchObject({ designator: '19R', kind: 'arrival' });
	});

	it('高い機体は判定しない', () => {
		const [lon, lat] = before('34L');
		expect(runwayUseOf(ac({ lon, lat, alt: 8000, track: 335 }), HND)).toBeNull();
	});
});

describe('estimateFlow', () => {
	it('羽田で 22/23 に着陸していれば南風運用', () => {
		const flow = estimateFlow(
			[
				{ hex: 'a', flight: null, designator: '22', kind: 'arrival' },
				{ hex: 'b', flight: null, designator: '23', kind: 'arrival' },
				{ hex: 'c', flight: null, designator: '23', kind: 'arrival' },
				{ hex: 'd', flight: null, designator: '16R', kind: 'departure' }
			],
			HND
		);
		expect(flow.name).toBe('南風運用');
		expect(flow.arrivals[0]).toEqual({ designator: '23', count: 2 });
	});
});

describe('phaseOf', () => {
	it('空港へ向かって降下していれば着陸に向かう', () => {
		const [lon, lat] = before('34L', HND, 20);
		expect(phaseOf(ac({ lon, lat, alt: 5000, track: 335, vrate: -1000 }), HND)).toBe('arriving');
	});
	it('空港から離れて上昇していれば離陸', () => {
		const [lon, lat] = before('34L', HND, 20);
		expect(phaseOf(ac({ lon, lat, alt: 5000, track: 155, vrate: 2000 }), HND)).toBe('departing');
	});
});

describe('displayName', () => {
	it('便名を優先し、短すぎる便名や便名がないときは機体記号を使う', () => {
		expect(displayName({ flight: 'JAL123', reg: 'JA123J', hex: '86abcd' })).toBe('JAL123');
		// 実データ（2026-11-30、羽田の近くのヘリコプター）で便名が「N」だった
		expect(displayName({ flight: 'N', reg: 'JA505J', hex: '85c1a4' })).toBe('JA505J');
		expect(displayName({ flight: null, reg: 'JA215J', hex: '84b7e0' })).toBe('JA215J');
		expect(displayName({ flight: 'N', reg: null, hex: '85c1a4' })).toBe('N');
		expect(displayName({ flight: null, reg: null, hex: '87aaeb' })).toBe('87aaeb');
	});
});
