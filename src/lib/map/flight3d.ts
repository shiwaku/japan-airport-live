import { IconLayer, LineLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import type { Layer } from '@deck.gl/core';
import { planeCanvas } from './style.ts';

/** 高さを何倍に強調するか。50km の円に対して 3,000m は薄すぎて、斜めから見ても高さがわからない */
export const ALT_EXAGGERATION = 3;

const FT_TO_M = 0.3048;

/** 3D で描く 1 機分 */
export type Plane3D = {
	hex: string;
	position: [number, number];
	/** 気圧高度（ft）。地上なら 0 */
	altFt: number;
	track: number;
	color: string;
	label: string;
	/** 便名が重なったときに残す順（大きいほど優先） */
	priority: number;
};

export type Trail3D = { color: string; path: [number, number, number][] };

/** 気圧高度（ft）から、強調したあとの描画上の高さ（m） */
export const zOf = (altFt: number) => altFt * FT_TO_M * ALT_EXAGGERATION;

type RGBA = [number, number, number, number];

function rgba(hex: string, alpha = 255): RGBA {
	const n = parseInt(hex.slice(1), 16);
	return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

let icon: { url: string; width: number; height: number; mask: true } | undefined;

/** 地図の 2D 表示と同じ飛行機の形。色は getColor で付ける */
function planeIcon() {
	icon ??= { url: planeCanvas(64).toDataURL(), width: 64, height: 64, mask: true };
	return icon;
}

/**
 * 機体を高さ付きで描く deck.gl のレイヤー。
 * 機体は水平に寝かせた飛行機の形で、真下の地面へ線を下ろし、航跡も高さ付きで描く。
 */
export function flightLayers(planes: Plane3D[], trails: Trail3D[]): Layer[] {
	const at = (p: Plane3D): [number, number, number] => [...p.position, zOf(p.altFt)];
	const airborne = planes.filter((p) => p.altFt > 0);
	return [
		new PathLayer<Trail3D>({
			id: 'trails-3d',
			data: trails,
			getPath: (d) => d.path,
			getColor: (d) => rgba(d.color, 150),
			getWidth: 1.5,
			widthUnits: 'pixels',
			jointRounded: true,
			capRounded: true
		}),
		// 真下の地面へ下ろす線と影。高さと地上の位置の対応がわかるようにする
		new LineLayer<Plane3D>({
			id: 'drop-lines',
			data: airborne,
			getSourcePosition: at,
			getTargetPosition: (p) => [...p.position, 0],
			getColor: (p) => rgba(p.color, 90),
			getWidth: 1
		}),
		new ScatterplotLayer<Plane3D>({
			id: 'shadows',
			data: airborne,
			getPosition: (p) => [...p.position, 0],
			getFillColor: (p) => rgba(p.color, 110),
			getRadius: 2,
			radiusUnits: 'pixels'
		}),
		new IconLayer<Plane3D>({
			id: 'planes-3d',
			data: planes,
			getPosition: at,
			getIcon: () => planeIcon(),
			getColor: (p) => rgba(p.color),
			getSize: 26,
			sizeUnits: 'pixels',
			// deck.gl の角度は反時計回り。進行方向（真方位、時計回り）に合わせて符号を反転する
			getAngle: (p) => -p.track,
			billboard: false,
			alphaCutoff: 0.1
		})
	];
}

/** 画面に置く便名の札 */
export type Label3D = { hex: string; x: number; y: number; text: string; color: string };

/** 札の大きさの見積もり（px）。12px の等幅に近い数字と英字で、1 文字 7.5px とみる */
const labelBox = (text: string) => ({ w: text.length * 7.5 + 12, h: 20 });
/** 機体から札までの下向きのずれ（px） */
export const LABEL_OFFSET_Y = 12;

/**
 * 便名の札を、重ならないものだけ選んで画面の位置を決める。
 * deck.gl の文字は斜めから見ると遠近で大きさが変わるので、札は HTML で一定の大きさに描く。
 * 着陸・離陸の機体を先に、同じなら手前（画面の下）の機体を先に置く。
 */
export function placeLabels(
	planes: Plane3D[],
	project: (p: [number, number, number]) => number[],
	width: number,
	height: number
): Label3D[] {
	const candidates = planes
		.filter((p) => p.label)
		.map((p) => {
			const [x = NaN, y = NaN] = project([...p.position, zOf(p.altFt)]);
			return { p, x, y };
		})
		// 札がはみ出すものは出さない
		.filter(({ p, x, y }) => {
			const { w, h } = labelBox(p.label);
			return x - w / 2 >= 0 && x + w / 2 <= width && y >= 0 && y + LABEL_OFFSET_Y + h <= height;
		})
		.sort((a, b) => b.p.priority - a.p.priority || b.y - a.y);
	const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
	const out: Label3D[] = [];
	for (const { p, x, y } of candidates) {
		const { w, h } = labelBox(p.label);
		const r = { x0: x - w / 2, y0: y + LABEL_OFFSET_Y, x1: x + w / 2, y1: y + LABEL_OFFSET_Y + h };
		if (placed.some((q) => r.x0 < q.x1 && q.x0 < r.x1 && r.y0 < q.y1 && q.y0 < r.y1)) continue;
		placed.push(r);
		out.push({ hex: p.hex, x, y, text: p.label, color: p.color });
	}
	return out;
}
