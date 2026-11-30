/**
 * ADS-B の取り置きを 1 か所にまとめる Durable Object（Worker「japan-airport-live-hub」）。
 *
 * 画面の Worker は呼ばれるたびに別のインスタンスが応えることがあり、そこでの取り置きはほとんど効かない。
 * `*.workers.dev` では Cache API も効かない。そこで取り置きはこのオブジェクト 1 つに持ち、
 * 何人が見ていても取得元への問い合わせは空港ごとに取り置きの秒数に 1 回にする。
 *
 * 取得そのものはここではしない。このオブジェクトから外への通信は決まった IP アドレスから出て、
 * そのアドレスは Cloudflare のほかの利用者と共有のため、adsb.lol の 1 日 500 回（IP ごと）を
 * 使い切っていることがある（adsb.fi は Cloudflare からの通信を 403 で断る）。
 * 取得は画面の Worker（呼ぶたびに IP アドレスが変わる）に任せ、ここは「今の値」と「誰が取りに行くか」だけを持つ。
 *
 * - claim: 取り置きが新しければそれを返す。古ければ、1 つの呼び出しにだけ取りに行く役を渡し、
 *   ほかには古い値を返す（取りに行く役は 15 秒で切れる）
 * - store: 取ってきた値を取り置く
 * - 取り置きはオブジェクトの SQLite（同期 KV）に書く。要求が途切れてオブジェクトが止まっても消えない
 *
 * SvelteKit の adapter-cloudflare は Worker の入口を自分で作るので、Durable Object のクラスを
 * 書き出せない。そのため別の Worker にして、画面の Worker から script_name で参照する。
 */
import { DurableObject } from 'cloudflare:workers';
import type { AircraftResponse } from '../../src/lib/server/adsb.ts';

type Cached = { at: number; body: AircraftResponse };

/** 取りに行く役を渡してから、ほかの呼び出しに渡し直すまでの時間（ms） */
const LEASE_MS = 15_000;

export type Claim = {
	/** 返せる値（古いことがある）。まだ一度も取れていなければ null */
	body: AircraftResponse | null;
	/** 呼び出した側が取得元へ取りに行き、store で返すべきか */
	fetch: boolean;
};

export class AircraftHub extends DurableObject {
	private leases = new Map<string, number>();

	claim(code: string, cacheSeconds: number): Claim {
		const hit = this.ctx.storage.kv.get<Cached>(`aircraft:${code}`);
		const now = Date.now();
		if (hit && now - hit.at < cacheSeconds * 1000) return { body: hit.body, fetch: false };
		const lease = this.leases.get(code);
		if (lease !== undefined && now < lease && hit) return { body: hit.body, fetch: false };
		this.leases.set(code, now + LEASE_MS);
		return { body: hit?.body ?? null, fetch: true };
	}

	store(code: string, body: AircraftResponse): void {
		this.ctx.storage.kv.put(`aircraft:${code}`, { at: Date.now(), body } satisfies Cached);
		this.leases.delete(code);
	}
}

// このワーカーは Durable Object を置くためだけのもので、外からの HTTP には答えない
export default {
	fetch: () => new Response('Not found', { status: 404 })
} satisfies ExportedHandler;
