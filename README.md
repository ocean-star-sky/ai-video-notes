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
| `tools/` | 取得・要約準備・検査・ビルドのスクリプトと要約手順書 |
| `2026-…html`, `FEATURED_…html` | 旧ノートの URL を保つための転送ページ（`index.html#v=<動画ID>` へ移動）。`tools/make_redirects.py` が生成。ファイル名の日付（収集日）とページ内の YouTube URL はビルドが参照するので消さない |
| `notes_index.json`, `*.md`, `daily_briefing.*` | 旧ボットの成果物（収集日の引き継ぎ用などで残置。画面からは参照しない） |

## 動画を追加・更新する手順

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

## 旧ボットについて

以前は `youtube_summarizer_bot.py`（launchd で1時間ごと）が `index.html` と各ノート HTML を生成・push していました。
このボットは `index.html` を丸ごと上書きするため、再開する場合はポータル生成（`rebuild_portal_dashboard`）を止め、
上記の手順（メタデータ取得 → 要約 → `build_site.py`）に置き換えてください。
