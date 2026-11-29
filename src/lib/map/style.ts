import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import { darkenStyle } from './darken.ts';

const GSI_ATTRIBUTION =
	'<a href="https://maps.gsi.go.jp/vector/" target="_blank" rel="noreferrer">国土地理院最適化ベクトルタイル</a>';

let protocolAdded = false;

/** 地理院の最適化ベクトルタイルは PMTiles で配信されているので、pmtiles プロトコルを登録する */
export function ensurePmtiles(): void {
	if (protocolAdded) return;
	maplibregl.addProtocol('pmtiles', new Protocol().tile);
	protocolAdded = true;
}

/**
 * 背景地図：地理院の最適化ベクトルタイル（淡色地図風スタイル）を、明度反転でダークモードにする。
 * スタイルは static/styles/pale.json（shiwaku/dem2tiles の viewer と同じもの）。
 */
export async function loadBaseStyle(styleUrl: string): Promise<StyleSpecification> {
	const res = await fetch(styleUrl);
	if (!res.ok) throw new Error(`${styleUrl}: ${res.status}`);
	const style = darkenStyle((await res.json()) as StyleSpecification);
	for (const layer of style.layers) {
		// 国の所属界は反転するといちばん目立つ白線になるので薄くする
		if (layer.id === '行政区画界線国の所属界' && layer.type === 'line') {
			layer.paint = { ...layer.paint, 'line-color': '#94a3b8', 'line-opacity': 0.25 };
		}
	}
	const base = style.sources.v;
	if (base && base.type === 'vector') base.attribution = GSI_ATTRIBUTION;
	return style;
}

/** 上から見た飛行機の形を SDF 用の画像にする（色は地図のレイヤーで付ける） */
export function planeImage(size = 48): ImageData {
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
	return ctx.getImageData(0, 0, size, size);
}
