/* AI動画ノート — 依存なしのクライアント。data/videos.json を読み、検索・絞り込み・詳細・保存を提供する。 */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const SITE = location.origin + location.pathname.replace(/index\.html$/, '');
  const PAGE = 36;

  // 旧ポータルと同じキーを使い、これまでの★・既読・メモを引き継ぐ
  const KEY = { star: 'ai_video_starred_vids', read: 'ai_video_read_vids', memo: 'ai_video_user_memos', prefs: 'avn_prefs' };
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('保存できませんでした（ブラウザの保存領域を確認してください）'); return false; } },
  };
  const starred = new Set(store.get(KEY.star, []));
  const read = new Set(store.get(KEY.read, []));
  let memos = store.get(KEY.memo, {});
  if (!memos || typeof memos !== 'object' || Array.isArray(memos)) memos = {};
  const prefs = Object.assign({ theme: null, view: 'grid', howto: true, ttsRate: 1.1 }, store.get(KEY.prefs, {}));
  const savePrefs = () => store.set(KEY.prefs, prefs);

  const LEN = [
    { id: 's', label: '5分未満', test: d => d > 0 && d < 300 },
    { id: 'm', label: '5〜20分', test: d => d >= 300 && d < 1200 },
    { id: 'l', label: '20〜60分', test: d => d >= 1200 && d < 3600 },
    { id: 'xl', label: '60分以上', test: d => d >= 3600 },
  ];
  const RATE = [
    { id: '3', label: '必見' }, { id: '2', label: '標準' }, { id: '1', label: '短尺・軽め' }, { id: '0', label: '要約なし' },
  ];
  const STATUS = [
    { id: 'unread', label: '未読', test: v => !read.has(v.id) },
    { id: 'saved', label: '保存済み', test: v => starred.has(v.id) },
    { id: 'read', label: '既読', test: v => read.has(v.id) },
    { id: 'memo', label: 'メモあり', test: v => !!(memos[v.id] && String(memos[v.id]).trim()) },
  ];
  const FACETS = [
    { id: 'st', label: '状態', and: true },
    { id: 'rate', label: 'おすすめ度' },
    { id: 'topic', label: 'テーマ' },
    { id: 'org', label: '発信元', limit: 8 },
    { id: 'kind', label: '種類' },
    { id: 'len', label: '長さ' },
    { id: 'year', label: '公開年' },
  ];

  let DB = null, videos = [], byId = new Map(), topicLabel = {}, kindLabel = {};
  const state = { q: '', sort: 'new', st: new Set(), rate: new Set(), topic: new Set(), org: new Set(), kind: new Set(), len: new Set(), year: new Set() };
  let current = [], shown = PAGE, cursor = -1, terms = { pos: [], neg: [] };
  const facetOpen = { st: true, rate: true, topic: true, org: true, kind: false, len: false, year: false };
  const orgExpanded = { v: false };

  /* ---------- ユーティリティ ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s || '').normalize('NFKC').toLowerCase();
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fmtDur = d => { if (!d) return ''; const h = Math.floor(d / 3600), m = Math.floor(d % 3600 / 60), s = d % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  const fmtLen = d => { if (!d) return ''; if (d < 90) return d + '秒'; const m = Math.round(d / 60); return m < 60 ? m + '分' : Math.floor(m / 60) + '時間' + (m % 60 ? m % 60 + '分' : ''); };
  const fmtDate = s => s ? s.replace(/^(\d{4})-0?(\d+)-0?(\d+)$/, '$1/$2/$3') : '';
  const fmtViews = n => n == null ? '' : n >= 1e4 ? (n / 1e4).toFixed(n >= 1e5 ? 0 : 1) + '万回' : n.toLocaleString() + '回';
  const thumb = (id, q = 'mqdefault') => `https://i.ytimg.com/vi/${id}/${q}.jpg`;
  const ytUrl = (id, t) => `https://www.youtube.com/watch?v=${id}` + (t ? `&t=${t}s` : '');
  const readMin = v => Math.max(1, Math.round(((v.summary || '').length + (v.tldr || '').length + (v.points || []).join('').length) / 500));

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    // モーダル表示中はダイアログの中へ移す（最前面レイヤーの下に隠れないように）
    const host = $$('dialog[open]').pop() || document.body; if (t.parentNode !== host) host.appendChild(t);
    t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 2600);
  }
  async function copyText(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      (document.querySelector('dialog[open]') || document.body).appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { /* noop */ }
      ta.remove(); toast(ok ? okMsg : 'コピーできませんでした');
    }
  }

  // 検索語のハイライト（生テキストを分割してからエスケープする）
  let hlRe = null;
  function hl(text) {
    text = String(text || '');
    if (!hlRe) return esc(text);
    let out = '', last = 0, m; hlRe.lastIndex = 0;
    while ((m = hlRe.exec(text))) {
      if (!m[0]) { hlRe.lastIndex++; continue; }
      out += esc(text.slice(last, m.index)) + '<mark>' + esc(m[0]) + '</mark>'; last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }

  /* ---------- 検索 ---------- */
  function parseQuery(q) {
    const pos = [], neg = []; const re = /(-?)"([^"]+)"|(-?)(\S+)/g; let m;
    while ((m = re.exec(q))) {
      const isNeg = (m[1] || m[3]) === '-'; const t = norm(m[2] || m[4]);
      if (t) (isNeg ? neg : pos).push(t);
    }
    return { pos, neg };
  }
  function scoreOf(v) {
    if (!terms.pos.length && !terms.neg.length) return 1;
    for (const t of terms.neg) if (v._all.includes(t)) return 0;
    let s = 0;
    for (const t of terms.pos) {
      if (!v._all.includes(t)) return 0;
      s += (v._title.includes(t) ? 10 : 0) + (v._ent.includes(t) ? 6 : 0) + (v._tldr.includes(t) ? 5 : 0) + (v._org.includes(t) ? 4 : 0) + 1;
    }
    return s + v.rating * 0.5;
  }

  /* ---------- 絞り込み ---------- */
  function facetValue(v, f) {
    switch (f) {
      case 'rate': return [String(v.rating || 0)];
      case 'topic': return v.topics || [];
      case 'org': return [v.org];
      case 'kind': return v.kind ? [v.kind] : [];
      case 'len': { const l = LEN.find(x => x.test(v.duration)); return l ? [l.id] : []; }
      case 'year': return v.published ? [v.published.slice(0, 4)] : [];
      default: return [];
    }
  }
  function passFacet(v, f) {
    const sel = state[f]; if (!sel.size) return true;
    if (f === 'st') { for (const id of sel) if (!STATUS.find(s => s.id === id).test(v)) return false; return true; }
    return facetValue(v, f).some(x => sel.has(x));
  }
  function compute() {
    terms = parseQuery(state.q);
    const all = [...terms.pos].sort((a, b) => b.length - a.length).map(reEsc);
    hlRe = all.length ? new RegExp(all.join('|'), 'gi') : null;
    const scored = [];
    for (const v of videos) { const s = scoreOf(v); if (s > 0) { v._score = s; scored.push(v); } }
    // 各ファセットの件数は「自分以外の条件」を適用した集合で数える
    const counts = {};
    for (const f of FACETS) {
      const c = counts[f.id] = {};
      for (const v of scored) {
        if (!FACETS.every(g => g.id === f.id || passFacet(v, g.id))) continue;
        if (f.id === 'st') { for (const s of STATUS) if (s.test(v) && (!f.and || [...state.st].every(id => id === s.id || STATUS.find(x => x.id === id).test(v)))) c[s.id] = (c[s.id] || 0) + 1; }
        else for (const x of facetValue(v, f.id)) c[x] = (c[x] || 0) + 1;
      }
    }
    current = scored.filter(v => FACETS.every(f => passFacet(v, f.id)));
    const sort = state.sort === 'rel' && !terms.pos.length ? 'new' : state.sort;
    const by = {
      new: (a, b) => (b.published || '').localeCompare(a.published || '') || b.rating - a.rating,
      added: (a, b) => (b.added || '').localeCompare(a.added || '') || (b.published || '').localeCompare(a.published || ''),
      rating: (a, b) => b.rating - a.rating || (b.published || '').localeCompare(a.published || ''),
      rel: (a, b) => b._score - a._score || (b.published || '').localeCompare(a.published || ''),
      short: (a, b) => (a.duration || 1e9) - (b.duration || 1e9),
      long: (a, b) => (b.duration || 0) - (a.duration || 0),
      views: (a, b) => (b.views || 0) - (a.views || 0),
    }[sort];
    current.sort(by);
    return counts;
  }
  const activeCount = () => FACETS.reduce((n, f) => n + state[f.id].size, 0);
  const optionLabel = (f, id) => f === 'st' ? STATUS.find(s => s.id === id).label : f === 'rate' ? RATE.find(r => r.id === id).label
    : f === 'topic' ? topicLabel[id] || id : f === 'kind' ? kindLabel[id] || id : f === 'len' ? LEN.find(l => l.id === id).label : f === 'year' ? id + '年' : id;

  function facetOptions(f, counts) {
    const c = counts[f.id] || {};
    let ids;
    if (f.id === 'st') ids = STATUS.map(s => s.id);
    else if (f.id === 'rate') ids = RATE.map(r => r.id).filter(id => id !== '0' || videos.some(v => !v.rating));
    else if (f.id === 'topic') ids = DB.topics.map(t => t.id).filter(id => videos.some(v => v.topics.includes(id)));
    else if (f.id === 'kind') ids = DB.kinds.map(k => k.id).filter(id => videos.some(v => v.kind === id));
    else if (f.id === 'len') ids = LEN.map(l => l.id);
    else if (f.id === 'org') { const tot = {}; videos.forEach(v => tot[v.org] = (tot[v.org] || 0) + 1); ids = Object.keys(tot).sort((a, b) => tot[b] - tot[a] || a.localeCompare(b)); }
    else { ids = [...new Set(videos.map(v => (v.published || '').slice(0, 4)).filter(Boolean))].sort().reverse(); }
    return ids.map(id => ({ id, n: c[id] || 0 }));
  }

  function renderFacets(counts) {
    const root = $('#facets'); const focusKey = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    root.innerHTML = FACETS.map(f => {
      let opts = facetOptions(f, counts); let more = '';
      if (f.limit && opts.length > f.limit) {
        const hidden = opts.slice(f.limit).filter(o => !state[f.id].has(o.id));
        if (!orgExpanded.v) { opts = opts.filter((o, i) => i < f.limit || state[f.id].has(o.id)); more = hidden.length ? `<button class="opts-more" type="button" data-more="1">ほか ${hidden.length} 件を表示</button>` : ''; }
        else more = `<button class="opts-more" type="button" data-more="0">少なく表示</button>`;
      }
      const sel = state[f.id].size ? `<span class="facet-sel">${state[f.id].size}件選択</span>` : '';
      return `<details class="facet" data-facet="${f.id}"${facetOpen[f.id] ? ' open' : ''}><summary>${esc(f.label)}${sel}</summary><div class="opts">` +
        opts.map(o => { const on = state[f.id].has(o.id);
          return `<button class="opt${!o.n && !on ? ' zero' : ''}" type="button" aria-pressed="${on}" data-f="${f.id}" data-v="${esc(o.id)}" data-key="${f.id}:${esc(o.id)}"><span>${esc(optionLabel(f.id, o.id))}</span><span class="n">${o.n}</span></button>`; }).join('') +
        more + `</div></details>`;
    }).join('');
    if (focusKey) { const el = root.querySelector(`[data-key="${CSS.escape(focusKey)}"]`); if (el) el.focus({ preventScroll: true }); }
  }

  /* ---------- 一覧 ---------- */
  function cardHTML(v) {
    const isRead = read.has(v.id), isStar = starred.has(v.id), hasMemo = !!(memos[v.id] && String(memos[v.id]).trim());
    const tags = (v.topics || []).slice(0, 2).map(t => `<button class="tag" type="button" data-topic="${esc(t)}" title="このテーマで絞り込む">${esc(topicLabel[t] || t)}</button>`).join('');
    return `<article class="card${isRead ? ' is-read' : ''}" data-id="${v.id}">
      <div class="thumb"><img src="${thumb(v.id)}" data-yt="${v.id}" alt="" loading="lazy" decoding="async" width="320" height="180">${v.rating === 3 ? '<span class="badge hot">必見</span>' : ''}${v.duration ? `<span class="dur">${fmtDur(v.duration)}</span>` : ''}</div>
      <div class="card-body">
        <div class="meta"><span class="org">${hl(v.org)}</span><span>${fmtDate(v.published)}</span>${v.kind ? `<span>${esc(kindLabel[v.kind] || '')}</span>` : ''}${hasMemo ? '<span class="memo-dot">メモあり</span>' : ''}</div>
        <h3><a href="#v=${v.id}">${hl(v.title)}</a></h3>
        ${v.tldr ? `<p class="tldr">${hl(v.tldr)}</p>` : `<p class="tldr none">要約は未作成です（${esc(v.orig)}）</p>`}
      </div>
      <div class="card-foot"><div class="tags">${tags}</div>
        <button class="act star" type="button" aria-pressed="${isStar}" aria-label="保存" title="保存 (s)">★</button>
        <button class="act read" type="button" aria-pressed="${isRead}" aria-label="既読にする" title="既読 (r)">✓</button>
      </div></article>`;
  }
  function renderGrid(append) {
    const grid = $('#grid'); grid.removeAttribute('aria-busy');
    const from = append ? grid.children.length : 0;
    const html = current.slice(from, shown).map(cardHTML).join('');
    if (append) grid.insertAdjacentHTML('beforeend', html); else grid.innerHTML = html;
    grid.classList.toggle('list', prefs.view === 'list');
    $('#more').hidden = shown >= current.length;
    // 要約本文がまだ届いていない間は、検索結果が増える可能性があるので「0件」と断定しない
    const pending = !!state.q && !detailsReady && !detailsFailed;
    $('#empty').hidden = current.length > 0 || pending;
    $('#searching').hidden = !(pending && !current.length);
    if (!append) { cursor = -1; }
  }
  function renderChips() {
    const chips = [];
    if (state.q) chips.push(`<button class="chip x" type="button" data-clear="q">検索: ${esc(state.q)}</button>`);
    for (const f of FACETS) for (const id of state[f.id]) chips.push(`<button class="chip x" type="button" data-f="${f.id}" data-v="${esc(id)}">${esc(f.label)}: ${esc(optionLabel(f.id, id))}</button>`);
    $('#activeChips').innerHTML = chips.join('');
    const n = activeCount();
    $('#clearAll').hidden = !n && !state.q;
    const fc = $('#filterCount'); fc.hidden = !n; fc.textContent = n;
  }
  function renderDigest() {
    const box = $('#digest'); const only = state.topic.size === 1 && !state.q ? [...state.topic][0] : null;
    const d = only && DB.digests && DB.digests[only];
    if (!d || !d.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = `<h3>「${esc(topicLabel[only])}」の要点 <small style="font-weight:400;color:var(--sub);font-size:12.5px">収録動画の要約から整理</small></h3><ul>` +
      d.map(it => `<li>${esc(it.text)} ${(it.ids || []).filter(id => byId.has(id)).map((id, i) => `<a class="src" href="#v=${id}" title="${esc(byId.get(id).title)}">[出典${i + 1}]</a>`).join(' ')}</li>`).join('') + '</ul>';
  }
  function renderPicks() {
    const sec = $('#picks');
    const picks = (state.q || activeCount()) ? [] : videos.filter(v => v.rating === 3 && !read.has(v.id)).slice(0, 12);
    sec.hidden = !picks.length; if (!picks.length) return;
    $('#picksRow').innerHTML = picks.map(v => `<button class="pick" type="button" data-id="${v.id}">
      <span class="thumb"><img src="${thumb(v.id)}" data-yt="${v.id}" alt="" loading="lazy" width="320" height="180">${v.duration ? `<span class="dur">${fmtDur(v.duration)}</span>` : ''}</span>
      <span class="pick-body"><span class="meta"><span class="org">${esc(v.org)}</span><span>${fmtDate(v.published)}</span></span>
      <span class="pick-title">${esc(v.title)}</span><span class="pick-why">${esc(v.why || v.tldr)}</span></span></button>`).join('');
  }
  function update(opts = {}) {
    const counts = compute();
    if (!opts.keepShown) shown = PAGE;
    renderFacets(counts); renderChips(); renderDigest(); renderGrid(false);
    if (!opts.skipPicks) renderPicks();
    const total = videos.length;
    $('#resultCount').innerHTML = (current.length === total ? `<b>${total}</b> 本` : `<b>${current.length}</b> 本 <span>/ 全${total}本</span>`) + (state.q && !detailsReady && !detailsFailed ? ' <span>・要約本文も検索中…</span>' : '');
    $('#filtersApply').textContent = `${current.length} 本を表示`;
    const sortSel = $('#sort'); sortSel.value = state.sort; sortSel.querySelector('[value="rel"]').disabled = !terms.pos.length;
    writeURL();
  }

  /* ---------- URL 状態 ---------- */
  function writeURL() {
    const p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    for (const f of FACETS) if (state[f.id].size) p.set(f.id, [...state[f.id]].join(','));
    if (state.sort !== 'new') p.set('sort', state.sort);
    const qs = p.toString();
    history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
  }
  function readURL() {
    const p = new URLSearchParams(location.search);
    state.q = p.get('q') || '';
    for (const f of FACETS) state[f.id] = new Set((p.get(f.id) || '').split(',').filter(Boolean));
    const s = p.get('sort'); if (s && $('#sort').querySelector(`[value="${CSS.escape(s)}"]`)) state.sort = s;
    // 旧ポータル互換: ?star=<id> で保存に追加（Discord 通知のリンク用）
    const star = p.get('star');
    if (star && /^[\w-]{11}$/.test(star)) {
      if (!starred.has(star)) { starred.add(star); store.set(KEY.star, [...starred]); }
      p.delete('star'); history.replaceState(null, '', location.pathname + (p.toString() ? '?' + p : '') + '#v=' + star);
      setTimeout(() => toast('保存リストに追加しました'), 400);
    }
    $('#q').value = state.q;
  }
  function clearAll() { state.q = ''; $('#q').value = ''; for (const f of FACETS) state[f.id].clear(); if (state.sort === 'rel') state.sort = 'new'; update(); }
  function toggleFacet(f, v) { const s = state[f]; s.has(v) ? s.delete(v) : s.add(v); update(); }

  /* ---------- 保存状態 ---------- */
  function setStar(id, on) { on ? starred.add(id) : starred.delete(id); store.set(KEY.star, [...starred]); syncItem(id); }
  function setRead(id, on) { on ? read.add(id) : read.delete(id); store.set(KEY.read, [...read]); syncItem(id); }
  function syncItem(id) {
    const card = $(`.card[data-id="${CSS.escape(id)}"]`);
    if (card) {
      card.classList.toggle('is-read', read.has(id));
      $('.act.star', card).setAttribute('aria-pressed', starred.has(id));
      $('.act.read', card).setAttribute('aria-pressed', read.has(id));
    }
    if (openId === id) syncDetailButtons();
    syncLibCount();
  }
  function syncLibCount() { const c = $('#libCount'); c.hidden = !starred.size; c.textContent = starred.size; }

  /* ---------- 詳細 ---------- */
  const dlg = $('#detail'); let openId = null, pushed = false, memoTimer = null, speaking = false;
  function relatedOf(v) {
    const ents = new Set((v.entities || []).map(norm));
    return videos.filter(o => o.id !== v.id && o.rating).map(o => {
      let s = (o.topics || []).filter(t => v.topics.includes(t)).length * 2 + (o.entities || []).filter(e => ents.has(norm(e))).length * 3 + (o.org === v.org ? 1 : 0) + o.rating * 0.4;
      return [s, o];
    }).filter(x => x[0] >= 3).sort((a, b) => b[0] - a[0]).slice(0, 4).map(x => x[1]);
  }
  function renderDetail(v) {
    const captions = { manual: '公式字幕', auto: '自動生成字幕' }[(v.captions || '').split('/')[1]] || '';
    const basis = v.basis === 'transcript' ? `この要約は YouTube の${captions || '字幕'}をもとに AI が作成しました。` : v.basis === 'description' ? 'この動画は字幕が取得できなかったため、公式の概要欄をもとに AI が要約しました（内容は限定的です）。' : '';
    const rateLabel = { 3: '必見', 2: '標準', 1: '短尺・軽め' }[v.rating];
    const rel = relatedOf(v);
    $('#dBody').innerHTML = `
      <div class="player" id="player"><img src="${thumb(v.id, 'hqdefault')}" alt="" width="480" height="360"><button class="player-btn" type="button" data-play="0" aria-label="動画を再生"></button></div>
      <div class="d-meta"><b>${esc(v.org)}</b>${v.channel && v.channel !== v.org ? `<span>${esc(v.channel)}</span>` : ''}<span>公開 ${fmtDate(v.published)}</span>${v.duration ? `<span>長さ ${fmtLen(v.duration)}</span>` : ''}${v.views != null ? `<span>再生 ${fmtViews(v.views)}</span>` : ''}${v.kind ? `<span>${esc(kindLabel[v.kind])}</span>` : ''}</div>
      <h2 class="d-title" id="dTitle">${esc(v.title)}</h2>
      ${v.orig && v.orig !== v.title ? `<p class="d-orig" lang="en">原題: ${esc(v.orig)}</p>` : ''}
      ${v.tldr ? `<p class="d-tldr">${esc(v.tldr)}</p>` : `<div class="nosum">この動画の要約はまだありません（字幕が取得できませんでした）。下のボタンから YouTube でご覧ください。</div>`}
      ${rateLabel ? `<p class="d-rate"><span class="lv r${v.rating}">おすすめ度: ${rateLabel}</span>${v.why ? `<span>${esc(v.why)}</span>` : ''}</p>` : ''}
      ${v.summary ? `<p class="d-rate d-time">要約を読む 約${readMin(v)}分 ／ 動画を見る ${fmtLen(v.duration)}${v.audience ? `　・　向いている人: ${esc(v.audience)}` : ''}</p>` : ''}
      <div class="d-tools">
        <a class="btn primary" href="${ytUrl(v.id)}" target="_blank" rel="noopener">YouTube で開く</a>
        ${v.summary ? '<button class="btn" type="button" id="dSpeak">読み上げ</button>' : ''}
        <button class="btn" type="button" id="dCopy">Markdown でコピー</button>
      </div>
      ${!detailsReady && v.rating ? `<div class="nosum" id="dWait" role="status">${detailsFailed ? '要約の本文を読み込めませんでした。 <button class="btn" type="button" id="dRetry">再試行</button>' : '要約の本文を読み込み中…'}</div>` : ''}
      ${v.summary ? `<section class="d-sec"><h3>要約</h3><p>${esc(v.summary)}</p></section>` : ''}
      ${v.points && v.points.length ? `<section class="d-sec"><h3>要点</h3><ol class="d-points">${v.points.map(p => `<li>${esc(p)}</li>`).join('')}</ol></section>` : ''}
      ${v.moments && v.moments.length ? `<section class="d-sec"><h3>見どころ（押すとその位置から再生）</h3><div class="moments">${v.moments.map(m => `<button class="moment" type="button" data-play="${m[0]}"><span class="t">${fmtDur(m[0]) || '0:00'}</span><span>${esc(m[1])}</span></button>`).join('')}</div></section>` : ''}
      ${v.chapters && v.chapters.length ? `<section class="d-sec"><details class="chapters"><summary>公式チャプター（${v.chapters.length}）を表示</summary><div class="moments" lang="en">${v.chapters.map(m => `<button class="moment" type="button" data-play="${m[0]}"><span class="t">${fmtDur(m[0]) || '0:00'}</span><span>${esc(m[1])}</span></button>`).join('')}</div></details></section>` : ''}
      <section class="d-sec"><h3>自分用メモ</h3><textarea class="memo" id="dMemo" placeholder="気づき・あとで試すことなど（この端末に自動保存）" aria-label="自分用メモ">${esc(memos[v.id] || '')}</textarea><p class="memo-state" id="dMemoState" aria-live="polite"></p></section>
      ${v.entities && v.entities.length ? `<section class="d-sec"><h3>キーワード</h3><div class="tags">${v.entities.map(e => `<button class="chip" type="button" data-search="${esc(e)}">${esc(e)}</button>`).join('')}${(v.topics || []).map(t => `<button class="chip" type="button" data-topic="${esc(t)}">${esc(topicLabel[t] || t)}</button>`).join('')}</div></section>` : ''}
      ${rel.length ? `<section class="d-sec"><h3>関連する動画</h3><div class="related">${rel.map(o => `<button class="rel" type="button" data-id="${o.id}"><img src="${thumb(o.id)}" data-yt="${o.id}" alt="" loading="lazy" width="104" height="58"><span>${esc(o.title)}</span></button>`).join('')}</div></section>` : ''}
      ${basis ? `<p class="basis">${basis}誤りを含む場合があります。</p>` : ''}`;
    const i = current.findIndex(x => x.id === v.id);
    $('#dPos').textContent = i >= 0 ? `${i + 1} / ${current.length}` : '';
    $('#dPrev').disabled = i <= 0; $('#dNext').disabled = i < 0 || i >= current.length - 1;
    syncDetailButtons();
    $('#dBody').scrollTop = 0;
    document.title = v.title + ' — AI動画ノート';
  }
  function syncDetailButtons() {
    if (!openId) return;
    const s = starred.has(openId), r = read.has(openId);
    $('#dStar').setAttribute('aria-pressed', s); $('#dStar .lbl').textContent = s ? '保存済み' : '保存';
    $('#dRead').setAttribute('aria-pressed', r); $('#dRead .lbl').textContent = r ? '既読' : '既読にする';
  }
  function showDetail(id) {
    const v = byId.get(id); if (!v) { toast('この動画は見つかりませんでした'); return false; }
    stopSpeak(); flushMemo(); openId = id; renderDetail(v);
    if (!dlg.open) dlg.showModal();
    $('#dBody').focus({ preventScroll: true });
    return true;
  }
  function openDetail(id) {
    if (openId && dlg.open) { history.replaceState(history.state, '', location.pathname + location.search + '#v=' + id); showDetail(id); }
    else { pushed = true; location.hash = 'v=' + id; }
  }
  function closeDetail() {
    if (!dlg.open) return;
    if (pushed) { pushed = false; history.back(); } else { history.replaceState(null, '', location.pathname + location.search); onHash(); }
  }
  function onHash() {
    const m = location.hash.match(/^#v=([\w-]{11})$/);
    if (m) { if (!showDetail(m[1])) history.replaceState(null, '', location.pathname + location.search); }
    else if (dlg.open) { stopSpeak(); flushMemo(); stopPlayer(); const id = openId; openId = null; dlg.close(); document.title = 'AI動画ノート — AI公式動画・対談の日本語要約'; const card = id && $(`.card[data-id="${CSS.escape(id)}"] h3 a`); if (card) card.focus({ preventScroll: true }); }
  }
  function step(d) {
    const i = current.findIndex(x => x.id === openId); const n = current[i + d];
    if (i >= 0 && n) { if (i + d >= shown) { shown += PAGE; renderGrid(true); } openDetail(n.id); }
  }
  // 閉じたあとも裏で再生が続かないよう、プレーヤー（iframe）を取り除く
  function stopPlayer() { const pl = $('#player'); if (pl && pl.querySelector('iframe')) pl.innerHTML = ''; }
  function playAt(t) {
    const v = byId.get(openId); if (!v) return;
    const p = $('#player');
    p.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&start=${t | 0}&rel=0&playsinline=1" title="${esc(v.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
    p.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function flushMemo() {
    if (!memoTimer) return; clearTimeout(memoTimer); memoTimer = null;
    const ta = $('#dMemo'); if (!ta || !openId) return;
    const val = ta.value.trim(); if (val) memos[openId] = ta.value; else delete memos[openId];
    if (store.set(KEY.memo, memos)) { const st = $('#dMemoState'); if (st) st.textContent = '保存しました'; }
  }
  function mdOf(v) {
    const L = [`## ${v.title}`, '', `- 発信元: ${v.org}${v.published ? ' ／ 公開: ' + v.published : ''}${v.duration ? ' ／ 長さ: ' + fmtLen(v.duration) : ''}`, `- 動画: ${ytUrl(v.id)}`, `- ノート: ${SITE}#v=${v.id}`];
    if (v.tldr) L.push('', `> ${v.tldr}`);
    if (v.summary) L.push('', v.summary);
    if (v.points && v.points.length) L.push('', ...v.points.map(p => `- ${p}`));
    if (v.moments && v.moments.length) L.push('', '見どころ:', ...v.moments.map(m => `- [${fmtDur(m[0]) || '0:00'}](${ytUrl(v.id, m[0])}) ${m[1]}`));
    const memo = memos[v.id]; if (memo && String(memo).trim()) L.push('', '**メモ**', '', String(memo).trim());
    return L.join('\n');
  }
  function stopSpeak() { if (speaking && 'speechSynthesis' in window) speechSynthesis.cancel(); speaking = false; const b = $('#dSpeak'); if (b) b.textContent = '読み上げ'; }
  function toggleSpeak() {
    if (!('speechSynthesis' in window)) { toast('この端末・ブラウザは読み上げに対応していません'); return; }
    if (speaking) { stopSpeak(); return; }
    const v = byId.get(openId); if (!v) return;
    const u = new SpeechSynthesisUtterance([v.title, v.tldr, v.summary, (v.points || []).length ? '要点。' + v.points.join('。') : ''].filter(Boolean).join('。'));
    u.lang = 'ja-JP'; u.rate = prefs.ttsRate || 1.1;
    const voice = speechSynthesis.getVoices().find(x => x.lang && x.lang.toLowerCase().replace('_', '-').startsWith('ja'));
    if (voice) u.voice = voice;
    u.onend = u.onerror = () => { speaking = false; const b = $('#dSpeak'); if (b) b.textContent = '読み上げ'; };
    speechSynthesis.cancel(); speechSynthesis.speak(u); speaking = true; $('#dSpeak').textContent = '読み上げを停止';
  }

  /* ---------- マイリスト ---------- */
  function openLibrary() {
    const memoN = Object.values(memos).filter(m => m && String(m).trim()).length;
    $('#libStats').innerHTML = `<div><b>${starred.size}</b>保存</div><div><b>${read.size}</b>既読</div><div><b>${memoN}</b>メモ</div>`;
    $('#library').showModal();
  }
  function libFilter(ids) { for (const f of FACETS) state[f.id].clear(); state.q = ''; $('#q').value = ''; ids.forEach(id => state.st.add(id)); $('#library').close(); update(); $('#results').scrollIntoView(); }
  function exportMd() {
    const list = videos.filter(v => starred.has(v.id));
    if (!list.length) { toast('保存した動画がまだありません'); return; }
    whenDetails(() => copyText(`# AI動画ノート 保存リスト（${new Date().toISOString().slice(0, 10)}）\n\n` + list.map(mdOf).join('\n\n---\n\n') + '\n', `${list.length} 本分を Markdown でコピーしました`));
  }
  function backup() {
    const blob = new Blob([JSON.stringify({ app: 'ai-video-notes', version: 1, exportedAt: new Date().toISOString(), starred: [...starred], read: [...read], memos }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ai-video-notes-backup-${new Date().toISOString().slice(0, 10)}.json`;
    $('#library').appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast('バックアップを保存しました');
  }
  async function restore(file) {
    try {
      const d = JSON.parse(await file.text());
      const ok = x => typeof x === 'string' && /^[\w-]{11}$/.test(x);
      (Array.isArray(d.starred) ? d.starred : []).filter(ok).forEach(x => starred.add(x));
      (Array.isArray(d.read) ? d.read : []).filter(ok).forEach(x => read.add(x));
      if (d.memos && typeof d.memos === 'object') for (const [k, val] of Object.entries(d.memos)) if (ok(k) && typeof val === 'string' && val.trim() && !(memos[k] && String(memos[k]).trim())) memos[k] = val;
      store.set(KEY.star, [...starred]); store.set(KEY.read, [...read]); store.set(KEY.memo, memos);
      syncLibCount(); update(); openLibrary(); toast('バックアップを復元しました');
    } catch (e) { toast('復元できませんでした（ファイル形式を確認してください）'); }
  }

  /* ---------- テーマ ---------- */
  function effectiveTheme() { return prefs.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); }
  function toggleTheme() { prefs.theme = effectiveTheme() === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = prefs.theme; savePrefs(); toast(prefs.theme === 'dark' ? 'ダーク表示にしました' : 'ライト表示にしました'); }

  /* ---------- モバイルの絞り込みシート ---------- */
  const filtersEl = $('#filters');
  function openFilters() { filtersEl.classList.add('open'); document.body.classList.add('sheet-open'); $('#filtersClose').focus(); }
  function closeFilters() { if (!filtersEl.classList.contains('open')) return; filtersEl.classList.remove('open'); document.body.classList.remove('sheet-open'); $('#btnFilters').focus(); }

  /* ---------- イベント ---------- */
  function setCursor(i) {
    const cards = $$('#grid .card'); if (!cards.length) return;
    cursor = Math.max(0, Math.min(cards.length - 1, i));
    cards.forEach((c, n) => c.classList.toggle('cursor', n === cursor));
    cards[cursor].scrollIntoView({ block: 'nearest' });
    if (cursor >= cards.length - 2 && shown < current.length) { shown += PAGE; renderGrid(true); $$('#grid .card')[cursor].classList.add('cursor'); }
  }
  function bind() {
    let qTimer;
    $('#q').addEventListener('input', e => { clearTimeout(qTimer); qTimer = setTimeout(() => { state.q = e.target.value.trim(); if (state.q && state.sort === 'new') state.sort = 'rel'; if (!state.q && state.sort === 'rel') state.sort = 'new'; update(); }, 140); });
    $('#searchForm').addEventListener('submit', e => { e.preventDefault(); $('#q').blur(); $('#results').scrollIntoView({ behavior: 'smooth' }); });
    $('#sort').addEventListener('change', e => { state.sort = e.target.value; update(); });
    const setView = v => { prefs.view = v; savePrefs(); $('#viewGrid').setAttribute('aria-pressed', v === 'grid'); $('#viewList').setAttribute('aria-pressed', v === 'list'); $('#grid').classList.toggle('list', v === 'list'); };
    $('#viewGrid').addEventListener('click', () => setView('grid')); $('#viewList').addEventListener('click', () => setView('list')); setView(prefs.view === 'list' ? 'list' : 'grid');

    $('#facets').addEventListener('click', e => {
      const o = e.target.closest('.opt'); if (o) { toggleFacet(o.dataset.f, o.dataset.v); return; }
      const m = e.target.closest('[data-more]'); if (m) { orgExpanded.v = m.dataset.more === '1'; update({ keepShown: true }); }
    });
    $('#facets').addEventListener('toggle', e => { const d = e.target.closest && e.target.closest('.facet'); if (d) facetOpen[d.dataset.facet] = d.open; }, true);
    $('#activeChips').addEventListener('click', e => { const c = e.target.closest('.chip'); if (!c) return; if (c.dataset.clear) { state.q = ''; $('#q').value = ''; if (state.sort === 'rel') state.sort = 'new'; update(); } else toggleFacet(c.dataset.f, c.dataset.v); });
    $('#clearAll').addEventListener('click', clearAll); $('#emptyClear').addEventListener('click', clearAll);
    $('#btnMore').addEventListener('click', () => { shown += PAGE; renderGrid(true); });
    if ('IntersectionObserver' in window) new IntersectionObserver(es => { if (es[0].isIntersecting && shown < current.length) { shown += PAGE; renderGrid(true); } }, { rootMargin: '600px' }).observe($('#more'));

    $('#grid').addEventListener('click', e => {
      const card = e.target.closest('.card'); if (!card) return; const id = card.dataset.id;
      if (e.target.closest('.act.star')) { setStar(id, !starred.has(id)); toast(starred.has(id) ? '保存しました' : '保存を解除しました'); return; }
      if (e.target.closest('.act.read')) { setRead(id, !read.has(id)); return; }
      const tag = e.target.closest('.tag'); if (tag) { state.topic.clear(); state.topic.add(tag.dataset.topic); update(); $('#results').scrollIntoView(); return; }
      const a = e.target.closest('h3 a'); if (a) { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); openDetail(id); }
    });
    $('#picksRow').addEventListener('click', e => { const p = e.target.closest('.pick'); if (p) openDetail(p.dataset.id); });
    $('#picksAll').addEventListener('click', () => { state.rate.clear(); state.rate.add('3'); update(); $('#results').scrollIntoView({ behavior: 'smooth' }); });
    $('#presets').addEventListener('click', e => {
      const b = e.target.closest('[data-preset]'); if (!b) return;
      const p = new URLSearchParams(b.dataset.preset);
      state.q = ''; $('#q').value = ''; if (state.sort === 'rel') state.sort = 'new';
      for (const f of FACETS) state[f.id] = new Set((p.get(f.id) || '').split(',').filter(Boolean));
      update(); $('#results').scrollIntoView({ behavior: 'smooth' });
    });
    $('#digest').addEventListener('click', e => { const a = e.target.closest('a[href^="#v="]'); if (a) { e.preventDefault(); openDetail(a.getAttribute('href').slice(3)); } });

    // 詳細
    $('#dClose').addEventListener('click', closeDetail);
    $('#dPrev').addEventListener('click', () => step(-1)); $('#dNext').addEventListener('click', () => step(1));
    $('#dStar').addEventListener('click', () => setStar(openId, !starred.has(openId)));
    $('#dRead').addEventListener('click', () => setRead(openId, !read.has(openId)));
    $('#dShare').addEventListener('click', () => {
      const v = byId.get(openId); const url = `${SITE}#v=${v.id}`;
      if (navigator.share) navigator.share({ title: v.title, text: v.tldr || v.title, url }).catch(() => {}); else copyText(url, 'リンクをコピーしました');
    });
    dlg.addEventListener('cancel', e => { e.preventDefault(); closeDetail(); });
    dlg.addEventListener('click', e => { if (e.target === dlg) closeDetail(); });
    // ブラウザ側の操作で閉じられた場合も URL と状態をそろえる
    dlg.addEventListener('close', () => {
      stopPlayer();
      if (!openId) return; stopSpeak(); flushMemo(); openId = null; pushed = false; if (location.hash) history.replaceState(null, '', location.pathname + location.search); document.title = 'AI動画ノート — AI公式動画・対談の日本語要約'; });
    $('#dBody').addEventListener('click', e => {
      const pl = e.target.closest('[data-play]'); if (pl) { playAt(+pl.dataset.play); return; }
      const rel = e.target.closest('.rel'); if (rel) { openDetail(rel.dataset.id); return; }
      const sr = e.target.closest('[data-search]'); if (sr) { closeDetail(); for (const f of FACETS) state[f.id].clear(); state.q = '"' + sr.dataset.search + '"'; $('#q').value = state.q; state.sort = 'rel'; update(); return; }
      const tp = e.target.closest('[data-topic]'); if (tp) { closeDetail(); for (const f of FACETS) state[f.id].clear(); state.q = ''; $('#q').value = ''; state.topic.add(tp.dataset.topic); update(); return; }
      if (e.target.id === 'dSpeak') toggleSpeak();
      if (e.target.id === 'dRetry') loadDetails();
      if (e.target.id === 'dCopy') { const id = openId; whenDetails(() => copyText(mdOf(byId.get(id)) + '\n', 'Markdown でコピーしました')); }
    });
    $('#dBody').addEventListener('input', e => { if (e.target.id !== 'dMemo') return; $('#dMemoState').textContent = '入力中…'; clearTimeout(memoTimer); memoTimer = setTimeout(() => { flushMemo(); syncItem(openId); }, 600); });
    window.addEventListener('hashchange', onHash);
    window.addEventListener('pagehide', flushMemo);

    // ヘッダー・モーダル
    $('#btnLibrary').addEventListener('click', openLibrary);
    $('#btnHelp').addEventListener('click', () => $('#help').showModal());
    $('#btnTheme').addEventListener('click', toggleTheme);
    $$('dialog.modal').forEach(d => { d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); }); });
    $('#libShowSaved').addEventListener('click', () => libFilter(['saved']));
    $('#libShowQueue').addEventListener('click', () => libFilter(['saved', 'unread']));
    $('#libShowMemo').addEventListener('click', () => libFilter(['memo']));
    $('#libCopyMd').addEventListener('click', exportMd); $('#libBackup').addEventListener('click', backup);
    $('#libRestore').addEventListener('change', e => { if (e.target.files[0]) restore(e.target.files[0]); e.target.value = ''; });
    $('#howtoClose').addEventListener('click', () => { prefs.howto = false; savePrefs(); $('#howto').hidden = true; });
    $('#btnFilters').addEventListener('click', openFilters); $('#filtersClose').addEventListener('click', closeFilters); $('#filtersApply').addEventListener('click', closeFilters);
    document.body.addEventListener('click', e => { if (e.target === document.body) closeFilters(); });

    // サムネイルが無い場合（YouTube は 120px の代替画像を返す）は別サイズへ切り替え
    document.addEventListener('load', e => { const img = e.target; if (img.tagName === 'IMG' && img.dataset.yt && img.naturalWidth && img.naturalWidth <= 120 && !img.dataset.fb) { img.dataset.fb = '1'; img.src = thumb(img.dataset.yt, 'hqdefault'); } }, true);

    document.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if (e.key === 'Escape') { if (filtersEl.classList.contains('open')) closeFilters(); else if (typing && e.target.id === 'q') e.target.blur(); return; }
      if (typing) return;
      const modal = document.querySelector('dialog.modal[open]'); if (modal) return;
      if (e.key === '/') { e.preventDefault(); if (dlg.open) closeDetail(); $('#q').focus(); $('#q').select(); return; }
      if (e.key === '?') { $('#help').showModal(); return; }
      if (dlg.open) {
        if (e.key === 'j' || e.key === 'ArrowRight') step(1); else if (e.key === 'k' || e.key === 'ArrowLeft') step(-1);
        else if (e.key === 's') setStar(openId, !starred.has(openId)); else if (e.key === 'r') setRead(openId, !read.has(openId));
        return;
      }
      const cards = $$('#grid .card');
      if (e.key === 'j') setCursor(cursor + 1); else if (e.key === 'k') setCursor(cursor - 1);
      else if (cursor >= 0 && cards[cursor]) {
        const id = cards[cursor].dataset.id;
        if (e.key === 'Enter') openDetail(id); else if (e.key === 's') setStar(id, !starred.has(id)); else if (e.key === 'r') setRead(id, !read.has(id));
      }
    });
  }

  /* ---------- 起動 ---------- */
  // 検索用の文字列。要約本文（details.json）が届く前は題名・ひとこと要約・キーワードだけで作り、届いたら作り直す
  function indexVideo(v) {
    v._title = norm(v.title + ' ' + v.orig); v._tldr = norm(v.tldr); v._ent = norm((v.entities || []).join(' ')); v._org = norm(v.org + ' ' + v.channel);
    v._all = [v._title, v._tldr, v._ent, v._org, norm(v.summary), norm((v.points || []).join(' ')), norm((v.moments || []).map(m => m[1]).join(' ')), norm(v.topics.map(t => topicLabel[t]).join(' ')), norm(kindLabel[v.kind] || '')].join('\n');
  }
  // 要約本文・要点・見どころ・チャプターは一覧より重いので、一覧を表示したあとに別ファイルで読み込む
  let detailsReady = false, detailsFailed = false, detailsP = null;
  function loadDetails() {
    detailsFailed = false; const w = $('#dWait'); if (w) w.textContent = '要約の本文を読み込み中…';
    detailsP = fetch('data/details.json', { cache: 'no-cache' }).then(res => { if (!res.ok) throw new Error(res.status); return res.json(); }).then(d => {
      for (const v of videos) { const x = d[v.id]; if (x) { Object.assign(v, x); indexVideo(v); } }
      detailsReady = true;
      if (state.q) update({ keepShown: true, skipPicks: true });
      refreshDetail();
    }).catch(() => { detailsFailed = true; if (state.q) update({ keepShown: true, skipPicks: true }); refreshDetail(); });
    return detailsP;
  }
  function whenDetails(fn) {
    if (detailsReady) { fn(); return; }
    if (detailsFailed || !detailsP) loadDetails();
    detailsP.then(() => { if (detailsReady) fn(); else toast('要約の本文を読み込めませんでした。通信状況を確認してください'); });
  }
  // 開いている詳細を、プレーヤーの再生とスクロール位置を保ったまま描き直す
  function refreshDetail() {
    if (!openId || !dlg.open) return;
    const v = byId.get(openId); if (!v) return;
    flushMemo();
    const body = $('#dBody'), top = body.scrollTop, old = $('#player'), playing = old && old.querySelector('iframe') ? old : null;
    const focusMemo = document.activeElement && document.activeElement.id === 'dMemo';
    renderDetail(v);
    if (playing) $('#player').replaceWith(playing);
    body.scrollTop = top;
    if (focusMemo) { const ta = $('#dMemo'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
  function prepare(data) {
    DB = data; videos = data.videos || [];
    DB.topics.forEach(t => topicLabel[t.id] = t.label); DB.kinds.forEach(k => kindLabel[k.id] = k.label);
    for (const v of videos) {
      v.topics = v.topics || []; v.rating = v.rating || 0;
      indexVideo(v);
      byId.set(v.id, v);
    }
    const secs = videos.reduce((n, v) => n + (v.duration || 0), 0), must = videos.filter(v => v.rating === 3).length, withSum = videos.filter(v => v.rating).length, noCap = videos.filter(v => v.rating && v.basis === 'description').length;
    const dates = videos.map(v => v.published).filter(Boolean).sort();
    $('#introStats').innerHTML = `<b>${videos.length}</b> 本・合計 <b>約${Math.round(secs / 3600)}時間</b> 分の動画を収録。うち <b>${withSum}</b> 本に日本語要約（字幕から <b>${withSum - noCap}</b> 本・概要欄から ${noCap} 本）、<b>${must}</b> 本が「必見」。`;
    $('#footData').textContent = `収録: ${videos.length} 本（公開日 ${fmtDate(dates[0])} 〜 ${fmtDate(dates[dates.length - 1])}）／ 動画の収集は ${fmtDate(DB.collected_until)} まで ／ 要約データ更新: ${fmtDate((DB.generated || '').slice(0, 10))}`;
    $('#howto').hidden = !prefs.howto;
  }
  async function init() {
    bind(); syncLibCount();
    try {
      const res = await fetch('data/videos.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      prepare(await res.json());
    } catch (e) {
      $('#introStats').textContent = '';
      $('#grid').innerHTML = '<div class="empty"><p><b>データを読み込めませんでした。</b></p><p>通信状況を確認して、ページを再読み込みしてください。</p><button class="btn primary" type="button" onclick="location.reload()">再読み込み</button></div>';
      return;
    }
    readURL(); update(); onHash();
    loadDetails();
  }
  init();
})();
