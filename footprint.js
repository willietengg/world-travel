// Footprint：去过的国家、自动按地点分类、整理照片页、分享卡片
// 在 Mac app 里照片和视频存在 app 里（fp = 跟 app 说话的函数）；网页版只有「去过的国家」和「分享卡片」。

export const TOTAL_COUNTRIES = 195;

export function initFootprint(ctx) {
  const {
    t, getLang, fp, store, countries, byKey, a3ToCountry, places, cname, cityName, toCityRec,
    countryAt, citiesOfCountry, toast, refreshCounts, getCounts, openAlbum, getAlbum, openLightboxRec, drawBase,
  } = ctx;
  const $ = (s) => document.querySelector(s);
  const zh = () => getLang() === 'zh';
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

  // ───── 设定：去过的国家 ─────
  const profile = { visited: [], onboarded: false };
  async function loadProfile() {
    try {
      const p = fp ? await fp('profile') : JSON.parse(localStorage.getItem('fp-profile') || '{}');
      if (Array.isArray(p.visited)) profile.visited = p.visited;
      profile.onboarded = !!p.onboarded;
    } catch {}
  }
  function saveProfile() {
    const patch = { visited: profile.visited, onboarded: profile.onboarded };
    if (fp) fp('setProfile', { patch });
    else try { localStorage.setItem('fp-profile', JSON.stringify(patch)); } catch {}
  }
  // 去过 = 自己打勾的 + 有照片的
  function visitedSet() {
    const s = new Set(profile.visited.filter((k) => byKey.has(k)));
    for (const k of getCounts().keys()) s.add(k);
    return s;
  }

  // ───── 照片的地点：GPS → 国家、最近的城市（不用上网）─────
  function distKm(lon1, lat1, lon2, lat2) {
    const r = Math.PI / 180;
    const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  function placeOf(lat, lon) {
    let c = countryAt(lon, lat);
    let near = null, nd = Infinity, big = null, bd = Infinity;
    for (const x of places.cities) {
      if (Math.abs(x[3] - lat) > 1.2) continue;
      const d = distKm(lon, lat, x[2], x[3]);
      if (d < nd) { nd = d; near = x; }
      if (x[4] >= 200000 && d < bd) { bd = d; big = x; }
    }
    if (!c && near && nd < 60) c = a3ToCountry.get(near[6]) || null; // 海边、小岛：用最近的城市决定国家
    let city = nd <= 35 ? near : bd <= 100 ? big : null; // 近的城市；附近没有就找 100 公里内的大城市
    if (city && c && a3ToCountry.get(city[6]) !== c) city = null; // 不要跨国界
    return { country: c, city: city ? toCityRec(city) : null };
  }
  const cityField = (city) => (city ? { id: city.id, en: city.en, zh: city.zh, lon: city.lon, lat: city.lat } : null);

  // 新加进来的照片：有 GPS 就自动放好；target = 在某个国家 / 城市里按「加照片」
  async function autoSort(recs, target = null) {
    const groups = new Map();
    for (const r of recs) {
      const p = r.lat != null && r.lon != null ? placeOf(r.lat, r.lon) : { country: null, city: null };
      let c = p.country, city = p.city, auto = !!c;
      if (target && (!c || c === target.c)) {
        c = target.c;
        city = target.city || city;
        auto = false;
      }
      const patch = c
        ? { country: c.key, countryName: c.info.en, city: cityField(city), placeAuto: auto }
        : { country: null, countryName: null, city: null, placeAuto: false };
      const k = JSON.stringify(patch);
      if (!groups.has(k)) groups.set(k, { patch, ids: [] });
      groups.get(k).ids.push(r.id);
    }
    for (const { patch, ids } of groups.values()) await store.update(ids, patch);
  }

  // ───── 加照片 / 视频（Mac app）─────
  let importTarget = null;
  async function importPick(target = null) {
    importTarget = target;
    const r = await fp('pick');
    await afterImport(r, target);
  }
  window.fpImportStarted = () => toast(t('importing'));
  window.fpProgress = (done, total) => { if (total > 3 && done < total) toast(t('importingN', { d: done, n: total })); };
  window.fpImported = (r) => afterImport(r, null);
  async function afterImport(r, target) {
    importTarget = null;
    const added = r?.added || [];
    if (!added.length) {
      if (r?.skipped) toast(t('allSkipped', { n: r.skipped }));
      return;
    }
    store.add(added);
    await autoSort(added, target);
    const others = added.filter((x) => !x.country).length;
    toast(others ? t('importedOthers', { n: added.length, o: others }) : t('imported', { n: added.length }));
    await refreshCounts();
    if (target) openAlbum(target.c, { keepMode: true });
    else openSorter({ justAdded: added.map((x) => x.id) });
  }

  // ───── 整理页：按月份、地点筛选，打勾，放到国家 / 城市 ─────
  const sorter = { open: false, sel: new Set(), justAdded: [], last: null, place: 'all', month: 'all', country: null, city: null };
  const monthKey = (r) => {
    if (!r.taken) return 'none';
    const d = new Date(r.taken);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  const monthLabel = (k) => {
    if (k === 'none') return t('noDate');
    const [y, m] = k.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(zh() ? 'zh-CN' : 'en-GB', { year: 'numeric', month: zh() ? 'long' : 'short' });
  };
  const placeLabel = (r) => {
    if (!r.country) return t('others');
    const c = byKey.get(r.country);
    return r.city ? cityName(r.city) : c ? cname(c) : r.countryName || '';
  };

  // 按地点筛选（月份另外筛）
  function placeItems() {
    const all = store.all;
    if (sorter.place === 'others') return all.filter((r) => !r.country);
    if (sorter.place === 'new') { const s = new Set(sorter.justAdded); return all.filter((r) => s.has(r.id)); }
    if (sorter.place !== 'all') return all.filter((r) => r.country === sorter.place);
    return all;
  }
  function sorterItems() {
    let list = placeItems();
    if (sorter.month !== 'all') list = list.filter((r) => monthKey(r) === sorter.month);
    return [...list].sort((a, b) => (a.taken || 0) - (b.taken || 0) || a.addedAt - b.addedAt);
  }

  function renderFilters() {
    const all = store.all;
    const others = all.filter((r) => !r.country).length;
    const byC = new Map();
    for (const r of all) if (r.country) byC.set(r.country, (byC.get(r.country) || 0) + 1);
    const opts = [['all', `${t('allPlaces')} (${all.length})`]];
    if (sorter.justAdded.length) opts.push(['new', `${t('justAdded')} (${sorter.justAdded.length})`]);
    opts.push(['others', `${t('others')} (${others})`]);
    [...byC].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => { const c = byKey.get(k); opts.push([k, `${c ? cname(c) : k} (${n})`]); });
    if (!opts.some((o) => o[0] === sorter.place)) sorter.place = 'all';
    $('#sfPlace').innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}"${v === sorter.place ? ' selected' : ''}>${esc(l)}</option>`).join('');

    // 月份：只列出这个地点有的月份，新的在前面
    const months = new Map();
    for (const r of placeItems()) { const k = monthKey(r); months.set(k, (months.get(k) || 0) + 1); }
    if (!months.has(sorter.month)) sorter.month = 'all';
    const keys = [...months.keys()].sort((a, b) => (a === 'none' ? 1 : b === 'none' ? -1 : b.localeCompare(a)));
    const mo = [['all', t('allMonths')], ...keys.map((k) => [k, `${monthLabel(k)} (${months.get(k)})`])];
    $('#sfMonth').innerHTML = mo.map(([v, l]) => `<option value="${esc(v)}"${v === sorter.month ? ' selected' : ''}>${esc(l)}</option>`).join('');
  }

  function renderGrid() {
    const list = sorterItems();
    const grid = $('#sorterGrid');
    if (!list.length) {
      grid.innerHTML = `<div class="sorter-empty">${esc(store.all.length ? t('sortNone') : t('sortEmpty'))}</div>`;
    } else {
      let html = '', cur = null;
      for (const r of list) {
        const mk = monthKey(r);
        if (mk !== cur) { cur = mk; html += `<div class="month">${esc(monthLabel(mk))}</div>`; }
        const sel = sorter.sel.has(r.id) ? ' sel' : '';
        const day = r.taken ? new Date(r.taken).toLocaleDateString(zh() ? 'zh-CN' : 'en-GB', { day: 'numeric', month: 'short' }) : '';
        html += `<div class="tile${sel}${r.country ? '' : ' other'}" data-id="${esc(r.id)}"><img loading="lazy" src="thumbs/${esc(r.id)}.jpg" alt=""><span class="tick">✓</span><span class="tag">${esc(placeLabel(r))}${day ? ' · ' + esc(day) : ''}</span></div>`;
      }
      grid.innerHTML = html;
    }
    $('#sfAll').checked = list.length > 0 && list.every((r) => sorter.sel.has(r.id));
    renderBar();
  }

  function renderBar() {
    const n = sorter.sel.size;
    $('#sorterBar').classList.toggle('hidden', n === 0);
    $('#sbCount').textContent = t('nSelected', { n });
    $('#sbApply').disabled = !sorter.country;
    $('#sorterCount').textContent = t('nMemories', { n: store.all.length });
  }

  function openSorter({ justAdded = null } = {}) {
    if (!fp) return;
    sorter.open = true;
    if (justAdded) { sorter.justAdded = justAdded; sorter.place = 'new'; sorter.month = 'all'; sorter.sel = new Set(justAdded.filter((id) => !store.all.find((r) => r.id === id)?.country)); }
    else if (sorter.place === 'new' && !sorter.justAdded.length) sorter.place = 'all';
    $('#sorter').classList.remove('hidden');
    renderFilters();
    renderGrid();
  }
  function closeSorter() {
    sorter.open = false;
    $('#sorter').classList.add('hidden');
    hideSugg();
  }

  $('#sorterClose').onclick = closeSorter;
  $('#sorter').addEventListener('click', (e) => { if (e.target.id === 'sorter') closeSorter(); });
  $('#sfPlace').onchange = (e) => { sorter.place = e.target.value; sorter.month = 'all'; renderFilters(); renderGrid(); };
  $('#sfMonth').onchange = (e) => { sorter.month = e.target.value; renderGrid(); };
  $('#sfAll').onchange = (e) => {
    const list = sorterItems();
    if (e.target.checked) list.forEach((r) => sorter.sel.add(r.id));
    else list.forEach((r) => sorter.sel.delete(r.id));
    renderGrid();
  };
  $('#sorterGrid').addEventListener('click', (e) => {
    const tile = e.target.closest('.tile');
    if (!tile) return;
    const id = tile.dataset.id;
    if (e.shiftKey && sorter.last) {  // shift：一次选一段
      const ids = sorterItems().map((r) => r.id);
      const a = ids.indexOf(sorter.last), b = ids.indexOf(id);
      if (a >= 0 && b >= 0) for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) sorter.sel.add(x);
    } else if (sorter.sel.has(id)) sorter.sel.delete(id);
    else sorter.sel.add(id);
    sorter.last = id;
    renderGrid();
  });
  $('#sorterGrid').addEventListener('dblclick', (e) => {
    const tile = e.target.closest('.tile');
    const rec = tile && store.all.find((r) => r.id === tile.dataset.id);
    if (rec) openLightboxRec(rec);
  });

  // 选国家、城市（打字找）
  function matchCountries(q) {
    const ql = q.trim().toLowerCase();
    const list = countries.filter((c) => !ql || c.info.en.toLowerCase().includes(ql) || c.info.zh.includes(q.trim()));
    return list.sort((a, b) => {
      const sa = a.info.en.toLowerCase().startsWith(ql) || a.info.zh.startsWith(q.trim()) ? 0 : 1;
      const sb = b.info.en.toLowerCase().startsWith(ql) || b.info.zh.startsWith(q.trim()) ? 0 : 1;
      return sa - sb || cname(a).localeCompare(cname(b), zh() ? 'zh' : 'en');
    }).slice(0, 40);
  }
  function matchCities(c, q) {
    const ql = q.trim().toLowerCase();
    return citiesOfCountry(c)
      .filter((x) => !ql || x.en.toLowerCase().includes(ql) || (x.zh || '').includes(q.trim()))
      .slice(0, 40);
  }
  function showSugg(el, rows, onPick) {
    el.innerHTML = rows.map((r, i) => `<div data-i="${i}">${esc(r.label)}${r.sub ? `<span class="sub">${esc(r.sub)}</span>` : ''}</div>`).join('') || `<div class="none">${esc(t('searchNone'))}</div>`;
    el.classList.remove('hidden');
    el.onmousedown = (e) => { const d = e.target.closest('[data-i]'); if (d) { e.preventDefault(); onPick(rows[+d.dataset.i]); } };
  }
  function hideSugg() { $('#sbCountryList').classList.add('hidden'); $('#sbCityList').classList.add('hidden'); }
  function pickCountryRow() {
    showSugg($('#sbCountryList'), matchCountries($('#sbCountry').value).map((c) => ({ c, label: cname(c), sub: zh() ? c.info.en : '' })), (row) => {
      sorter.country = row.c; sorter.city = null;
      $('#sbCountry').value = cname(row.c); $('#sbCity').value = '';
      $('#sbCity').disabled = false;
      hideSugg(); renderBar();
    });
  }
  function pickCityRow() {
    if (!sorter.country) return;
    const rows = [...matchCities(sorter.country, $('#sbCity').value).map((x) => ({ city: x, label: cityName(x), sub: zh() ? x.en : '' })), { city: null, label: t('wholeCountry') }];
    showSugg($('#sbCityList'), rows, (row) => {
      sorter.city = row.city;
      $('#sbCity').value = row.city ? cityName(row.city) : '';
      hideSugg();
    });
  }
  $('#sbCountry').addEventListener('focus', pickCountryRow);
  $('#sbCountry').addEventListener('input', () => { sorter.country = null; $('#sbCity').disabled = true; renderBar(); pickCountryRow(); });
  $('#sbCity').addEventListener('focus', pickCityRow);
  $('#sbCity').addEventListener('input', pickCityRow);
  for (const id of ['#sbCountry', '#sbCity']) $(id).addEventListener('blur', () => setTimeout(hideSugg, 120));

  $('#sbApply').onclick = async () => {
    const c = sorter.country;
    if (!c || !sorter.sel.size) return;
    const ids = [...sorter.sel];
    await store.update(ids, { country: c.key, countryName: c.info.en, city: cityField(sorter.city), placeAuto: false });
    const where = [sorter.city ? cityName(sorter.city) : '', cname(c)].filter(Boolean).join(zh() ? '，' : ', ');
    toast(t('moved', { n: ids.length, x: where }));
    sorter.sel.clear();
    await refreshCounts();
    renderFilters();
    renderGrid();
  };
  $('#sbDelete').onclick = async () => {
    const ids = [...sorter.sel];
    if (!ids.length || !confirm(t('confirmDeleteN', { n: ids.length }))) return;
    await store.removeMany(ids);
    sorter.sel.clear();
    await refreshCounts();
    renderFilters();
    renderGrid();
  };
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sorter.open && !document.querySelector('#lightbox:not(.hidden)')) { e.stopImmediatePropagation(); closeSorter(); }
  }, true);

  // ───── 去过的国家（第一次打开时问，之后按上面的数字可以改）─────
  const visited = { open: false, picked: new Set() };
  function renderVisited() {
    const q = $('#visitedSearch').value.trim();
    const ql = q.toLowerCase();
    const withPhotos = getCounts();
    const list = countries
      .filter((c) => !q || c.info.en.toLowerCase().includes(ql) || c.info.zh.includes(q))
      .sort((a, b) => cname(a).localeCompare(cname(b), zh() ? 'zh' : 'en'));
    $('#visitedList').innerHTML = list.map((c) => {
      const n = withPhotos.get(c.key) || 0;
      const on = n > 0 || visited.picked.has(c.key);
      return `<label class="vrow${on ? ' on' : ''}${n ? ' locked' : ''}" data-k="${esc(c.key)}"><span class="box">${on ? '✓' : ''}</span><span class="nm">${esc(cname(c))}</span>${n ? `<span class="n">${esc(t('nMemoriesShort', { n }))}</span>` : ''}</label>`;
    }).join('');
    const total = new Set([...visited.picked, ...withPhotos.keys()]).size;
    $('#visitedCount').textContent = t('visitedOf', { n: total, total: TOTAL_COUNTRIES });
  }
  function openVisited() {
    visited.open = true;
    visited.picked = new Set(profile.visited);
    $('#visitedSearch').value = '';
    $('#visited').classList.remove('hidden');
    renderVisited();
  }
  function closeVisited(save) {
    if (!visited.open) return;
    visited.open = false;
    $('#visited').classList.add('hidden');
    if (save) profile.visited = [...visited.picked];
    profile.onboarded = true;
    saveProfile();
    afterChange();
  }
  $('#visitedList').addEventListener('click', (e) => {
    const row = e.target.closest('.vrow');
    if (!row || row.classList.contains('locked')) return;
    e.preventDefault();
    const k = row.dataset.k;
    if (visited.picked.has(k)) visited.picked.delete(k); else visited.picked.add(k);
    renderVisited();
  });
  $('#visitedSearch').oninput = renderVisited;
  $('#visitedDone').onclick = () => closeVisited(true);
  $('#visitedClose').onclick = () => closeVisited(true);
  $('#stats').onclick = openVisited;

  // ───── 分享卡片：一个国家或一个城市 ─────
  function loadImage(src) {
    return new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  }
  function rrect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  async function buildCard(c, city) {
    let recs = (await store.list(c.key)).filter((r) => !city || r.city?.id === city.id);
    recs = [...recs].sort((a, b) => (a.taken || a.addedAt) - (b.taken || b.addedAt));
    const W = 1080, H = 1350;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#04060d'); bg.addColorStop(0.6, '#0a1226'); bg.addColorStop(1, '#131d3d');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(255,255,255,${0.15 + rnd() * 0.6})`; g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 1.8, 1 + rnd() * 1.8); }
    const glow = g.createRadialGradient(W * 0.85, 120, 0, W * 0.85, 120, 520);
    glow.addColorStop(0, 'rgba(110,170,255,0.28)'); glow.addColorStop(1, 'rgba(110,170,255,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);

    const font = (w, s) => `${w} ${s}px -apple-system, "SF Pro Display", "PingFang SC", "Helvetica Neue", sans-serif`;
    g.fillStyle = 'rgba(220,232,255,0.7)'; g.font = font(600, 26);
    g.fillText('F O O T P R I N T', 72, 104);
    const title = city ? cityName(city) : cname(c);
    g.fillStyle = '#fff'; g.font = font(700, title.length > 12 ? 76 : 104);
    g.fillText(title, 68, 232);
    g.fillStyle = 'rgba(220,232,255,0.78)'; g.font = font(500, 34);
    const photos = recs.filter((r) => r.kind !== 'video').length, videos = recs.length - photos;
    const dates = recs.map((r) => r.taken).filter(Boolean);
    const span = dates.length ? (() => {
      const f = (d) => new Date(d).toLocaleDateString(zh() ? 'zh-CN' : 'en-GB', { year: 'numeric', month: zh() ? 'long' : 'short' });
      const a = f(Math.min(...dates)), b = f(Math.max(...dates));
      return a === b ? a : `${a} – ${b}`;
    })() : '';
    const line = [city ? cname(c) : '', t('cardCount', { p: photos, v: videos }).replace(/ · 0 [^·]*$/, ''), span].filter(Boolean).join('  ·  ');
    g.fillText(line, 72, 296);

    // 照片拼贴：最多 6 张
    const pick = recs.filter((r) => r.kind !== 'video').concat(recs.filter((r) => r.kind === 'video')).slice(0, 6);
    const imgs = (await Promise.all(pick.map((r) => loadImage(r.blob ? URL.createObjectURL(r.blob) : `thumbs/${r.id}.jpg`)))).filter(Boolean);
    const top = 360, bottom = H - 170, gap = 18, x0 = 72, w = W - 144;
    const layouts = { 1: [[0, 0, 1, 1]], 2: [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]], 3: [[0, 0, 1, 0.55], [0, 0.55, 0.5, 0.45], [0.5, 0.55, 0.5, 0.45]],
      4: [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]],
      5: [[0, 0, 0.6, 0.5], [0.6, 0, 0.4, 0.5], [0, 0.5, 0.34, 0.5], [0.34, 0.5, 0.33, 0.5], [0.67, 0.5, 0.33, 0.5]],
      6: [[0, 0, 0.5, 0.34], [0.5, 0, 0.5, 0.34], [0, 0.34, 0.5, 0.33], [0.5, 0.34, 0.5, 0.33], [0, 0.67, 0.5, 0.33], [0.5, 0.67, 0.5, 0.33]] };
    const hh = bottom - top;
    if (imgs.length) {
      layouts[imgs.length].forEach(([fx, fy, fw, fh], i) => {
        const im = imgs[i];
        const x = x0 + fx * w + (fx > 0 ? gap / 2 : 0), y = top + fy * hh + (fy > 0 ? gap / 2 : 0);
        const cw = fw * w - (fx > 0 ? gap / 2 : 0) - (fx + fw < 0.999 ? gap / 2 : 0);
        const ch = fh * hh - (fy > 0 ? gap / 2 : 0) - (fy + fh < 0.999 ? gap / 2 : 0);
        const s = Math.max(cw / im.width, ch / im.height);
        const sw = cw / s, sh = ch / s;
        g.save(); rrect(g, x, y, cw, ch, 22); g.clip();
        g.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, x, y, cw, ch);
        g.restore();
      });
    } else {
      g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 2; rrect(g, x0, top, w, hh, 22); g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.92)'; g.font = font(600, 34);
    g.fillText(t('cardVisited', { n: visitedSet().size, total: TOTAL_COUNTRIES }), 72, H - 82);
    g.fillStyle = 'rgba(220,232,255,0.55)'; g.font = font(500, 24);
    const tag = 'Footprint';
    g.fillText(tag, W - 72 - g.measureText(tag).width, H - 84);
    return { png: cv.toDataURL('image/png'), name: `Footprint - ${title}` };
  }
  async function shareCard(c, city = null) {
    if (!c) return;
    toast(t('makingCard'));
    const card = await buildCard(c, city);
    if (fp) { await fp('share', card); return; }
    const a = document.createElement('a'); // 网页版：直接下载图片
    a.href = card.png; a.download = card.name + '.png'; a.click();
  }

  // ───── 数字：上面的统计、地球上去过的国家、桌面小工具 ─────
  function afterChange(draw = true) {
    const all = fp ? store.all : null;
    const v = visitedSet();
    const photos = all ? all.filter((r) => r.kind !== 'video').length : [...getCounts().values()].reduce((a, b) => a + b, 0);
    const videos = all ? all.length - photos : 0;
    $('#stats').textContent = t(videos ? 'statsFpV' : 'statsFp', { v: v.size, total: TOTAL_COUNTRIES, p: photos, vid: videos });
    const others = all ? all.filter((r) => !r.country).length : 0;
    $('#sortBadge').textContent = others;
    $('#sortBadge').classList.toggle('hidden', !others);
    if (draw) drawBase();
    if (fp) {
      const latest = [...all].filter((r) => r.country).sort((a, b) => (b.taken || b.addedAt) - (a.taken || a.addedAt))[0];
      const lc = latest && byKey.get(latest.country);
      fp('summary', { summary: {
        visited: v.size, total: TOTAL_COUNTRIES, photos, videos, memories: photos + videos,
        cities: new Set(all.filter((r) => r.city).map((r) => r.city.id)).size,
        lastPlace: latest ? [latest.city?.en, lc?.info.en].filter(Boolean).join(', ') : '',
        lastPlaceZh: latest ? [latest.city?.zh || latest.city?.en, lc?.info.zh].filter(Boolean).join('，') : '',
      } });
    }
  }

  function refreshLanguage() {
    if (sorter.open) { renderFilters(); renderGrid(); }
    if (visited.open) renderVisited();
    afterChange();
  }

  return {
    loadProfile, visitedSet, placeOf, autoSort, importPick, openSorter, openVisited, shareCard, buildCard, afterChange, refreshLanguage,
    get onboarded() { return profile.onboarded; },
    get sorterOpen() { return sorter.open; },
    get visitedOpen() { return visited.open; },
  };
}
