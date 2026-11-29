# japan-airport-live

羽田空港と新千歳空港のまわりを飛ぶ飛行機を、ADS-B の受信データから地図とダッシュボードで表示します。

- 地図：空港から半径約74km の機体を、着陸に向かう・離陸して上昇中・地上・そのほかに色分けして表示（30秒ごとに取得し、そのあいだは対地速度と向きから少しずつ進める）。直近10分の航跡も描く
- ダッシュボード：半径50km の機体数、着陸・離陸の一覧、滑走路の使い方の推定（羽田なら北風運用・南風運用など）

> **ステータス：開発中（ローカルのみ）**。遅延・欠航などの時刻表に基づく運航状況はまだ扱いません。

## 動かし方

必要なもの：Node.js 24（`.node-version`）、pnpm

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm test         # 判定ロジックの単体テスト
pnpm check        # 型チェック
```

設定は環境変数で変えられます（`.env.example`）。

| 変数                 | 既定       | 内容                                      |
| -------------------- | ---------- | ----------------------------------------- |
| `ADSB_PRIMARY`       | `adsb.lol` | 先に使う取得元（`adsb.lol` か `adsb.fi`） |
| `ADSB_CACHE_SECONDS` | `30`       | サーバーで同じ空港の結果を使い回す秒数    |

## しくみ

```
ブラウザ ──30秒ごと──▶ /api/aircraft/{HND|CTS}（SvelteKit のサーバー）──▶ adsb.lol（足りなければ adsb.fi）
```

- ADS-B の API はサーバーで中継してキャッシュします。何人が開いても、取得元への問い合わせは空港ごとにキャッシュの秒数に1回です
- **adsb.lol は1日500回まで**（応答ヘッダー `x-ratelimit-*` で確認、2026-11-29 時点）。2空港を30秒ごとに取ると約2時間で使い切るので、残りが20回を切ったら上限が戻るまで adsb.fi（1秒1回まで、日の上限なし）に切り替えます
- 受信局の数は adsb.lol の方が多く、羽田では両者同じ機体数でしたが、新千歳では adsb.lol 10機・adsb.fi 4機でした（2026-11-29 に同時に取得して比較）
- 着陸・離陸の区分は高度・昇降率・空港への向きからの推定です。近くの別の空港（成田・調布、千歳基地など）に降りる機体が混ざることがあります
- 滑走路の使い方は、空港から12km 以内・高度3,000ft 以下を飛ぶ機体の向きと、延長した滑走路中心線からの横ずれ（1.5km 以内）から、使っている滑走路と向きを推定し、直近15分分を数えます。公式の運用情報ではありません

## 構成

| パス                         | 内容                                                           |
| ---------------------------- | -------------------------------------------------------------- |
| `src/lib/server/adsb.ts`     | ADS-B の取得・キャッシュ・取得元の切り替え                     |
| `src/lib/aircraft.ts`        | 受信値の正規化、着陸・離陸の区分、滑走路の使い方の推定         |
| `src/lib/airports.ts`        | 空港の定義（基準点、滑走路、運用の名前）                       |
| `src/lib/AirportView.svelte` | 1空港分の地図とダッシュボード                                  |
| `src/lib/data/runways.json`  | 滑走路の中心線（`pnpm runways` で OpenStreetMap から作り直す） |
| `scripts/fetch-runways.ts`   | 上の JSON を作るスクリプト                                     |

空港を足すときは、`scripts/fetch-runways.ts` と `src/lib/airports.ts` に追加して `pnpm runways` を実行します。

## データ

- 航空機：[ADSB.lol](https://adsb.lol/)（[ODbL](https://opendatacommons.org/licenses/odbl/)）、[adsb.fi](https://adsb.fi/)（非商用の利用に限る）
- 滑走路：© [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors（ODbL）の aeroway=runway
- 背景地図：国土地理院の[最適化ベクトルタイル](https://maps.gsi.go.jp/vector/)（淡色地図風スタイルを明度反転してダークモードに。スタイルとダーク化の方法は [shiwaku/dem2tiles](https://github.com/shiwaku/dem2tiles/tree/main/viewer) の viewer に倣う）

ADS-B を発信していない機体や、受信局から見えない低い高度の機体は表示されません。高度は気圧高度です。

## ライセンス

コードは [MIT License](LICENSE) です。データにはそれぞれの提供元の利用条件が適用されます。
