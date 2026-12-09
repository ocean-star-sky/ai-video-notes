#!/usr/bin/env python3
"""YouTube から実メタデータと字幕を取得してキャッシュする（yt-dlp 必須）。

使い方:
    python3 tools/fetch_youtube.py --cache /path/to/cache [--ids ids.txt] [--limit N]

- 動画IDの一覧は、指定が無ければリポジトリ内の旧ノートHTMLと notes_index.json から集める。
- 取得結果は cache/info/<id>.json（メタデータ）, cache/subs/<id>.<lang>.json3（字幕の生データ）,
  cache/txt/<id>.txt（[mm:ss] 付きの平文）に保存する。字幕そのものは公開サイトには載せない。
- 既に取得済みのIDはスキップするので、途中で止めても再実行できる。
"""
import argparse, glob, json, os, re, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEEP = ["id", "title", "fulltitle", "description", "duration", "upload_date", "timestamp",
        "channel", "channel_id", "uploader", "uploader_id", "view_count", "like_count",
        "chapters", "categories", "tags", "language", "availability", "live_status",
        "was_live", "media_type", "age_limit"]


def collect_ids():
    ids = {}
    idx = os.path.join(ROOT, "notes_index.json")
    if os.path.exists(idx):
        for it in json.load(open(idx, encoding="utf-8")):
            ids[it["video_id"]] = True
    for f in glob.glob(os.path.join(ROOT, "*.html")):
        if os.path.basename(f) in ("index.html", "note.html"):
            continue
        h = open(f, encoding="utf-8", errors="replace").read()
        m = re.search(r"youtube\.com/watch\?v=([\w-]{11})", h) or re.search(r"/vi/([\w-]{11})/", h)
        if m:
            ids[m.group(1)] = True
    return sorted(ids)


def run(cmd, timeout=180):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return 124, "", "timeout"


def pick_track(info):
    lang0 = (info.get("language") or "en").split("-")[0]
    manual = [k for k in (info.get("subtitles") or {}) if k != "live_chat"]
    auto = list((info.get("automatic_captions") or {}).keys())
    for cand in (lang0, "en", "ja"):
        for k in manual:
            if k == cand or k.startswith(cand + "-"):
                return k, "manual"
    if manual:
        return manual[0], "manual"
    for cand in (lang0 + "-orig", "en-orig", "ja-orig"):
        if cand in auto:
            return cand, "auto"
    orig = [k for k in auto if k.endswith("-orig")]
    if orig:
        return orig[0], "auto"
    for cand in (lang0, "en", "ja"):
        if cand in auto:
            return cand, "auto"
    return None, None


def json3_to_text(path, step=30):
    data = json.load(open(path, encoding="utf-8"))
    out, cur_t, cur = [], None, []
    last = ""
    for ev in data.get("events", []):
        segs = ev.get("segs")
        if not segs:
            continue
        t = int(ev.get("tStartMs", 0) / 1000)
        text = "".join(s.get("utf8", "") for s in segs).replace("\n", " ").strip()
        if not text or text == last:
            continue
        last = text
        if cur_t is None or t - cur_t >= step:
            if cur:
                out.append("[%d:%02d] %s" % (cur_t // 60, cur_t % 60, " ".join(cur)))
            cur_t, cur = t, []
        cur.append(text)
    if cur:
        out.append("[%d:%02d] %s" % (cur_t // 60, cur_t % 60, " ".join(cur)))
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--ids")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--sleep", type=float, default=1.5)
    a = ap.parse_args()
    for d in ("info", "subs", "txt"):
        os.makedirs(os.path.join(a.cache, d), exist_ok=True)
    ids = [l.strip() for l in open(a.ids)] if a.ids else collect_ids()
    if a.limit:
        ids = ids[: a.limit]
    print("videos:", len(ids), flush=True)
    for n, vid in enumerate(ids, 1):
        ipath = os.path.join(a.cache, "info", vid + ".json")
        tpath = os.path.join(a.cache, "txt", vid + ".txt")
        url = "https://www.youtube.com/watch?v=" + vid
        if os.path.exists(ipath):
            info = json.load(open(ipath, encoding="utf-8"))
        else:
            rc, out, err = run(["yt-dlp", "-J", "--skip-download", "--no-warnings", "--no-playlist", url])
            if rc != 0 or not out.strip():
                info = {"id": vid, "_error": (err or "").strip()[-300:]}
            else:
                raw = json.loads(out)
                info = {k: raw.get(k) for k in KEEP}
                info["subtitles"] = {k: True for k in (raw.get("subtitles") or {})}
                info["automatic_captions"] = {k: True for k in (raw.get("automatic_captions") or {})
                                              if k.endswith("-orig") or k in ("en", "ja")}
            json.dump(info, open(ipath, "w", encoding="utf-8"), ensure_ascii=False)
            time.sleep(a.sleep)
        status = "meta"
        if "_error" in info:
            status = "ERR " + info["_error"][-80:]
        elif not os.path.exists(tpath) and not info.get("_nosub"):
            lang, kind = pick_track(info)
            if lang:
                flag = "--write-subs" if kind == "manual" else "--write-auto-subs"
                rc, out, err = run(["yt-dlp", "--skip-download", flag, "--sub-langs", lang, "--sub-format", "json3",
                                    "--no-warnings", "--no-playlist", "-o", os.path.join(a.cache, "subs", "%(id)s.%(ext)s"), url])
                got = glob.glob(os.path.join(a.cache, "subs", vid + ".*.json3"))
                if got:
                    try:
                        txt = json3_to_text(got[0])
                        open(tpath, "w", encoding="utf-8").write(txt)
                        info["_track"] = {"lang": lang, "kind": kind, "chars": len(txt)}
                        status = "subs %s/%s %d chars" % (lang, kind, len(txt))
                    except Exception as e:  # noqa
                        status = "subs parse error %s" % e
                else:
                    status = "subs FAILED " + (err or "").strip()[-100:]
                    if "429" in (err or ""):
                        print("  429 -> sleeping 90s", flush=True)
                        time.sleep(90)
                json.dump(info, open(ipath, "w", encoding="utf-8"), ensure_ascii=False)
                time.sleep(a.sleep)
            else:
                info["_nosub"] = True
                json.dump(info, open(ipath, "w", encoding="utf-8"), ensure_ascii=False)
                status = "no captions"
        else:
            status = "cached"
        print("%d/%d %s %s" % (n, len(ids), vid, status), flush=True)


if __name__ == "__main__":
    main()
