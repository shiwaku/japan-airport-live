import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [
		tailwindcss(),
		sveltekit({
			// ADS-B の API はサーバーで中継してキャッシュする（利用回数の上限があり、ブラウザからは CORS で読めない）。
			// サーバーは Cloudflare Workers で動かす（設定は wrangler.jsonc）
			adapter: adapter()
		})
	],
	test: {
		include: ['src/**/*.test.ts']
	}
});
