#!/usr/bin/env python3
"""字幕が長すぎる入力ファイルを、要約担当が読み切れる大きさに分ける。

    python3 tools/split_long_inputs.py --work /path/to/work [--threshold 200000] [--part 100000]

<work>/in/<id>.md のうち字幕（## Transcript 以降）が --threshold 字を超えるものについて、
見出し・概要欄・チャプターを各パートの先頭に付けたまま、字幕を行単位で --part 字以下に分けて
<work>/parts/<id>_part<N>.md に書く。既に分けた ID はスキップする。

要約の手順（SUMMARY_BRIEF.md に加えて）:
  1. パートごとに <work>/notes/<id>_part<N>.md へ「## 流れ」として [時刻] 付きの要点メモを書く（根拠は字幕のみ）。
  2. 全パートのメモと元の見出し・概要欄から content/summaries/<id>.json を書く。
"""
import argparse, glob, os

MARK = "\n## Transcript\n"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    ap.add_argument("--threshold", type=int, default=200000)
    ap.add_argument("--part", type=int, default=100000)
    a = ap.parse_args()
    pd = os.path.join(a.work, "parts")
    os.makedirs(pd, exist_ok=True)
    os.makedirs(os.path.join(a.work, "notes"), exist_ok=True)
    for f in sorted(glob.glob(os.path.join(a.work, "in", "*.md"))):
        vid = os.path.basename(f)[:-3]
        body = open(f, encoding="utf-8").read()
        if MARK not in body:
            continue
        head, tr = body.split(MARK, 1)
        if len(tr) <= a.threshold:
            continue
        if glob.glob(os.path.join(pd, vid + "_part*.md")):
            print("%s: 分割済み" % vid)
            continue
        chunks, cur, size = [], [], 0
        for line in tr.splitlines(keepends=True):
            if cur and size + len(line) > a.part:
                chunks.append("".join(cur)); cur, size = [], 0
            cur.append(line); size += len(line)
        if cur:
            chunks.append("".join(cur))
        for n, c in enumerate(chunks, 1):
            out = os.path.join(pd, "%s_part%d.md" % (vid, n))
            open(out, "w", encoding="utf-8").write(
                "%s%s（パート %d / %d）\n%s" % (head, MARK, n, len(chunks), c))
        print("%s: 字幕 %d 字 -> %d パート" % (vid, len(tr), len(chunks)))


if __name__ == "__main__":
    main()
