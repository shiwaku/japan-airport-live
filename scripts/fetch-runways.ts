/**
 * 空港の滑走路の中心線を OpenStreetMap（Overpass API）から取り、src/lib/data/runways.json に書き出す。
 * 滑走路の向きはめったに変わらないので、空港を足したときだけ実行すればよい。
 *
 *   node scripts/fetch-runways.ts
 *
 * 出力は OpenStreetMap の派生データ（ODbL）。
 */
import { writeFile } from 'node:fs/promises';

const AIRPORTS = [
	{
		code: 'HND',
		name: '羽田',
		lat: 35.5494,
		lon: 139.7798,
		refs: ['16R/34L', '16L/34R', '04/22', '05/23']
	},
	// 隣の千歳基地（18/36）は別の飛行場なので取らない
	{ code: 'CTS', name: '新千歳', lat: 42.7752, lon: 141.6923, refs: ['01R/19L', '01L/19R'] }
];

/** 空港の中心からこの距離（m）以内の aeroway=runway を取る */
const RADIUS_M = 6000;

interface OverpassWay {
	type: 'way';
	id: number;
	tags?: Record<string, string>;
	geometry?: { lat: number; lon: number }[];
}

/** 混んでいて断られることがあるので、ミラーを順に試し、間隔を倍にしながら繰り返す */
const ENDPOINTS = [
	'https://overpass-api.de/api/interpreter',
	'https://overpass.private.coffee/api/interpreter'
];

async function fetchRunways(lat: number, lon: number): Promise<OverpassWay[]> {
	const query = `[out:json][timeout:60];way["aeroway"="runway"](around:${RADIUS_M},${lat},${lon});out geom tags;`;
	let wait = 5000;
	for (let attempt = 0; attempt < 6; attempt++) {
		const url = ENDPOINTS[attempt % ENDPOINTS.length]!;
		const res = await fetch(url, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				'User-Agent': 'runway-fetch/0.1'
			},
			body: new URLSearchParams({ data: query })
		});
		if (res.ok) {
			const json = (await res.json()) as { elements: OverpassWay[] };
			return json.elements.filter((e) => e.type === 'way' && e.geometry && e.tags?.ref);
		}
		console.warn(`${url}: ${res.status}、${wait / 1000}秒待って再試行`);
		await new Promise((r) => setTimeout(r, wait));
		wait *= 2;
	}
	throw new Error('Overpass API から取得できなかった');
}

/** いちばん離れた2点（滑走路の両端） */
function farthestPair(points: [number, number][]): [number, number][] {
	let best: [[number, number], [number, number]] = [points[0]!, points[0]!];
	let bestD = -1;
	for (const a of points) {
		for (const b of points) {
			const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
			if (d > bestD) [bestD, best] = [d, [a, b]];
		}
	}
	return best;
}

const runways: Record<string, { ref: string; path: [number, number][] }[]> = {};
for (const ap of AIRPORTS) {
	const ways = await fetchRunways(ap.lat, ap.lon);
	runways[ap.code] = ap.refs.map((ref) => {
		// 1本の滑走路が橋などで複数の way に分かれていることがあるので、同じ ref の点をまとめる
		const points = ways
			.filter((w) => w.tags!.ref === ref)
			.flatMap((w) => w.geometry!.map((p) => [p.lon, p.lat] as [number, number]));
		if (points.length === 0) throw new Error(`${ap.code} ${ref} が見つからない`);
		return { ref, path: farthestPair(points) };
	});
	console.log(`${ap.name}（${ap.code}）: ${runways[ap.code]!.map((r) => r.ref).join(', ')}`);
}

const out = new URL('../src/lib/data/runways.json', import.meta.url);
await writeFile(
	out,
	JSON.stringify(
		{
			source: 'OpenStreetMap contributors (ODbL), aeroway=runway',
			fetchedAt: new Date().toISOString(),
			runways
		},
		null,
		'\t'
	) + '\n'
);
console.log(`書き出し: ${out.pathname}`);
