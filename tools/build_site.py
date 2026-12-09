#!/usr/bin/env python3
"""ポータル用データ (data/videos.json, data/details.json, feed.xml) を組み立てる。依存ライブラリなし。

    python3 tools/build_site.py [--cache /path/to/cache]

入力:
  content/meta.json            YouTube の実メタデータ（--cache 指定時は cache/info/*.json から更新）
  content/summaries/<id>.json  字幕ベースの日本語要約（無い動画は「要約なし」として収録）
  content/digests.json         テーマ別ダイジェスト（任意）
  content/collected.json       新着動画の収集日（tools/discover_videos.py が記録）
  notes_index.json / 旧ノートHTML  収集日・旧ファイル名の引き継ぎ用
出力:
  data/videos.json（一覧用）, data/details.json（要約本文など）, feed.xml
"""
import argparse, glob, html, json, os, re, sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://ocean-star-sky.github.io/ai-video-notes/"

TOPICS = [
    ("agents", "AIエージェント・自動化"),
    ("coding", "開発ツール・コーディング"),
    ("models", "モデル・研究"),
    ("safety", "安全性・政策"),
    ("infra", "計算基盤・半導体・電力"),
    ("robotics", "ロボット・自動運転"),
    ("business", "ビジネス活用・事例"),
    ("howto", "使い方・入門"),
    ("science", "科学・医療"),
    ("society", "社会・経済・教育"),
    ("startup", "スタートアップ・経営"),
    ("creative", "画像・動画・デザイン"),
]
# 詳細を開くまで要らない重い項目（data/details.json に分ける）
HEAVY = ("summary", "points", "moments", "chapters", "audience")

KINDS = [
    ("interview", "対談・インタビュー"),
    ("talk", "講演・基調講演"),
    ("explainer", "解説"),
    ("tutorial", "チュートリアル"),
    ("demo", "製品デモ"),
    ("case", "導入事例"),
    ("announcement", "発表・リリース"),
    ("promo", "短尺PR"),
]
# YouTube チャンネル名 → 発信元（表示名）。部分一致・小文字で判定、上から順に評価。
ORG_RULES = [
    ("openai", "OpenAI"), ("anthropic", "Anthropic"), ("claude", "Anthropic"),
    ("deepmind", "Google DeepMind"), ("google", "Google"),
    ("github", "GitHub"), ("microsoft", "Microsoft"), ("visual studio code", "Microsoft"),
    ("nvidia", "NVIDIA"), ("tesla", "Tesla"), ("spacex", "SpaceX"),
    ("y combinator", "Y Combinator"), ("dwarkesh", "Dwarkesh Patel"), ("lex fridman", "Lex Fridman"),
    ("economist", "The Economist"), ("scale ai", "Scale AI"), ("figure", "Figure"),
    ("meta", "Meta"),
]


def org_of(channel):
    c = (channel or "").lower()
    for key, name in ORG_RULES:
        if key in c:
            return name
    return channel or "その他"


def load_json(path, default):
    try:
        return json.load(open(path, encoding="utf-8"))
    except (OSError, ValueError):
        return default


def legacy_info():
    """旧ボットの成果物から、動画ごとの収集日・旧ノートのファイル名・旧タイトルを拾う。"""
    out = {}
    for f in sorted(glob.glob(os.path.join(ROOT, "*.html"))):
        name = os.path.basename(f)
        if name in ("index.html",):
            continue
        h = open(f, encoding="utf-8", errors="replace").read()
        m = re.search(r"youtube\.com/watch\?v=([\w-]{11})", h) or re.search(r"/vi/([\w-]{11})/", h)
        if not m:
            continue
        vid = m.group(1)
        d = re.match(r"(\d{4}-\d{2}-\d{2})_", name)
        h1 = re.search(r"<h1[^>]*>(.*?)</h1>", h, flags=re.S)
        rec = out.setdefault(vid, {"added": None, "file": None, "title": None, "size": 0})
        if d and (rec["added"] is None or d.group(1) < rec["added"]):
            rec["added"] = d.group(1)
        if len(h) > rec["size"]:  # いちばん内容の多い版を旧ノートとして残す
            rec["size"], rec["file"] = len(h), name
            if h1:
                rec["title"] = html.unescape(re.sub(r"<.*?>", "", h1.group(1))).strip()
    for it in load_json(os.path.join(ROOT, "notes_index.json"), []):
        rec = out.setdefault(it["video_id"], {"added": None, "file": None, "title": None, "size": 0})
        rec["added"] = min(filter(None, [rec["added"], it.get("date")]), default=None)
        rec["file"] = rec["file"] or it.get("filename")
        rec["title"] = rec["title"] or it.get("title")
    return out


def refresh_meta(cache, meta):
    n = 0
    for f in glob.glob(os.path.join(cache, "info", "*.json")):
        info = load_json(f, {})
        vid = info.get("id")
        if not vid or info.get("_error") or not info.get("title"):
            continue
        ud = info.get("upload_date") or ""
        meta[vid] = {
            "title": info.get("title"),
            "channel": info.get("channel") or info.get("uploader"),
            "published": "%s-%s-%s" % (ud[:4], ud[4:6], ud[6:8]) if len(ud) == 8 else None,
            "duration": info.get("duration"),
            "views": info.get("view_count"),
            "chapters": [[int(c.get("start_time") or 0), c.get("title") or ""] for c in (info.get("chapters") or [])],
            "track": info.get("_track"),
        }
        n += 1
    return n


