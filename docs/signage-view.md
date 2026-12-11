# サイネージの読み取り専用ビュー

## main-api

- `SignageView_<name>.js` に取得・整形関数を書き、トップレベルで `signageRegisterView_('<name>', builder)` を呼ぶ。
- `view` 名は `^[a-z][a-z0-9_]{1,40}$` に合わせる。登録名は重複させない。
- builder は引数を取らず、表示に必要な数値・文字列・配列・オブジェクトを返す。区分のフラグには `0`／`1` を使える。
- データ取得に失敗したら例外を投げる。認可は共通の `radio.default`。ビューごとに最大120秒キャッシュする。
- `school_board` が登録例。既存の給食データから `timezone` と `days` を取得する。

## signage-assets

- 各画面の HTML から `assets/signage-view/base.css`、`client.js`、必要に応じて `chart.js` を相対パスで読み込む。DOM の準備後に `load` を呼ぶ。
- `.sv-board` の下に `.sv-header` と `.sv-content` を置く。左右分割に `.sv-split`、表に `.sv-table`、KPI 行に `.sv-kpis` を使う。
- `validate` はライブ、キャッシュ、fixture 共通。型、必須項目、表示期間など、その画面で描画可能なデータにだけ `true` を返す。基準日時は第2引数の `now` で受け取れる。

```js
SignageView.load({
  view: VIEW_NAME, legacyUrl: LEGACY_LOOKER_URL,
  validate: data => Boolean(data && Number.isFinite(data.value)),
  render(data, meta) {
    value.textContent = String(data.value);
    status.textContent = meta.statusText;
    status.classList.toggle('sv-warning', meta.warning);
  }
});
```

- `view` ごとのキャッシュは既定7日、再取得は既定5分。`cacheKey`、`maxCacheAgeMs`、`refreshMs` で調整できる。
- `?target=canary` または `target: 'canary'` で canary を使う。認証・設定の失敗時は旧 Looker、その他の失敗時は有効なキャッシュを優先する。
- HTML と同じディレクトリに合成データの `fixture.json` を置く。内容は応答の `data` と同じ形にする。`?fixture=1&now=2026-12-12` で JST の日付を固定できる。時刻指定にはオフセット付き ISO 形式を使う。
- `SignageView.h(tag, attrs, ...children)` は文字列・数値をテキストノードにする。属性には画面の固定値を使う。
- `SignageChart.line(host, {labels, series, unit})` と `SignageChart.columns(host, {labels, series, unit, stacked})` は `series: [{name, values}]` を最大8系列受け取る。描画時の欠測は `null`、凡例の値は各系列の直近の有効値。
- `SignageChart.ranking(host, {items, unit})` は `items: [{label, value}]` を値の降順で表示する。SVG は `host` のサイズに合わせて拡縮する。
