#!/usr/bin/env python3
"""未要約の動画について、要約担当に渡す入力ファイルとバッチ一覧を作る。

    python3 tools/make_batches.py --cache /path/to/cache --work /path/to/work [--max-chars 180000] [--max-videos 12]
"""
import argparse, glob, json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--work", required=True)
    ap.add_argument("--max-chars", type=int, default=180000)
    ap.add_argument("--max-videos", type=int, default=12)
    a = ap.parse_args()
    ind = os.path.join(a.work, "in"); bd = os.path.join(a.work, "batches")
    os.makedirs(ind, exist_ok=True); os.makedirs(bd, exist_ok=True)
    assigned = set()
    for f in glob.glob(os.path.join(bd, "batch_*.txt")):
        assigned.update(l.strip() for l in open(f) if l.strip())
    todo = []
    for f in sorted(glob.glob(os.path.join(a.cache, "info", "*.json"))):
        info = json.load(open(f, encoding="utf-8"))
        vid = info.get("id")
        if not vid or info.get("_error") or not info.get("title") or vid in assigned:
            continue
        if os.path.exists(os.path.join(ROOT, "content", "summaries", vid + ".json")):
            continue
        tpath = os.path.join(a.cache, "txt", vid + ".txt")
        has_track = bool(info.get("_track")) or os.path.exists(tpath)
        if not has_track and not info.get("_nosub"):
            continue  # 字幕の取得がまだ終わっていない
        txt = open(tpath, encoding="utf-8").read() if os.path.exists(tpath) else ""
        ud = info.get("upload_date") or ""
        chapters = "\n".join("- [%d:%02d] %s" % (int(c.get("start_time", 0)) // 60, int(c.get("start_time", 0)) % 60, c.get("title", ""))
                             for c in (info.get("chapters") or [])) or "（なし）"
        dur = int(info.get("duration") or 0)
        tr = info.get("_track") or {}
        body = "\n".join([
            "# 入力: %s" % vid, "", "- id: %s" % vid, "- Title: %s" % info.get("title"),
            "- Channel: %s" % (info.get("channel") or info.get("uploader")),
            "- Published: %s-%s-%s" % (ud[:4], ud[4:6], ud[6:8]),
            "- Duration: %d 秒（%d:%02d）" % (dur, dur // 60, dur % 60),
            "- Captions: %s" % ("%s / %s" % (tr.get("lang"), tr.get("kind")) if tr else "なし"),
            "", "## Description", (info.get("description") or "（なし）")[:2500],
            "", "## Official chapters", chapters,
            "", "## Transcript", txt if len(txt.strip()) >= 40 else "（なし）", ""])
        open(os.path.join(ind, vid + ".md"), "w", encoding="utf-8").write(body)
        todo.append((vid, len(body)))
    # 長いものから順に詰める（1本で上限を超えるものは単独バッチ）
    todo.sort(key=lambda x: -x[1])
    batches, used = [], [False] * len(todo)
    for i, (vid, n) in enumerate(todo):
        if used[i]:
            continue
        cur, size = [vid], n; used[i] = True
        for j in range(len(todo) - 1, i, -1):
            if not used[j] and size + todo[j][1] <= a.max_chars and len(cur) < a.max_videos:
                cur.append(todo[j][0]); size += todo[j][1]; used[j] = True
        batches.append((cur, size))
    start = len(glob.glob(os.path.join(bd, "batch_*.txt")))
    for k, (ids, size) in enumerate(batches, start + 1):
        p = os.path.join(bd, "batch_%03d.txt" % k)
        open(p, "w").write("\n".join(ids) + "\n")
        print("%s  %2d videos  %7d chars" % (os.path.basename(p), len(ids), size))
    print("new videos: %d in %d batches" % (len(todo), len(batches)))

if __name__ == "__main__":
    main()
