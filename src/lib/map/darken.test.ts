import { describe, expect, it } from 'vitest';
import type { StyleSpecification } from 'maplibre-gl';
import { darkenColor, darkenStyle, parseColor } from './darken.ts';

describe('parseColor', () => {
	it('parses rgb, rgba and hex', () => {
		expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3, 1]);
		expect(parseColor('rgba(1,2,3,0.5)')).toEqual([1, 2, 3, 0.5]);
		expect(parseColor('#fff')).toEqual([255, 255, 255, 1]);
		expect(parseColor('#00000080')).toEqual([0, 0, 0, 128 / 255]);
		expect(parseColor('step')).toBeNull();
	});
});

describe('darkenColor', () => {
	it('turns white dark and black light, keeping alpha', () => {
		expect(darkenColor('rgba(255,255,255,1)')).toBe('rgba(13,13,13,1)');
		expect(darkenColor('#000000')).toBe('rgba(230,230,230,1)');
		expect(darkenColor('rgba(255,255,255,0.4)')).toMatch(/,0\.4\)$/);
	});
});

describe('darkenStyle', () => {
	it('recolors color properties inside expressions and leaves others', () => {
		const src = {
			version: 8,
			sources: {},
			layers: [
				{
					id: 'bg',
					type: 'background',
					paint: { 'background-color': ['step', ['zoom'], '#ffffff', 4, '#000000'] }
				},
				{ id: 'line', type: 'line', source: 'v', paint: { 'line-width': 2 } }
			]
		} as unknown as StyleSpecification;
		const dark = darkenStyle(src);
		const bg = dark.layers[0] as { paint: { 'background-color': unknown[] } };
		expect(bg.paint['background-color']).toEqual([
			'step',
			['zoom'],
			'rgba(13,13,13,1)',
			4,
			'rgba(230,230,230,1)'
		]);
		expect((dark.layers[1] as { paint: object }).paint).toEqual({ 'line-width': 2 });
		// 元のスタイルは変更しない
		expect(
			(src.layers[0] as { paint: { 'background-color': unknown[] } }).paint['background-color'][2]
		).toBe('#ffffff');
	});
});
