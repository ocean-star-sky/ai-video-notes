#!/usr/bin/env python3
"""追跡チャンネル（tools/channels.json）から未収録の新着動画を探し、fetch_youtube.py --ids 用の一覧を書く。

    python3 tools/discover_videos.py --out /path/to/work/ids.txt [--since YYYY-MM-DD] [--dry-run]

- 各チャンネルの「動画」タブ（ショートは含まれない）を yt-dlp --flat-playlist で新しい順に読む。
  一覧の日付は YouTube の「N日前」表示から yt-dlp が出す概算値なので、--since から --margin 日さかのぼって拾う。
- 既に収録済みの動画（content/meta.json, content/collected.json, 旧ノート）は除く。
- 選定ルールは旧ボットと同じ: specialist チャンネルは全件、それ以外はタイトルがキーワードに一致したものだけ。
  タイトルに #shorts を含むもの、配信予定・配信中のものは除く。
- --dry-run でなければ、見つけた動画の収集日（今日）を content/collected.json に記録する
  （build_site.py が「収集日」= added に使う。既に記録済みの日付は変えない）。
依存: Python 標準ライブラリと yt-dlp のみ。
"""
import argparse, json, os, re, subprocess, sys
from datetime import date, datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from build_site import legacy_info  # noqa: E402  旧ノートの動画IDを既知として扱う


def load_json(path, default):
    try:
        return json.load(open(path, encoding="utf-8"))
    except (OSError, ValueError):
        return default


def list_tab(handle, end):
    url = "https://www.youtube.com/%s/videos" % handle
    cmd = ["yt-dlp", "--flat-playlist", "-J", "--no-warnings", "--playlist-end", str(end),
           "--extractor-args", "youtubetab:approximate_date", url]
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        return None, "timeout"
    if p.returncode != 0 or not p.stdout.strip():
        return None, (p.stderr or "").strip()[-200:]
    return json.loads(p.stdout), ""


def approx_day(e):
    if e.get("upload_date"):
        u = e["upload_date"]
        return "%s-%s-%s" % (u[:4], u[4:6], u[6:8])
    if e.get("timestamp"):
        return datetime.fromtimestamp(e["timestamp"], timezone.utc).strftime("%Y-%m-%d")
    return None


def matches(title, cfg):
    t = (title or "").lower()
    hit = [k for k in cfg["keywords_ja"] if k in t]
    hit += [k for k in cfg["keywords_en"] if re.search(r"(?<![a-z0-9])" + re.escape(k) + r"(?![a-z0-9])", t)]
    return hit


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True, help="新着動画IDの一覧（1行1ID）を書くファイル")
    ap.add_argument("--since", help="この日付より後に公開された動画を探す（既定: content/meta.json の最新公開日）")
    ap.add_argument("--margin", type=int, default=3, help="一覧の日付は概算なので何日さかのぼるか")
    ap.add_argument("--page", type=int, default=60, help="1回に読む件数（足りなければ倍にして読み直す）")
    ap.add_argument("--max", type=int, default=960, help="1チャンネルあたり読む上限")
    ap.add_argument("--only", help="カンマ区切りのハンドルだけを対象にする（試験用）")
    ap.add_argument("--dry-run", action="store_true", help="collected.json を更新しない")
    a = ap.parse_args()

    cfg = load_json(os.path.join(ROOT, "tools", "channels.json"), None)
    meta = load_json(os.path.join(ROOT, "content", "meta.json"), {})
    col_path = os.path.join(ROOT, "content", "collected.json")
    collected = load_json(col_path, {})
    known = set(meta) | set(collected) | set(legacy_info())
    since = a.since or max((m.get("published") or "" for m in meta.values()), default="")
    if not since:
        sys.exit("--since を指定してください（content/meta.json に公開日がありません）")
    floor = (date.fromisoformat(since) - timedelta(days=a.margin)).isoformat()
    print("since %s (一覧の概算日付で %s 以降を候補にする) / 既知 %d 本" % (since, floor, len(known)), flush=True)

    only = set(a.only.split(",")) if a.only else None
    found, report = [], []
    for ch in cfg["channels"]:
        if only and ch["handle"] not in only:
            continue
        end, data, err = a.page, None, ""
        while True:
            data, err = list_tab(ch["handle"], end)
            if data is None:
                break
            ents = data.get("entries") or []
            oldest = approx_day(ents[-1]) if ents else None
            # まだ floor より新しい動画しか読めていなければ、読む件数を増やす
            if len(ents) < end or end >= a.max or (oldest and oldest < floor):
                break
            end = min(end * 2, a.max)
        if data is None:
            report.append("%-22s 取得失敗: %s" % (ch["handle"], err))
            continue
        name = data.get("channel") or data.get("uploader") or "?"
        n_new = n_kw = n_old = n_known = 0
        for e in data.get("entries") or []:
            vid, title, day = e.get("id"), e.get("title") or "", approx_day(e)
            if not vid or (day and day < floor):
                n_old += 1
                continue
            if vid in known:
                n_known += 1
                continue
            if e.get("live_status") in ("is_upcoming", "is_live") or "#short" in title.lower():
                continue
            if not ch["specialist"] and not matches(title, cfg):
                n_kw += 1
                continue
            found.append((day or "", vid, name, title))
            known.add(vid)
            n_new += 1
        report.append("%-22s %-24s 新着 %3d  キーワード不一致 %3d  既収録 %3d" % (ch["handle"], name[:24], n_new, n_kw, n_known))
        print(report[-1], flush=True)
        if len(data.get("entries") or []) >= a.max and n_old == 0:
            print("  ! %s は上限 %d 件まで読んでも since に届いていません（--max を増やす）" % (ch["handle"], a.max), flush=True)

    found.sort(reverse=True)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        f.write("".join(v + "\n" for _, v, _, _ in found))
    with open(os.path.splitext(a.out)[0] + "_titles.tsv", "w", encoding="utf-8") as f:
        f.write("".join("%s\t%s\t%s\t%s\n" % row for row in found))
    print("新着 %d 本 -> %s" % (len(found), a.out))
    for line in report:
        if "取得失敗" in line:
            print("  !", line)
    if not a.dry_run and found:
        today = date.today().isoformat()
        for _, vid, _, _ in found:
            collected.setdefault(vid, today)
        with open(col_path, "w", encoding="utf-8") as f:
            json.dump(dict(sorted(collected.items())), f, ensure_ascii=False, indent=0)
        print("content/collected.json に収集日 %s を記録しました（計 %d 本）" % (today, len(collected)))


if __name__ == "__main__":
    main()
