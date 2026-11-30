<script lang="ts">
	import { onMount } from 'svelte';
	import maplibregl from 'maplibre-gl';
	import { asset } from '$app/paths';
	import type { Airport } from './airports.ts';
	import {
		distanceKm,
		estimateFlow,
		phaseOf,
		PHASE_LABEL,
		runwayUseOf,
		type Aircraft,
		type Phase,
		type RunwayUse
	} from './aircraft.ts';
	import type { AircraftResponse } from './server/adsb.ts';
	import { ensurePmtiles, loadBaseStyle } from './map/style.ts';
	import { MapboxOverlay } from '@deck.gl/mapbox';
	import { WebMercatorViewport } from '@deck.gl/core';
	import {
		ALT_EXAGGERATION,
		flightLayers,
		LABEL_OFFSET_Y,
		placeLabels,
		zOf,
		type Label3D,
		type Plane3D
	} from './map/flight3d.ts';

	let { airport }: { airport: Airport } = $props();

	/** 取り直す間隔（ms）。サーバーのキャッシュ（既定30秒）と合わせる */
	const POLL_MS = 30_000;
	/** ダッシュボードで数える範囲（km） */
	const DASH_RADIUS_KM = 50;
	/** 滑走路の使われ方を覚えておく時間（ms） */
	const RUNWAY_WINDOW_MS = 15 * 60_000;
	/** 航跡を残す時間（ms） */
	const TRAIL_MS = 10 * 60_000;

	const PHASE_COLOR: Record<Phase, string> = {
		arriving: '#38bdf8',
		departing: '#fb923c',
		ground: '#64748b',
		other: '#e2e8f0'
	};

	let container: HTMLDivElement;
	let map: maplibregl.Map | undefined;
	let data = $state<AircraftResponse | null>(null);
	let errorMessage = $state<string | null>(null);
	let loading = $state(true);
	/**
	 * 機体を高さ付きで描く deck.gl。地図の上に別のキャンバスで重ねる（interleaved にすると、
	 * 便名の札が遠近で大きさを変え、重なりの判定も効かなくなる）
	 */
	let overlay: MapboxOverlay | undefined;
	/** 便名の札（HTML で一定の大きさに描く）と、その元になる機体 */
	let labels3d = $state<Label3D[]>([]);
	let planes3d: Plane3D[] = [];
	/** 機体ごとの最近の位置（航跡）と気圧高度（ft）。地図に直接渡すだけなので、リアクティブにしない */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const trails = new Map<string, { t: number; p: [number, number]; alt: number }[]>();
	/** 機体ごとの、最後に推定した滑走路の使い方 */
	let runwayUses = $state(new Map<string, { use: RunwayUse; at: number }>());

	type Row = Aircraft & { phase: Phase; dist: number };

	const rows = $derived.by<Row[]>(() => {
		if (!data) return [];
		return data.aircraft
			.map((ac) => ({
				...ac,
				phase: phaseOf(ac, airport),
				dist: distanceKm([ac.lon, ac.lat], airport.center)
			}))
			.filter((r) => r.dist <= DASH_RADIUS_KM);
	});

	const counts = $derived.by(() => {
		const c: Record<Phase, number> = { arriving: 0, departing: 0, ground: 0, other: 0 };
		for (const r of rows) c[r.phase]++;
		return c;
	});

	const flow = $derived(
		estimateFlow(
			[...runwayUses.values()].map((v) => v.use),
			airport
		)
	);

	const arriving = $derived(
		rows.filter((r) => r.phase === 'arriving').sort((a, b) => a.dist - b.dist)
	);
	const departing = $derived(
		rows.filter((r) => r.phase === 'departing').sort((a, b) => a.dist - b.dist)
	);

	function circle(center: [number, number], km: number): [number, number][] {
		const pts: [number, number][] = [];
		for (let i = 0; i <= 96; i++) {
			const a = (i / 96) * 2 * Math.PI;
			pts.push([
				center[0] + (km / (111.32 * Math.cos((center[1] * Math.PI) / 180))) * Math.sin(a),
				center[1] + (km / 110.57) * Math.cos(a)
			]);
		}
		return pts;
	}

	/** 前回の受信から今までの移動を、対地速度と進行方向から推し量る（最大60秒） */
	function extrapolate(ac: Aircraft, now: number, dataNow: number): [number, number] {
		if (ac.onGround || ac.gs === null || ac.track === null) return [ac.lon, ac.lat];
		const dt = Math.min(60, Math.max(0, (now - dataNow) / 1000 + (ac.seenPos ?? 0)));
		const km = (ac.gs * 1.852 * dt) / 3600;
		const r = (ac.track * Math.PI) / 180;
		return [
			ac.lon + (km * Math.sin(r)) / (111.32 * Math.cos((ac.lat * Math.PI) / 180)),
			ac.lat + (km * Math.cos(r)) / 110.57
		];
	}

	function updateMap() {
		if (!map || !data) return;
		const now = Date.now();
		// 描くたびに作り直す一時的な表なので、リアクティブにしない
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const colorByHex = new Map<string, string>();
		planes3d = data.aircraft.map((ac): Plane3D => {
			const phase = phaseOf(ac, airport);
			colorByHex.set(ac.hex, PHASE_COLOR[phase]);
			return {
				hex: ac.hex,
				position: extrapolate(ac, now, data!.fetchedAt),
				altFt: ac.alt ?? 0,
				track: ac.track ?? 0,
				color: PHASE_COLOR[phase],
				// 地上の機体は空港に固まって重なるだけなので、便名を出さない。
				// 高度は札を短くするため単位と桁区切りを付けない（ft）
				label:
					phase === 'ground'
						? ''
						: [ac.flight ?? ac.reg ?? ac.hex, ac.alt !== null ? String(ac.alt) : '']
								.filter(Boolean)
								.join('  '),
				// 重なったときに残す順。着陸・離陸の機体を、通過する機体より優先する
				priority: phase === 'arriving' || phase === 'departing' ? 2 : 1
			};
		});
		const paths = [...trails]
			.filter(([, pts]) => pts.length >= 2)
			.map(([hex, pts]) => ({
				color: colorByHex.get(hex) ?? '#94a3b8',
				path: pts.map((x): [number, number, number] => [...x.p, zOf(x.alt)])
			}));
		overlay?.setProps({ layers: flightLayers(planes3d, paths) });
		layoutLabels();
	}

	/** 便名の札を、いまの地図の向き・傾きで画面の位置に置き直す */
	function layoutLabels() {
		if (!map) return;
		const { clientWidth: width, clientHeight: height } = container;
		const c = map.getCenter();
		// deck.gl が機体を描くのと同じ投影で、高さ付きの位置を画面の座標にする
		const viewport = new WebMercatorViewport({
			width,
			height,
			longitude: c.lng,
			latitude: c.lat,
			zoom: map.getZoom(),
			pitch: map.getPitch(),
			bearing: map.getBearing()
		});
		labels3d = placeLabels(planes3d, (p) => viewport.project(p), width, height);
	}

	async function poll() {
		try {
			const res = await fetch(`/api/aircraft/${airport.code}`);
			if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
			const next = (await res.json()) as AircraftResponse;
			const now = Date.now();
			// 航跡と滑走路の使い方を足し、古いものを捨てる
			for (const ac of next.aircraft) {
				const list = trails.get(ac.hex) ?? [];
				const last = list[list.length - 1];
				if (!last || last.p[0] !== ac.lon || last.p[1] !== ac.lat) {
					list.push({ t: now, p: [ac.lon, ac.lat], alt: ac.alt ?? 0 });
				}
				trails.set(ac.hex, list);
			}
			for (const [hex, list] of trails) {
				const kept = list.filter((x) => now - x.t < TRAIL_MS);
				if (kept.length === 0) trails.delete(hex);
				else trails.set(hex, kept);
			}
			// 作り直して runwayUses に代入し直すので、SvelteMap でなくてよい
			// eslint-disable-next-line svelte/prefer-svelte-reactivity
			const uses = new Map(runwayUses);
			for (const ac of next.aircraft) {
				const use = runwayUseOf(ac, airport);
				if (use) uses.set(ac.hex, { use, at: now });
			}
			for (const [hex, v] of uses) if (now - v.at > RUNWAY_WINDOW_MS) uses.delete(hex);
			runwayUses = uses;
			data = next;
			errorMessage = null;
		} catch (e) {
			errorMessage = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
			updateMap();
		}
	}

	onMount(() => {
		let disposed = false;
		let pollTimer: ReturnType<typeof setInterval> | undefined;
		let tickTimer: ReturnType<typeof setInterval> | undefined;

		(async () => {
			ensurePmtiles();
			const style = await loadBaseStyle(asset('styles/pale.json'));
			if (disposed) return;
			map = new maplibregl.Map({
				container,
				style,
				center: airport.center,
				// 斜めから見下ろし、機体を気圧高度の位置に浮かべて描く
				zoom: airport.zoom - 0.3,
				pitch: 62,
				bearing: -25,
				maxPitch: 75,
				attributionControl: { compact: true }
			});
			overlay = new MapboxOverlay({ interleaved: false, layers: [] });
			map.addControl(overlay);
			map.on('move', layoutLabels);
			map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
			map.on('load', () => {
				if (!map) return;
				map.addSource('range', {
					type: 'geojson',
					data: {
						type: 'Feature',
						geometry: { type: 'LineString', coordinates: circle(airport.center, DASH_RADIUS_KM) },
						properties: {}
					}
				});
				map.addLayer({
					id: 'range',
					type: 'line',
					source: 'range',
					paint: { 'line-color': '#94a3b8', 'line-opacity': 0.35, 'line-dasharray': [2, 2] }
				});
				map.addSource('runways', {
					type: 'geojson',
					attribution:
						'滑走路: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> | 航空機: <a href="https://adsb.lol/" target="_blank" rel="noreferrer">ADSB.lol</a>（ODbL）/ <a href="https://adsb.fi/" target="_blank" rel="noreferrer">adsb.fi</a>',
					data: {
						type: 'FeatureCollection',
						features: airport.runways.map((rw) => ({
							type: 'Feature',
							geometry: { type: 'LineString', coordinates: rw.path },
							properties: { ref: rw.ref }
						}))
					}
				});
				map.addLayer({
					id: 'runways',
					type: 'line',
					source: 'runways',
					paint: {
						'line-color': '#cbd5e1',
						'line-width': ['interpolate', ['exponential', 2], ['zoom'], 8, 1.5, 14, 24]
					}
				});
				updateMap();
			});
			await poll();
			pollTimer = setInterval(() => {
				if (document.visibilityState === 'visible') poll();
			}, POLL_MS);
			// 受信のあいだも機体を少しずつ進める
			tickTimer = setInterval(updateMap, 1000);
		})().catch((e) => {
			errorMessage = e instanceof Error ? e.message : String(e);
		});

		return () => {
			disposed = true;
			clearInterval(pollTimer);
			clearInterval(tickTimer);
			map?.remove();
		};
	});

	const fmtTime = (ms: number) =>
		new Date(ms).toLocaleTimeString('ja-JP', {
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
	const fmtAlt = (ft: number | null) => (ft === null ? '-' : `${ft.toLocaleString()} ft`);
	const fmtRate = (v: number | null) =>
		v === null ? '-' : `${v > 0 ? '+' : ''}${v.toLocaleString()}`;
</script>

<section
	class="flex flex-col overflow-hidden rounded-lg border border-slate-700/60 bg-slate-900/60"
>
	<header class="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-3 pb-2">
		<h2 class="text-lg font-semibold">
			{airport.name}空港 <span class="text-sm font-normal text-slate-400">{airport.code}</span>
		</h2>
		<p class="text-xs text-slate-400">
			{#if data}
				{fmtTime(data.fetchedAt)} 取得（{data.source}）
			{:else if loading}
				読み込み中…
			{/if}
		</p>
	</header>

	<div class="relative h-[52vh] min-h-80">
		<!-- maplibre が地図の要素を position: relative にするので、absolute ではなく大きさで埋める -->
		<div class="h-full w-full" bind:this={container}></div>
		{#each labels3d as l (l.hex)}
			<div
				class="pointer-events-none absolute rounded border bg-slate-950/80 px-1.5 text-xs leading-[18px] font-semibold whitespace-nowrap text-slate-50 tabular-nums"
				style:left="{l.x}px"
				style:top="{l.y + LABEL_OFFSET_Y}px"
				style:transform="translateX(-50%)"
				style:border-color={l.color}
			>
				{l.text}
			</div>
		{/each}
		<p
			class="pointer-events-none absolute top-2 left-2 rounded bg-slate-950/70 px-2 py-1 text-xs text-slate-300"
		>
			高さは {ALT_EXAGGERATION} 倍に強調。右ドラッグで向きと傾きを変えられます
		</p>
	</div>

	{#if errorMessage}
		<p class="bg-red-950/60 px-4 py-2 text-sm text-red-200">取得できませんでした: {errorMessage}</p>
	{/if}

	<div class="grid grid-cols-2 gap-px bg-slate-700/40 sm:grid-cols-4">
		{#each ['arriving', 'departing', 'ground', 'other'] as const as phase (phase)}
			<div class="bg-slate-900 px-4 py-3">
				<div class="flex items-center gap-1.5 text-xs text-slate-400">
					<span class="inline-block h-2 w-2 rounded-full" style:background={PHASE_COLOR[phase]}
					></span>
					{PHASE_LABEL[phase]}
				</div>
				<div class="mt-1 text-2xl font-semibold tabular-nums">{counts[phase]}</div>
			</div>
		{/each}
	</div>

	<div class="space-y-4 px-4 py-3">
		<div>
			<h3 class="text-xs text-slate-400">滑走路の使い方（直近15分の低空の機体から推定）</h3>
			<p class="mt-1 text-xl font-semibold">{flow.name ?? 'まだ判定できない'}</p>
			<p class="mt-1 text-sm text-slate-300">
				着陸: {flow.arrivals.map((x) => `${x.designator}（${x.count}）`).join('、') || '-'}
				<span class="mx-2 text-slate-600">|</span>
				離陸: {flow.departures.map((x) => `${x.designator}（${x.count}）`).join('、') || '-'}
			</p>
		</div>

		<div class="grid gap-4 md:grid-cols-2">
			{#each [{ title: '着陸に向かう（近い順）', list: arriving }, { title: '離陸して上昇中（近い順）', list: departing }] as group (group.title)}
				<div>
					<h3 class="mb-1 text-xs text-slate-400">{group.title}</h3>
					{#if group.list.length === 0}
						<p class="text-sm text-slate-500">なし</p>
					{:else}
						<table class="w-full text-sm tabular-nums">
							<thead class="text-left text-xs text-slate-500">
								<tr>
									<th class="font-normal">便名</th>
									<th class="font-normal">機種</th>
									<th class="text-right font-normal">高度</th>
									<th class="text-right font-normal">昇降(ft/分)</th>
									<th class="text-right font-normal">距離</th>
								</tr>
							</thead>
							<tbody>
								{#each group.list.slice(0, 8) as r (r.hex)}
									<tr class="border-t border-slate-800">
										<td>{r.flight ?? r.reg ?? r.hex}</td>
										<td class="text-slate-400">{r.type ?? '-'}</td>
										<td class="text-right">{fmtAlt(r.alt)}</td>
										<td class="text-right">{fmtRate(r.vrate)}</td>
										<td class="text-right">{r.dist.toFixed(1)} km</td>
									</tr>
								{/each}
							</tbody>
						</table>
					{/if}
				</div>
			{/each}
		</div>
	</div>
</section>
