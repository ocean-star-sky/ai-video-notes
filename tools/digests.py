#!/usr/bin/env python3
"""テーマ別ダイジェスト（content/digests.json）の材料づくりと取り込み。

  python3 tools/digests.py prepare --work <作業ディレクトリ>
      data/videos.json から、テーマごとに rating>=2 の動画の要約を
      <work>/digest_in/<topic>.md に書き出す（LLM に読ませる材料）。

  python3 tools/digests.py merge --work <作業ディレクトリ>
      <work>/digest_out/<topic>.json（[{ "text": "...", "ids": ["..."] }]）を検査して
      content/digests.json にまとめる。存在しない動画 ID や、そのテーマに属さない
      動画 ID を出典にしている項目はエラーにする。
"""
import argparse
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_db():
    with open(os.path.join(ROOT, "data", "videos.json"), encoding="utf-8") as f:
        db = json.load(f)
    # 要点（points）などは details.json 側にあるので合わせておく
    dpath = os.path.join(ROOT, "data", "details.json")
    if os.path.exists(dpath):
        with open(dpath, encoding="utf-8") as f:
            details = json.load(f)
        for v in db["videos"]:
            v.update(details.get(v["id"], {}))
    return db


def prepare(work):
    db = load_db()
    out = os.path.join(work, "digest_in")
    os.makedirs(out, exist_ok=True)
    for t in db["topics"]:
        tid, label = t["id"], t["label"]
        vs = [v for v in db["videos"] if tid in (v.get("topics") or []) and (v.get("rating") or 0) >= 2]
        vs.sort(key=lambda v: (-(v.get("rating") or 0), v.get("published") or ""), reverse=False)
        lines = [f"# テーマ: {label}（id: {tid}）", "", f"対象動画: {len(vs)} 本（おすすめ度2以上）", ""]
        for v in vs:
            lines.append(f"## {v['id']} | {v.get('published') or ''} | {v.get('org') or ''} | おすすめ度{v.get('rating')} | {v.get('basis')}")
            lines.append(f"題: {v['title']}")
            lines.append(f"要旨: {v.get('tldr') or ''}")
            for p in v.get("points") or []:
                lines.append(f"- {p}")
            lines.append("")
        path = os.path.join(out, f"{tid}.md")
        with open(path, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))
        print(f"{tid:10s} {len(vs):3d} videos  {sum(len(x) for x in lines):6d} chars")


def merge(work):
    db = load_db()
    by_id = {v["id"]: v for v in db["videos"]}
    src = os.path.join(work, "digest_out")
    result, bad = {}, 0
    for t in db["topics"]:
        tid = t["id"]
        path = os.path.join(src, f"{tid}.json")
        if not os.path.exists(path):
            print(f"  - {tid}: ファイルなし（スキップ）")
            continue
        try:
            items = json.load(open(path, encoding="utf-8"))
        except Exception as e:  # noqa: BLE001
            print(f"NG {tid}: JSON を読めない ({e})"); bad += 1; continue
        ok = []
        for i, it in enumerate(items):
            text, ids = (it.get("text") or "").strip(), it.get("ids") or []
            errs = []
            if not (30 <= len(text) <= 170):
                errs.append(f"text の長さ {len(text)}")
            if not (1 <= len(ids) <= 4):
                errs.append(f"ids の数 {len(ids)}")
            for vid in ids:
                if vid not in by_id:
                    errs.append(f"存在しない ID {vid}")
                elif tid not in (by_id[vid].get("topics") or []):
                    errs.append(f"{vid} はテーマ {tid} に属さない")
            if errs:
                print(f"NG {tid}[{i}]: " + " / ".join(errs)); bad += 1
            else:
                ok.append({"text": text, "ids": ids})
        if not (3 <= len(ok) <= 6):
            print(f"NG {tid}: 項目数 {len(ok)}"); bad += 1
        result[tid] = ok
    if bad:
        print(f"{bad} 件の問題があるため content/digests.json は更新しません。")
        return 1
    with open(os.path.join(ROOT, "content", "digests.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    print(f"content/digests.json: {len(result)} テーマ / {sum(len(v) for v in result.values())} 項目")
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["prepare", "merge"])
    ap.add_argument("--work", required=True)
    a = ap.parse_args()
    sys.exit(prepare(a.work) if a.cmd == "prepare" else merge(a.work))


if __name__ == "__main__":
    main()
