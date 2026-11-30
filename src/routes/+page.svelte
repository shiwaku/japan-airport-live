<script lang="ts">
	import AirportView from '#lib/AirportView.svelte';
	import { AIRPORT_CODES, AIRPORTS } from '#lib/airports.ts';
</script>

<main class="mx-auto max-w-[1800px] space-y-4 p-4">
	<header>
		<h1 class="text-xl font-semibold">空港のいまの空</h1>
		<p class="mt-1 text-sm text-slate-400">
			空港のまわり（半径50km）を飛ぶ飛行機を、ADS-B の受信データから30秒ごとに表示します。
			着陸・離陸の区分と滑走路の使い方は、高度・昇降率・向きからの推定で、公式の運用情報ではありません。
		</p>
	</header>

	<div class="grid gap-4 xl:grid-cols-2">
		{#each AIRPORT_CODES as code (code)}
			<AirportView airport={AIRPORTS[code]} />
		{/each}
	</div>

	<footer class="text-xs leading-relaxed text-slate-500">
		<p>
			航空機: <a class="underline" href="https://adsb.lol/" target="_blank" rel="noreferrer">
				ADSB.lol
			</a>
			（ODbL）/
			<a class="underline" href="https://adsb.fi/" target="_blank" rel="noreferrer">adsb.fi</a>
			・ 滑走路: © OpenStreetMap contributors ・ 背景: 地理院タイル（シームレス空中写真）、国土地理院最適化ベクトルタイル（地名など）
		</p>
		<p>
			ADS-B
			を発信していない機体や、受信局から見えない低い高度の機体は表示されません。高度は気圧高度です。
		</p>
	</footer>
</main>
