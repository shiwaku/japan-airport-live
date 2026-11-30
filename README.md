# japan-airport-live

羽田空港と新千歳空港のまわりを飛ぶ飛行機を、ADS-B の受信データから地図とダッシュボードで表示します。

- 地図：空港から半径約74km の機体を、斜めから見下ろす地図に気圧高度の位置で浮かべ、着陸に向かう・離陸して上昇中・地上・そのほかに色分けして表示（30秒ごとに取得し、そのあいだは対地速度と向きから少しずつ進める）。高さは3倍に強調し、真下へ線を下ろす。直近10分の航跡も高さ付きで描く
- ダッシュボード：半径50km の機体数、着陸・離陸の一覧、滑走路の使い方の推定（羽田なら北風運用・南風運用など）

> **ステータス：開発中**。デモ：https://japan-airport-live.shi-works-worker.workers.dev （Cloudflare Workers）。遅延・欠航などの時刻表に基づく運航状況はまだ扱いません。

## 動かし方

必要なもの：Node.js 24（`.node-version`）、pnpm

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm test         # 判定ロジックの単体テスト
pnpm check        # 型チェック
```

`pnpm dev` も Cloudflare Workers の実行環境（workerd）で動きます。設定は環境変数（`.env.example`）か、`wrangler.jsonc` の `vars` で変えられます。

| 変数                 | 既定       | 内容                                      |
| -------------------- | ---------- | ----------------------------------------- |
| `ADSB_PRIMARY`       | `adsb.lol` | 先に使う取得元（`adsb.lol` か `adsb.fi`） |
| `ADSB_CACHE_SECONDS` | `30`       | サーバーで同じ空港の結果を使い回す秒数    |

## 公開（Cloudflare Workers）

Worker を 2 つ使います。

- `japan-airport-live`：画面（静的ファイル）と `/api/aircraft/[code]`。設定は `wrangler.jsonc`
- `japan-airport-live-hub`：ADS-B の取り置きを 1 か所にまとめる Durable Object。設定は `workers/aircraft-hub/wrangler.jsonc`。公開の URL は持たない

```sh
pnpm dlx wrangler login   # 初回だけ。ブラウザで Cloudflare にログインする
pnpm deploy:hub           # Durable Object（hub を変えたときだけ）
pnpm build
pnpm deploy               # https://japan-airport-live.<アカウントのサブドメイン>.workers.dev
```

- 無料プランの範囲で動きます。無料プランでは課金されず、1 日の上限（Workers・Durable Objects とも 10 万リクエストなど）を超えるとその日はエラーになります。Durable Objects の呼び出しが失敗したときは、画面の Worker が直接取ります
- 画面の Worker は呼ばれるたびに別のインスタンスが応えることがあり、そこでの取り置きはほとんど効きません（`*.workers.dev` では Cache API も効きません）。そこで取り置きは Durable Object に持ち、何人が見ていても取得元への問い合わせは空港ごとに 30 秒に 1 回にしています
- 取得そのものは画面の Worker でします。Durable Object から外への通信は IP アドレスが決まっていて、Cloudflare のほかの利用者と共有のため、adsb.lol の 1 日 500 回（IP ごと）を使い切っていることがあるからです。Durable Object は「今の値」と「誰が取りに行くか」だけを持ちます
- adsb.fi は Cloudflare からの通信を 403 で断るので、Workers では adsb.lol だけが使えます。取れなかったときは前の値を返します（画面の取得時刻で古さがわかります）

## しくみ

```
ブラウザ ──30秒ごと──▶ /api/aircraft/{HND|CTS}（SvelteKit のサーバー、Cloudflare Workers）──▶ adsb.lol（足りなければ adsb.fi）
```

- ADS-B の API はサーバーで中継してキャッシュします。取得元の API には CORS のヘッダーがなく、ブラウザから直接は読めないためでもあります
- **adsb.lol は1日500回まで**（応答ヘッダー `x-ratelimit-*` で確認、2026-11-29 時点）。2空港を30秒ごとに取ると約2時間で使い切るので、残りが20回を切ったら上限が戻るまで adsb.fi（1秒1回まで、日の上限なし）に切り替えます
- 受信局の数は adsb.lol の方が多く、羽田では両者同じ機体数でしたが、新千歳では adsb.lol 10機・adsb.fi 4機でした（2026-11-29 に同時に取得して比較）
- 着陸・離陸の区分は高度・昇降率・空港への向きからの推定です。近くの別の空港（成田・調布、千歳基地など）に降りる機体が混ざることがあります
- 滑走路の使い方は、空港から12km 以内・高度3,000ft 以下を飛ぶ機体の向きと、延長した滑走路中心線からの横ずれ（1.5km 以内）から、使っている滑走路と向きを推定し、直近15分分を数えます。公式の運用情報ではありません

## 構成

| パス                         | 内容                                                            |
| ---------------------------- | --------------------------------------------------------------- |
| `src/lib/server/adsb.ts`     | ADS-B の取得・キャッシュ・取得元の切り替え                      |
| `src/lib/aircraft.ts`        | 受信値の正規化、着陸・離陸の区分、滑走路の使い方の推定          |
| `src/lib/airports.ts`        | 空港の定義（基準点、滑走路、運用の名前）                        |
| `src/lib/AirportView.svelte` | 1空港分の地図とダッシュボード                                   |
| `src/lib/map/flight3d.ts`    | 機体・航跡を高さ付きで描くレイヤー（deck.gl）と、便名の札の配置 |
| `wrangler.jsonc`             | Cloudflare Workers の設定                                       |
| `workers/aircraft-hub/`      | 取り置きをまとめる Durable Object の Worker                     |
| `src/lib/data/runways.json`  | 滑走路の中心線（`pnpm runways` で OpenStreetMap から作り直す）  |
| `scripts/fetch-runways.ts`   | 上の JSON を作るスクリプト                                      |

空港を足すときは、`scripts/fetch-runways.ts` と `src/lib/airports.ts` に追加して `pnpm runways` を実行します。

## データ

- 航空機：[ADSB.lol](https://adsb.lol/)（[ODbL](https://opendatacommons.org/licenses/odbl/)）、[adsb.fi](https://adsb.fi/)（非商用の利用に限る）
- 滑走路：© [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors（ODbL）の aeroway=runway
- 背景地図：国土地理院の[地理院タイル](https://maps.gsi.go.jp/development/ichiran.html#seamlessphoto)（シームレス空中写真）に、[最適化ベクトルタイル](https://maps.gsi.go.jp/vector/)の注記（地名など）を重ねる。注記の色は淡色地図風スタイルを明度反転したもの（方法は [shiwaku/dem2tiles](https://github.com/shiwaku/dem2tiles/tree/main/viewer) の viewer に倣う）

ADS-B を発信していない機体や、受信局から見えない低い高度の機体は表示されません。高度は気圧高度です。

## ライセンス

コードは [MIT License](LICENSE) です。データにはそれぞれの提供元の利用条件が適用されます。
