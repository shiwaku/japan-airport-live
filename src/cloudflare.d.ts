// Cloudflare Workers のバインディング（wrangler.jsonc）。adapter-cloudflare が cloudflare:workers を用意する
declare module 'cloudflare:workers' {
	import type { AircraftResponse } from '#lib/server/adsb.ts';

	export const env: {
		/** ADS-B の取り置きをまとめる Durable Object（workers/aircraft-hub）。RPC で呼ぶ */
		AIRCRAFT_HUB?: {
			getByName(name: string): {
				claim(
					code: string,
					cacheSeconds: number
				): Promise<{ body: AircraftResponse | null; fetch: boolean }>;
				store(code: string, body: AircraftResponse): Promise<void>;
			};
		};
	};
}
