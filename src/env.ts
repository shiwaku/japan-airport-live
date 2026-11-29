import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	ADSB_PRIMARY: {
		description: 'ADS-B の取得元。adsb.lol（既定）か adsb.fi',
		schema: (value) => (value === 'adsb.fi' ? 'adsb.fi' : 'adsb.lol')
	},
	ADSB_CACHE_SECONDS: {
		description:
			'サーバーで同じ空港の結果を使い回す秒数（既定30、最小5）。adsb.lol は1日500回までなので短くしすぎない',
		schema: (value) => {
			const n = Number(value ?? 30);
			if (!Number.isFinite(n)) throw new Error('ADSB_CACHE_SECONDS は数で指定する');
			return Math.max(5, n);
		}
	}
});
