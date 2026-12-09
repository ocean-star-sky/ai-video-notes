#!/usr/bin/env python3
"""旧ボットが作ったノート HTML を、新しい詳細ページ（index.html#v=<動画ID>）への転送ページに置き換える。

    python3 tools/make_redirects.py            # 件数だけ表示（何も書き換えない）
    python3 tools/make_redirects.py --write    # 実際に置き換える

- 対象はリポジトリ直下の *.html（index.html を除く）。ファイル名は変えないので、過去に共有したリンクはそのまま使える。
- 転送ページにも YouTube の URL を残す。tools/build_site.py と tools/fetch_youtube.py は
  「ファイル名先頭の日付（収集日）」と「ページ内の YouTube URL（動画 ID）」を読むため、置き換え後も同じ結果になる。
- data/videos.json に無い動画（非公開・削除）は転送せず、その旨とトップへのリンクを表示する。
- 何度実行しても同じ結果になる（すでに転送ページになっているファイルも作り直す）。
"""
import argparse
import glob
import html
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://ocean-star-sky.github.io/ai-video-notes/"
MARK = "<!-- avn-redirect -->"

PAGE = """<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{mark}
<title>{title} — AI動画ノート</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="{site}#v={vid}">
<meta http-equiv="refresh" content="0; url=index.html#v={vid}">
<script>location.replace('index.html#v={vid}');</script>
<style>body{{font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;line-height:1.8;max-width:40em;margin:3em auto;padding:0 1.2em;color:#222;background:#f6f4ee}}a{{color:#1f3a6e}}@media(prefers-color-scheme:dark){{body{{color:#e8e6e1;background:#131517}}a{{color:#9db8f0}}}}</style>
</head>
<body>
<p>このノートは新しいページに移動しました。</p>
<p><a href="index.html#v={vid}">「{title}」の要約を開く</a></p>
<p><a href="https://www.youtube.com/watch?v={vid}" rel="noopener">YouTube で動画を開く</a></p>
</body>
</html>
"""

GONE = """<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{mark}
<title>このノートは終了しました — AI動画ノート</title>
<meta name="robots" content="noindex">
<style>body{{font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;line-height:1.8;max-width:40em;margin:3em auto;padding:0 1.2em;color:#222;background:#f6f4ee}}a{{color:#1f3a6e}}@media(prefers-color-scheme:dark){{body{{color:#e8e6e1;background:#131517}}a{{color:#9db8f0}}}}</style>
</head>
<body>
<p>この動画は YouTube で非公開または削除になったため、要約ノートの提供を終了しました。</p>
<p><a href="index.html">AI動画ノートのトップへ</a></p>
<p><a href="https://www.youtube.com/watch?v={vid}" rel="noopener">YouTube の動画ページ</a>（表示できない場合があります）</p>
</body>
</html>
"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true", help="実際に書き換える")
    a = ap.parse_args()

    with open(os.path.join(ROOT, "data", "videos.json"), encoding="utf-8") as f:
        titles = {v["id"]: v["title"] for v in json.load(f)["videos"]}

    moved = gone = skipped = 0
    for path in sorted(glob.glob(os.path.join(ROOT, "*.html"))):
        name = os.path.basename(path)
        if name == "index.html":
            continue
        with open(path, encoding="utf-8", errors="replace") as f:
            h = f.read()
        m = re.search(r"youtube\.com/watch\?v=([\w-]{11})", h) or re.search(r"/vi/([\w-]{11})/", h)
        if not m:
            skipped += 1
            print("  動画 ID が見つからないため対象外:", name)
            continue
        vid = m.group(1)
        if vid in titles:
            out = PAGE.format(mark=MARK, title=html.escape(titles[vid], quote=True), site=SITE, vid=vid)
            moved += 1
        else:
            out = GONE.format(mark=MARK, vid=vid)
            gone += 1
        if a.write and out != h:
            with open(path, "w", encoding="utf-8") as f:
                f.write(out)
    print("転送ページ: %d 件 / 終了のお知らせ: %d 件 / 対象外: %d 件%s" % (
        moved, gone, skipped, "" if a.write else "  （--write を付けると書き換えます）"))


if __name__ == "__main__":
    main()
