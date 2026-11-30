import runwayData from './data/runways.json' with { type: 'json' };

export type AirportCode = 'HND' | 'CTS';

/** 滑走路の片側の向き（例: 34L は北西へ向かって使う） */
export interface RunwayEnd {
	/** 例: '34L' */
	designator: string;
	/** その向きで滑走路を使うときの進行方向（真方位、度） */
	heading: number;
	/** 進入側の端（着陸機が最初に通る側）の座標 */
	threshold: [number, number];
	/** 反対側の端の座標 */
	end: [number, number];
}

export interface Runway {
	ref: string;
	path: [number, number][];
	ends: [RunwayEnd, RunwayEnd];
}

export interface Airport {
	code: AirportCode;
	name: string;
	/** 空港の基準点 [経度, 緯度] */
	center: [number, number];
	/** 地図の初期ズーム */
	zoom: number;
	runways: Runway[];
	/**
	 * 着陸に使われている滑走路の番号（L/R を除く）から、運用の名前を引く。
	 * 番号が載っていなければ「○○に着陸」とだけ出す。
	 */
	flowNames: Record<string, string>;
}

/** 2点間の方位（真方位、度）。距離が短いので平面で近似する */
export function bearing(from: [number, number], to: [number, number]): number {
	const dx = (to[0] - from[0]) * Math.cos((from[1] * Math.PI) / 180);
	const dy = to[1] - from[1];
	return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

/** 方位の差（0〜180度） */
export function angleDiff(a: number, b: number): number {
	const d = Math.abs(a - b) % 360;
	return d > 180 ? 360 - d : d;
}

/**
 * OSM の ref（例: '16R/34L'）と中心線の両端から、両方向の RunwayEnd を作る。
 * 番号×10 が磁方位に近いので、中心線の方位に近い方の番号をその向きに割り当てる
 * （日本の偏角は 10度未満なので、180度違う2つを取り違えることはない）。
 */
export function buildRunway(ref: string, path: [number, number][]): Runway {
	const [a, b] = [path[0]!, path[path.length - 1]!];
	const ab = bearing(a, b);
	const [d1, d2] = ref.split('/') as [string, string];
	const num = (d: string) => parseInt(d, 10) * 10;
	// d1 が a→b の向きなら、d1 の進入端は a
	const d1IsAB = angleDiff(num(d1), ab) < angleDiff(num(d2), ab);
	const forward: RunwayEnd = {
		designator: d1IsAB ? d1 : d2,
		heading: ab,
		threshold: a,
		end: b
	};
	const backward: RunwayEnd = {
		designator: d1IsAB ? d2 : d1,
		heading: (ab + 180) % 360,
		threshold: b,
		end: a
	};
	return { ref, path: [a, b], ends: [forward, backward] };
}

const raw = runwayData.runways as Record<AirportCode, { ref: string; path: [number, number][] }[]>;

export const AIRPORTS: Record<AirportCode, Airport> = {
	HND: {
		code: 'HND',
		name: '羽田',
		center: [139.7798, 35.5494],
		zoom: 9.2,
		runways: raw.HND.map((r) => buildRunway(r.ref, r.path)),
		// 国交省の説明に合わせる。北風時は34に着陸、南風時は22/23に着陸、
		// 南風時の15〜19時（新経路）は都心側から16に着陸する
		flowNames: {
			'34': '北風運用',
			'22': '南風運用',
			'23': '南風運用',
			'16': '南風運用（都心上空の新経路）'
		}
	},
	CTS: {
		code: 'CTS',
		name: '新千歳',
		center: [141.6923, 42.7752],
		zoom: 9.2,
		runways: raw.CTS.map((r) => buildRunway(r.ref, r.path)),
		flowNames: {
			'01': '北向き運用（南から進入）',
			'19': '南向き運用（北から進入）'
		}
	}
};

export const AIRPORT_CODES: AirportCode[] = ['HND', 'CTS'];

export function isAirportCode(code: string): code is AirportCode {
	return (AIRPORT_CODES as string[]).includes(code);
}