def clean_title(t):
    t = re.sub(r"^【[^】]*】\s*", "", t or "").strip()
    return t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache")
    a = ap.parse_args()

    meta_path = os.path.join(ROOT, "content", "meta.json")
    os.makedirs(os.path.join(ROOT, "content", "summaries"), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "data"), exist_ok=True)
    meta = load_json(meta_path, {})
    if a.cache:
        n = refresh_meta(a.cache, meta)
        json.dump(meta, open(meta_path, "w", encoding="utf-8"), ensure_ascii=False, indent=0, sort_keys=True)
        print("meta refreshed from cache:", n)

    legacy = legacy_info()
    # tools/discover_videos.py が記録した新着動画の収集日（旧ボット停止後に集めた分）
    collected = load_json(os.path.join(ROOT, "content", "collected.json"), {})
    topic_ids = {k for k, _ in TOPICS}
    kind_ids = {k for k, _ in KINDS}
    videos, problems = [], []
    for vid in sorted(set(meta) | set(legacy)):
        m, lg = meta.get(vid), legacy.get(vid, {})
        if not m:
            problems.append("%s: YouTube メタデータ無し（非公開・削除の可能性）" % vid)
            continue
        s = load_json(os.path.join(ROOT, "content", "summaries", vid + ".json"), None)
        rec = {
            "id": vid,
            "title": (s or {}).get("title_ja") or clean_title(lg.get("title")) or m["title"],
            "orig": m["title"],
            "channel": m["channel"],
            "org": org_of(m["channel"]),
            "published": m.get("published"),
            "added": lg.get("added") or collected.get(vid) or m.get("published"),
            "duration": m.get("duration") or 0,
            "views": m.get("views"),
            "chapters": m.get("chapters") or [],
        }
        if s:
            topics = [t for t in s.get("topics", []) if t in topic_ids][:3]
            if s.get("kind") not in kind_ids:
                problems.append("%s: kind が不正 %r" % (vid, s.get("kind")))
            rec.update({
                "tldr": s.get("tldr", ""),
                "summary": s.get("summary", ""),
                "points": s.get("points", []),
                "moments": [[int(x["t"]), x["label"]] for x in s.get("moments", [])
                            if isinstance(x, dict) and "t" in x and int(x["t"]) <= (rec["duration"] or 10 ** 9)],
                "kind": s.get("kind") if s.get("kind") in kind_ids else "explainer",
                "topics": topics,
                "rating": max(1, min(3, int(s.get("rating", 2)))),
                "why": s.get("rating_reason", ""),
                "audience": s.get("audience", ""),
                "entities": s.get("entities", [])[:8],
                "basis": s.get("basis", "transcript"),
            })
        else:
            rec.update({"tldr": "", "summary": "", "points": [], "moments": [], "kind": None, "topics": [],
                        "rating": 0, "why": "", "audience": "", "entities": [], "basis": "none"})
        tr = m.get("track") or {}
        rec["captions"] = ("%s/%s" % (tr.get("lang", ""), tr.get("kind", ""))) if tr else ""
        videos.append(rec)

    videos.sort(key=lambda v: (v["published"] or "", v["id"]), reverse=True)
    digests = load_json(os.path.join(ROOT, "content", "digests.json"), {})
    now = datetime.now(timezone.utc)
    data = {
        "generated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "collected_until": max((v["added"] or "" for v in videos), default=""),
        "topics": [{"id": k, "label": v} for k, v in TOPICS],
        "kinds": [{"id": k, "label": v} for k, v in KINDS],
        "digests": digests,
        "videos": videos,
    }
    # 一覧は軽い videos.json だけで描画できるようにし、要約本文など重い項目は details.json に分ける
    # （画面は一覧を表示したあとで details.json を読み込む）
    details = {v["id"]: {k: v.pop(k) for k in HEAVY if k in v} for v in videos}
    out = os.path.join(ROOT, "data", "videos.json")
    json.dump(data, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    out_d = os.path.join(ROOT, "data", "details.json")
    json.dump(details, open(out_d, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

    # Atom フィード（新しい順に 60 件）
    def esc(x):
        return html.escape(x or "", quote=True)
    entries = []
    for v in videos[:60]:
        day = (v["published"] or v["added"] or now.strftime("%Y-%m-%d")) + "T00:00:00Z"
        body = v["tldr"] or v["orig"]
        entries.append(
            "<entry><title>%s</title><link href=\"%s#v=%s\"/><id>%s#v=%s</id><updated>%s</updated>"
            "<author><name>%s</name></author><summary>%s</summary></entry>"
            % (esc(v["title"]), SITE, v["id"], SITE, v["id"], day, esc(v["org"]), esc(body)))
    feed = ("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<feed xmlns=\"http://www.w3.org/2005/Atom\">"
            "<title>AI動画ノート</title><subtitle>AI関連の公式動画・対談を日本語で要約</subtitle>"
            "<link href=\"%s\"/><link rel=\"self\" href=\"%sfeed.xml\"/><id>%s</id><updated>%s</updated>\n%s\n</feed>\n"
            % (SITE, SITE, SITE, data["generated"], "\n".join(entries)))
    open(os.path.join(ROOT, "feed.xml"), "w", encoding="utf-8").write(feed)

    with_sum = sum(1 for v in videos if v["basis"] != "none")
    print("videos: %d (要約あり %d / なし %d)  -> %s (%.0f KB)" % (
        len(videos), with_sum, len(videos) - with_sum, os.path.relpath(out, ROOT), os.path.getsize(out) / 1024))
    for p in problems[:30]:
        print("  !", p)
    if len(problems) > 30:
        print("  ... 他 %d 件" % (len(problems) - 30))


if __name__ == "__main__":
    main()
