import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import { darkenStyle } from './darken.ts';

const GSI_VECTOR_ATTRIBUTION =
	'<a href="https://maps.gsi.go.jp/vector/" target="_blank" rel="noreferrer">国土地理院最適化ベクトルタイル</a>';
const GSI_PHOTO_ATTRIBUTION =
	'<a href="https://maps.gsi.go.jp/development/ichiran.html#seamlessphoto" target="_blank" rel="noreferrer">地理院タイル（シームレス空中写真）</a>';

let protocolAdded = false;

/** 地理院の最適化ベクトルタイルは PMTiles で配信されているので、pmtiles プロトコルを登録する */
export function ensurePmtiles(): void {
	if (protocolAdded) return;
	maplibregl.addProtocol('pmtiles', new Protocol().tile);
	protocolAdded = true;
}

/**
 * 背景地図：地理院タイルのシームレス空中写真に、最適化ベクトルタイルの注記（地名など）だけを重ねる。
 * 注記の色は淡色地図風スタイル（static/styles/pale.json）を明度反転したもので、明るい文字に濃い縁取りになる。
 * 写真は機体や便名の札が目立つよう少し暗くする。
 */
export async function loadBaseStyle(styleUrl: string): Promise<StyleSpecification> {
	const res = await fetch(styleUrl);
	if (!res.ok) throw new Error(`${styleUrl}: ${res.status}`);
	const vector = darkenStyle((await res.json()) as StyleSpecification);
	const base = vector.sources.v;
	if (base && base.type === 'vector') base.attribution = GSI_VECTOR_ATTRIBUTION;
	// 注記のうち、道路番号の盾は写真の上ではうるさいので外す
	const labels = vector.layers.filter(
		(l) => l.type === 'symbol' && l['source-layer'] === 'Anno' && !l.id.includes('道路番号')
	);
	return {
		...vector,
		sources: {
			...vector.sources,
			photo: {
				type: 'raster',
				tiles: ['https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'],
				tileSize: 256,
				minzoom: 2,
				maxzoom: 18,
				attribution: GSI_PHOTO_ATTRIBUTION
			}
		},
		layers: [
			{ id: 'bg', type: 'background', paint: { 'background-color': '#0b1020' } },
			{
				id: 'photo',
				type: 'raster',
				source: 'photo',
				paint: { 'raster-brightness-max': 0.75, 'raster-saturation': -0.25 }
			},
			...labels
		]
	};
}

/** 上から見た飛行機の形（白）を描いたキャンバス。機首は上（北） */
export function planeCanvas(size = 48): HTMLCanvasElement {
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	const ctx = canvas.getContext('2d')!;
	const s = size / 32;
	ctx.scale(s, s);
	ctx.fillStyle = '#fff';
	ctx.beginPath();
	// 機首を上（北）に向ける。icon-rotate で進行方向に回す
	ctx.moveTo(16, 2);
	ctx.lineTo(18, 11);
	ctx.lineTo(29, 17);
	ctx.lineTo(29, 20);
	ctx.lineTo(18, 17.5);
	ctx.lineTo(17.5, 25);
	ctx.lineTo(21.5, 28);
	ctx.lineTo(21.5, 30);
	ctx.lineTo(16, 28.8);
	ctx.lineTo(10.5, 30);
	ctx.lineTo(10.5, 28);
	ctx.lineTo(14.5, 25);
	ctx.lineTo(14, 17.5);
	ctx.lineTo(3, 20);
	ctx.lineTo(3, 17);
	ctx.lineTo(14, 11);
	ctx.closePath();
	ctx.fill();
	return canvas;
}
