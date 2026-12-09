#!/usr/bin/env python3
"""content/summaries/*.json の形式・語彙・長さ・時刻を検査する。問題があれば一覧を出して終了コード 1。"""
import glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KINDS = {"interview", "talk", "explainer", "tutorial", "demo", "case", "announcement", "promo"}
TOPICS = {"agents", "coding", "models", "safety", "infra", "robotics", "business", "howto", "science", "society", "startup", "creative"}
BANNED = ["徹底解説", "パラダイムシフト", "革命的"]
JA = re.compile(r"[぀-ヿ一-鿿]")


def check(path, meta):
    vid = os.path.basename(path)[:-5]
    errs, warns = [], []
    try:
        s = json.load(open(path, encoding="utf-8"))
    except ValueError as e:
        return ["JSON として読めない: %s" % e], []
    if s.get("id") != vid:
        errs.append("id がファイル名と不一致")
    for k, lo, hi in (("title_ja", 4, 60), ("tldr", 25, 110), ("audience", 6, 60), ("rating_reason", 12, 90)):
        v = s.get(k)
        if not isinstance(v, str) or not v.strip():
            errs.append("%s が無い" % k)
        elif not lo <= len(v) <= hi:
            warns.append("%s の長さ %d（目安 %d〜%d）" % (k, len(v), lo, hi))
    desc = s.get("basis") == "description"
    summ = s.get("summary")
    if not isinstance(summ, str) or len(summ) < (30 if desc else 150):
        errs.append("summary が短すぎる/無い (%s)" % (len(summ) if isinstance(summ, str) else None))
    elif len(summ) > 420:
        warns.append("summary が長い %d" % len(summ))
    pts = s.get("points")
    if not isinstance(pts, list) or not (1 if desc else 3) <= len(pts) <= 5 or not all(isinstance(p, str) and p.strip() for p in pts):
        errs.append("points の個数/型が不正")
    if s.get("kind") not in KINDS:
        errs.append("kind が不正: %r" % s.get("kind"))
    tp = s.get("topics")
    if not isinstance(tp, list) or not 1 <= len(tp) <= 3 or any(t not in TOPICS for t in tp):
        errs.append("topics が不正: %r" % tp)
    if s.get("rating") not in (1, 2, 3):
        errs.append("rating が不正: %r" % s.get("rating"))
    if s.get("basis") not in ("transcript", "description"):
        errs.append("basis が不正: %r" % s.get("basis"))
    ents = s.get("entities")
    if not isinstance(ents, list) or not all(isinstance(e, str) for e in ents):
        errs.append("entities が不正")
    dur = (meta.get(vid) or {}).get("duration") or 0
    last = -1
    for m in s.get("moments") if isinstance(s.get("moments"), list) else [None]:
        if not isinstance(m, dict) or not isinstance(m.get("t"), int) or not isinstance(m.get("label"), str):
            errs.append("moments の要素が不正: %r" % (m,)); break
        if dur and m["t"] > dur:
            errs.append("moments の時刻 %d が動画長 %d を超過" % (m["t"], dur))
        if m["t"] < last:
            warns.append("moments が昇順でない")
        last = m["t"]
    text = " ".join([s.get("title_ja") or "", s.get("tldr") or "", summ or ""] + (pts if isinstance(pts, list) else []))
    if not JA.search(text):
        errs.append("日本語が含まれていない")
    for b in BANNED:
        if b in text:
            warns.append("避けたい表現: %s" % b)
    return errs, warns


def main():
    meta = {}
    try:
        meta = json.load(open(os.path.join(ROOT, "content", "meta.json"), encoding="utf-8"))
    except (OSError, ValueError):
        pass
    files = sorted(glob.glob(os.path.join(ROOT, "content", "summaries", "*.json")))
    bad = 0; nwarn = 0
    for f in files:
        errs, warns = check(f, meta)
        if errs:
            bad += 1
            print("NG  %s: %s" % (os.path.basename(f), " / ".join(errs)))
        if warns and "-v" in sys.argv:
            print("warn %s: %s" % (os.path.basename(f), " / ".join(warns)))
        nwarn += bool(warns)
    print("checked %d files: %d NG, %d with warnings" % (len(files), bad, nwarn))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
