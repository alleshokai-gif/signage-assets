# サイネージの読み取り専用ビュー

## main-api

- `SignageView_<name>.js` に取得・整形関数を書き、トップレベルで `signageRegisterView_('<name>', builder)` を呼ぶ。
- `view` 名は `^[a-z][a-z0-9_]{1,40}$` に合わせる。登録名は重複させない。
- builder は引数を取らず、表示に必要な有限の数値・文字列・配列・プレーンオブジェクト・`null`・boolean を返す。欠測は `null`、フラグは `true`／`false` で表せる。`school_board` の既存フラグは `0`／`1`。
- データ取得に失敗したら例外を投げる。認可は共通の `radio.default`。ビューごとに最大120秒キャッシュする。
- `school_board` が登録例。既存の給食データから `timezone` と `days` を取得する。

## signage-assets

- 各画面の HTML から `assets/signage-view/base.css`、`client.js`、必要に応じて `chart.js` を相対パスで読み込む。DOM の準備後に `load` を呼ぶ。
- `.sv-board` の下に `.sv-header` と `.sv-content` を置く。左右分割に `.sv-split`、表に `.sv-table`、KPI 行に `.sv-kpis` を使う。
- `validate` はライブ、キャッシュ、fixture 共通。型、必須項目、表示期間など、その画面で描画可能なデータにだけ `true` を返す。基準日時は第2引数の `now` で受け取れる。

```js
SignageView.load({
  view: VIEW_NAME,
  validate: data => Boolean(data && Number.isFinite(data.value)),
  render(data, meta) {
    value.textContent = String(data.value);
    status.textContent = meta.statusText;
    status.classList.toggle('sv-warning', meta.warning);
  }
});
```

- `view` ごとのキャッシュは既定7日、再取得は既定5分。`cacheKey`、`maxCacheAgeMs`、`refreshMs` で調整できる。保存済み応答の `generatedAt` と実時刻で期限を判定し、取得の成否にかかわらず読み込み時に期限切れの保存値を削除する。
- `?target=canary` または `target: 'canary'` で canary を使う。互換性のため、旧オプション `legacyUrl` を渡した呼び出しも受け付ける。表示先には使用しない。
- 端末キーの未設定・形式不正（`device_key`）や認証拒否（`auth`）では、登録画面へのリンクを表示する。これらと設定・保存領域の障害（`configuration`）ではキャッシュの表示を禁止する。
- 通信（`transport`）、タイムアウト（`timeout`）、データ元（`source`）、要求処理（`application`）、応答形式（`invalid_data`）の失敗時は、有効なキャッシュとその取得日時を表示する。有効なキャッシュがない場合は共通のエラー画面で理由コードと次回の再試行時刻（日本時間）を表示する。表示する理由コードはクライアントで定義した固定値のみ。
- HTML と同じディレクトリに合成データの `fixture.json` を置く。内容は応答の `data` と同じ形にする。fixture モードでは `?fixture=1&now=2026-12-12` で JST の日付を固定できる。時刻指定にはオフセット付き ISO 形式を使う。
- fixture モードは手動で再読み込みする。取得に失敗した場合は `fixture`、検証に失敗した場合は `invalid_data` を表示する。
- `SignageView.h(tag, attrs, ...children)` は文字列・数値をテキストノードにする。属性には画面の固定値を使う。
- `SignageChart.line(host, {labels, series, unit})` と `SignageChart.columns(host, {labels, series, unit, stacked})` は `series: [{name, values}]` を最大8系列受け取る。描画時の欠測は `null`、凡例の値は各系列の直近の有効値。
- `line` の `endLabels: true` は、各系列の最後の有効点から系列名へ引き出し線を引き、通常の凡例の代わりに表示する。全点が欠測の系列には末端ラベルを描かない。
- `columns` の `allLabels: true` は、横軸のラベルをすべて表示し、1行の幅に収まらないラベルを2行に折り返す。
- `SignageChart.ranking(host, {items, unit})` は `items: [{label, value}]` を値の降順で表示する。SVG は `host` のサイズに合わせて拡縮する。
