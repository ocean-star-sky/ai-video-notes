# AI動画ノート

AI 関連の公式動画・長尺対談を、YouTube の字幕をもとに日本語で要約して一覧できる静的サイトです。
公開先: https://ocean-star-sky.github.io/ai-video-notes/

## できること

- キーワード検索（AND / `-除外` / `"完全一致"`）と、テーマ・発信元・種類・長さ・おすすめ度・状態での絞り込み（条件は URL に保存）
- 動画ごとの「ひとこと要約 → 要約 → 要点 → 見どころ（時刻から再生）」
- ★保存・既読・メモ（ブラウザ内に保存）、Markdown 書き出し、JSON バックアップ／復元
- キーボード操作（`/` `j` `k` `Enter` `s` `r` `?`）、ライト／ダーク、スマホ対応、要約の読み上げ
- 更新フィード `feed.xml`（Atom）

外部ライブラリ・ビルドツールは使っていません（HTML / CSS / JavaScript と Python 標準ライブラリのみ）。

## 構成

| パス | 役割 |
|---|---|
| `index.html`, `assets/app.css`, `assets/app.js` | 画面本体。`data/videos.json` を読み込んで描画 |
| `data/videos.json`, `data/details.json`, `feed.xml` | 生成物（`tools/build_site.py` が出力）。一覧は軽い `videos.json` だけで表示し、要約本文・要点・見どころは `details.json` を後から読み込む |
| `content/meta.json` | YouTube の実メタデータ（原題・公開日・長さ・再生数・チャプター） |
| `content/summaries/<動画ID>.json` | 字幕ベースの日本語要約（1動画1ファイル） |
| `content/digests.json` | テーマ別ダイジェスト（任意） |
| `content/collected.json` | 新着動画の収集日（`tools/discover_videos.py` が記録。「収集が新しい順」とフッターの収集日に使う） |
| `tools/channels.json` | 追跡するチャンネルと選定ルール（旧ボットから引き継ぎ） |
| `tools/` | 取得・要約準備・検査・ビルドのスクリプトと要約手順書 |
| `2026-…html`, `FEATURED_…html` | 旧ノートの URL を保つための転送ページ（`index.html#v=<動画ID>` へ移動）。`tools/make_redirects.py` が生成。ファイル名の日付（収集日）とページ内の YouTube URL はビルドが参照するので消さない |
| `notes_index.json`, `*.md`, `daily_briefing.*` | 旧ボットの成果物（収集日の引き継ぎ用などで残置。画面からは参照しない） |

## 新着動画を取り込む（定期更新）

追跡チャンネル（`tools/channels.json`）の新着を探し、字幕を取得して要約し、サイト用データを組み立てます。
作業ファイルとキャッシュは大きいので外付けドライブに置きます（`[ -d /Volumes/AIWork ]` を先に確認）。

```bash
git pull
C=/Volumes/AIWork/outputs/ai-video-notes/cache            # 字幕・メタデータのキャッシュ（全更新で共通）
W=/Volumes/AIWork/outputs/ai-video-notes/update-$(date +%F) # 今回の作業用

# 1. 新着を探す（content/meta.json の最新公開日より後。収集日を content/collected.json に記録）
python3 tools/discover_videos.py --out $W/ids.txt          # 試すだけなら --dry-run

# 2. メタデータと字幕を取得
python3 tools/fetch_youtube.py --cache $C --ids $W/ids.txt

# 3. 要約の入力とバッチを作り、字幕が 20 万字を超えるものはパートに分ける
python3 tools/make_batches.py --cache $C --work $W/work
python3 tools/split_long_inputs.py --work $W/work

# 4. 要約（LLM）: $W/work/batches/batch_*.txt ごとに tools/SUMMARY_BRIEF.md の手順で
#    content/summaries/<id>.json を書く。$W/work/parts/ にある動画は、パートごとに
#    $W/work/notes/<id>_part<N>.md へメモを取ってから、メモをもとに要約を書く。

# 5. 検査（NG 0 件になるまで直す）→ 組み立て
python3 tools/validate_summaries.py
python3 tools/build_site.py --cache $C

# 6. （新着でテーマの状況が変わったとき）テーマ別「要点」を更新 → 下の手順 5 を参照

# 7. ローカル確認（一覧・検索・新着の詳細・スマホ幅）→ 公開
python3 -m http.server 8765
git add content data feed.xml && git commit -m "Add videos collected on $(date +%F)" && git push
```

