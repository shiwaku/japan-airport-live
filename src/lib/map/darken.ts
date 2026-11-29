import type { StyleSpecification } from 'maplibre-gl';

/*
 * 淡色地図のスタイルを、色の明度を反転してダークモードにする。
 * 実装は shiwaku/dem2tiles の viewer（src/basemap.ts）に倣う。
 */

type RGBA = [number, number, number, number];

export function parseColor(str: string): RGBA | null {
	const s = str.trim();
	const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(
		s
	);
	if (rgba) {
		return [+rgba[1]!, +rgba[2]!, +rgba[3]!, rgba[4] !== undefined ? +rgba[4] : 1];
	}
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
	if (hex) {
		let h = hex[1]!;
		if (h.length === 3 || h.length === 4) {
			h = h
				.split('')
				.map((c) => c + c)
				.join('');
		}
		const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
		return [
			parseInt(h.slice(0, 2), 16),
			parseInt(h.slice(2, 4), 16),
			parseInt(h.slice(4, 6), 16),
			a
		];
	}
	return null;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
	r /= 255;
	g /= 255;
	b /= 255;
	const max = Math.max(r, g, b);
	const min = Math.min(r, g, b);
	const l = (max + min) / 2;
	let h = 0;
	let s = 0;
	if (max !== min) {
		const d = max - min;
		s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
		if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
		h /= 6;
	}
	return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
	if (s === 0) {
		const v = Math.round(l * 255);
		return [v, v, v];
	}
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
	const p = 2 * l - q;
	const hue = (t: number): number => {
		if (t < 0) t += 1;
		if (t > 1) t -= 1;
		if (t < 1 / 6) return p + (q - p) * 6 * t;
		if (t < 1 / 2) return q;
		if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
		return p;
	};
	return [
		Math.round(hue(h + 1 / 3) * 255),
		Math.round(hue(h) * 255),
		Math.round(hue(h - 1 / 3) * 255)
	];
}

/** 明度を反転して暗色にする。色相は保ち、彩度は少し抑える。 */
export function darkenColor(str: string): string {
	const c = parseColor(str);
	if (!c) return str;
	const [r, g, b, a] = c;
	const [h, s, l] = rgbToHsl(r, g, b);
	const [nr, ng, nb] = hslToRgb(h, s * 0.85, Math.min(0.9, Math.max(0.05, 1 - l)));
	return `rgba(${nr},${ng},${nb},${a})`;
}

/** paint の値（文字列または式の配列）のうち、色の文字列だけを再帰的に変換する。 */
function transformValue(v: unknown, fn: (s: string) => string): unknown {
	if (typeof v === 'string') return parseColor(v) ? fn(v) : v;
	if (Array.isArray(v)) return v.map((x) => transformValue(x, fn));
	return v;
}

/** スタイル中の色の paint プロパティをすべてダーク化した複製を返す。 */
export function darkenStyle(src: StyleSpecification): StyleSpecification {
	const style = structuredClone(src);
	for (const layer of style.layers) {
		const paint = (layer as { paint?: Record<string, unknown> }).paint;
		if (!paint) continue;
		for (const key of Object.keys(paint)) {
			if (key.includes('color')) paint[key] = transformValue(paint[key], darkenColor);
		}
	}
	return style;
}