- 一覧の日付は YouTube の「N日前」表示からの概算なので、`discover_videos.py` は数日さかのぼって候補を拾い、既に収録済みの動画は除きます。長く間が空いた場合（「Nか月前」表示）は、取得後の正確な公開日が `--since` より前の動画が混じることがあります。
- 選定ルール: `specialist: true` のチャンネルは通常動画すべて、それ以外はタイトルがキーワードに一致したものだけ。ショート・配信予定は除外。
- 公開後、https://ocean-star-sky.github.io/ai-video-notes/ のフッター「動画の収集は … まで」と先頭のカードが進んだことを確認します。

## 動画を追加・更新する手順（個別に ID を指定する場合）

```bash
# 1. メタデータと字幕を取得（yt-dlp が必要。字幕はサイトに載せず、キャッシュにだけ置く）
python3 tools/fetch_youtube.py --cache /path/to/cache --ids ids.txt

# 2. 要約担当（LLM）に渡す入力ファイルとバッチ一覧を作る
python3 tools/make_batches.py --cache /path/to/cache --work /path/to/work

# 3. tools/SUMMARY_BRIEF.md の手順で content/summaries/<id>.json を作る

# 4. 検査してからサイト用データを組み立てる
python3 tools/validate_summaries.py
python3 tools/build_site.py --cache /path/to/cache

# 5. （任意）テーマ別「要点」を更新する
python3 tools/digests.py prepare --work /path/to/work   # テーマごとの材料を書き出す
#    → 材料を読んで <work>/digest_out/<テーマID>.json（[{ "text": "...", "ids": ["動画ID"] }]）を作る
python3 tools/digests.py merge --work /path/to/work     # 出典 ID を検査して content/digests.json に統合
python3 tools/build_site.py --cache /path/to/cache

# 6. ローカル確認
python3 -m http.server 8765
```

旧ノートの転送ページを作り直す場合（題名が変わったときなど）: `python3 tools/make_redirects.py --write`

10万字を大きく超える字幕（数時間の対談）は、分割して部分ごとにノートを取り、それを基に要約を書きます。

## 要約データの考え方

- 根拠は字幕と概要欄のみ。字幕が無い動画は `basis: "description"` とし、画面上でもその旨を表示します。
- `rating`（必見 / 標準 / 短尺・軽め）は AI による視聴優先度の目安です。
- 字幕の全文は著作物のため、リポジトリにもサイトにも含めません。

## 定期実行

2026-12-09 から、Claude の定期タスク（週1回）が上記「新着動画を取り込む」の手順を通しで実行し、`main` に push します。
要約できなかった動画（字幕なしで概要欄も乏しいもの、処理が止まったもの）は要約なしで掲載され、次回以降に手動で補えます。
Mac がスリープ中・外付けドライブ未接続のときは実行されないか途中で止まるので、その場合は手順を手動で回してください。

## 旧ボットについて

以前は `youtube_summarizer_bot.py`（launchd ジョブ `com.user.youtube.intelligence`、1時間ごと）が `index.html` と各ノート HTML を生成・push していました。
2026-12-09 にこのジョブを停止しました（`launchctl bootout` 済み。plist は削除せず `~/Library/LaunchAgents/disabled/` に退避）。
このボットは `index.html` を丸ごと上書きするため、再び読み込まないでください。追跡チャンネルと選定ルールは `tools/channels.json` に引き継いでいます。
