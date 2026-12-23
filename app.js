'use strict';
{
const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const COL = { green: '#177a43', blue: '#1769d2', red: '#cf2222', black: '#161616' }, HOT = '#d6006c';
const inClaude = !!window.claude;
const S = { from: null, to: null, vias: [], max: 'red', prefer: 'fastest', avoid: new Map(), pick: null };
let R, map, hover, me, watch, last = null;
const ll = p => [p[1], p[0]], bounds = P => P.reduce((b, p) => b.extend(ll(p)), new maplibregl.LngLatBounds(ll(P[0]), ll(P[0])));
const fit = (P, padding, maxZoom) => map?.fitBounds(bounds(P), { padding, maxZoom, bearing: map.getBearing(), duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500 });
const dot = cls => { const e = document.createElement('div'); e.className = cls; return e; };
const km = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
const dur = m => m < 60 ? `${Math.max(1, Math.round(m))} min` : `${Math.floor(Math.round(m) / 60)} h ${String(Math.round(m) % 60).padStart(2, '0')}`;
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; }, clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m) % 60).padStart(2, '0')}`;
const say = t => { $('msg').textContent = t || ''; };

// ---------- options
const radios = (id, items, cur) => { $(id).insertAdjacentHTML('beforeend', items.map(([v, t]) => `<label><input type="radio" id="${id}-${v}" name="${id}" value="${v}" ${v === cur ? 'checked' : ''}><span class="${id === 'max' ? v : ''}">${t}</span></label>`).join('')); $(id).addEventListener('change', e => { S[id] = e.target.value; plan(); }); };
try { const o = JSON.parse(localStorage.getItem('tv-opts') || '{}'); if (COL[o.max]) S.max = o.max; if (['fastest', 'easiest', 'lifts'].includes(o.prefer)) S.prefer = o.prefer; } catch {}
radios('max', [['green', 'Green'], ['blue', 'Blue'], ['red', 'Red'], ['black', 'Black']], S.max);
radios('prefer', [['fastest', 'Fastest'], ['easiest', 'Easiest'], ['lifts', 'Fewest lifts']], S.prefer);
{ const d = new Date(), m = d.getHours() * 60 + d.getMinutes(); $('leave').value = m > 510 && m < 960 ? clock(m) : '09:30'; }
$('leave').addEventListener('change', () => { optSum(); if (last) show(last); });
if (innerWidth <= 760) $('opts').open = false;
const optSum = () => { $('optsum').textContent = `${S.max === 'black' ? 'All runs' : cap(S.max) + ' runs or easier'}, ${{ fastest: 'fastest', easiest: 'easiest', lifts: 'fewest lifts' }[S.prefer]}, leaving ${$('leave').value}`; };
const setOpt = (k, v) => { S[k] = v; const e = $(`${k}-${v}`); if (e) e.checked = true; };

// ---------- from / to fields
const label = s => !s ? '' : (s.end ? cap(s.end) + ' of ' : '') + s.hit.name;
function combo(id) {
  const inp = $(id), ul = $(id + 'List'); let hits = [], at = 0;
  const close = () => { ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
  const draw = () => { ul.innerHTML = hits.map((h, i) => `<li role="option" id="${id}-${i}" data-i="${i}" aria-selected="${i === at}">${esc(h.name)}<small>${esc(h.sub)}</small></li>`).join(''); ul.hidden = !hits.length; inp.setAttribute('aria-expanded', String(!!hits.length)); inp.setAttribute('aria-activedescendant', hits.length ? `${id}-${at}` : ''); };
  const take = h => { if (!h) return; S[id] = { hit: h }; if (id === 'from') stopWatch(); S.vias = []; say(''); close(); sync(); plan(); };
  inp.addEventListener('input', () => { hits = R ? R.search(inp.value, 8) : []; at = 0; draw(); });
  inp.addEventListener('focus', () => inp.select());
  inp.addEventListener('blur', () => setTimeout(() => { close(); sync(); }, 150));
  inp.addEventListener('keydown', e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) { at = (at + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; draw(); } } else if (e.key === 'Enter') { e.preventDefault(); take(hits[at]); } else if (e.key === 'Escape') close(); });
  ul.addEventListener('pointerdown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); take(hits[+li.dataset.i]); } });
}
combo('from'); combo('to');
const sync = () => { $('from').value = label(S.from); $('to').value = label(S.to); $('chips').innerHTML = S.vias.map((v, i) => `<button type="button" data-via="${i}">${v.ski ? 'Ski' : v.ride ? 'Ride' : 'Via'} ${esc(label(v))} ×</button>`).join('') + [...S.avoid].map(([k, n]) => `<button type="button" data-av="${esc(k)}">Avoiding ${esc(n)} ×</button>`).join('') + (S.limits ? '<button type="button" data-lim="1">Extra limits from the link ×</button>' : ''); };
$('chips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.lim) S.limits = null; else if (b.dataset.av) S.avoid.delete(b.dataset.av); else S.vias.splice(+b.dataset.via, 1); sync(); plan(); });
$('swap').addEventListener('click', () => { [S.from, S.to] = [S.to, S.from]; S.vias.reverse(); stopWatch(); sync(); plan(); });

// ---------- location
const point = (lat, lon, name) => ({ hit: { kind: 'point', at: [lat, lon], name } });
const inArea = (a, b) => a > 45.15 && a < 45.49 && b > 6.41 && b < 6.73;
function stopWatch() { if (watch != null) { navigator.geolocation.clearWatch(watch); watch = null; } }
function pickOnMap(why) { S.pick = 'from'; document.body.classList.add('pick'); say(why || 'Tap the map where you are now.'); }
function locate() {
  if (inClaude || !navigator.geolocation || !window.isSecureContext) return pickOnMap(inClaude ? 'GPS is not available inside Claude. Tap the map where you are now.' : '');
  say('Finding your location…'); stopWatch(); let first = true;
  watch = navigator.geolocation.watchPosition(p => {
    const { latitude: a, longitude: b } = p.coords;
    if (!inArea(a, b)) { stopWatch(); return pickOnMap('You are outside the 3 Vallées right now. Tap the map to choose a start.'); }
    showMe(a, b);
    if (first) { first = false; say(''); S.from = point(a, b, 'My location'); if (S.back) { S.to = S.from; S.back = false; } S.gps = [a, b]; sync(); plan(); }
    else if (S.from?.hit.name === 'My location' && R.dist([a, b], S.gps) > 150) { S.gps = [a, b]; S.from = point(a, b, 'My location'); plan(true); }
  }, () => { stopWatch(); pickOnMap('Your location is not available. Tap the map where you are now.'); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
}
function showMe(a, b) { if (!map) return; me ??= new maplibregl.Marker({ element: dot('me') }); me.setLngLat([b, a]).addTo(map); }
$('here').addEventListener('click', locate);

// ---------- free text and speech
function ask(text) {
  if (!R || !text.trim()) return; const p = R.parse(text), miss = [];
  const find = s => { const h = R.search(s.q, 1)[0]; if (!h) miss.push(s.q); return h && { hit: h, end: s.end }; };
  if (p.options.max) setOpt('max', p.options.max); if (p.options.prefer) setOpt('prefer', p.options.prefer);
  const to = p.to && find(p.to), from = p.from && !p.from.here && find(p.from), vias = p.vias.map(find);
  if (miss.length) return say(`I could not find “${miss[0]}”. Try a village, lift, run or summit name.`);
  if (to) S.to = to; if (from) { S.from = from; stopWatch(); } S.vias = vias; say(''); sync();
  if (p.from?.here) return locate();
  plan();
  if (!p.from && to && S.from === S.start && !inClaude) locate(); // no start chosen: use where the phone is
}
$('ask').addEventListener('submit', e => { e.preventDefault(); $('q').blur(); ask($('q').value); });
const micOn = on => { $('mic').setAttribute('aria-pressed', String(on)); if (on) say('Listening. Say for example “from Val Thorens to Méribel”.'); };
if (inClaude) {
  claude.use('dictation').then(d => {
    if (!d) return; $('mic').hidden = false; let on = false, text = '', timer;
    d.onPartial(({ text: t }) => { $('q').value = (text + ' ' + t).trim(); });
    d.onFinal(({ text: t }) => { text = (text + ' ' + t).trim(); $('q').value = text; clearTimeout(timer); timer = setTimeout(() => d.stop(), 1200); });
    d.onState(({ state }) => { const was = on; on = state === 'listening'; micOn(on); if (was && !on) { say(''); if (text) ask(text); else say('I did not hear anything. Try again or type your route.'); } });
    $('mic').addEventListener('click', () => { if (on) return void d.stop(); text = ''; d.start().catch(e => { micOn(false); say(/dismissed/.test(e?.code || e?.message || e) ? '' : 'Voice input is not available here. Type your route instead.'); }); });
  }).catch(() => {});
} else {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    $('mic').hidden = false; let rec = null;
    $('mic').addEventListener('click', () => {
      if (rec) return rec.stop(); rec = new SR(); rec.lang = navigator.language || 'en-GB'; rec.interimResults = true; let text = '', err = '';
      rec.onresult = e => { text = [...e.results].map(r => r[0].transcript).join(' '); $('q').value = text; };
      rec.onerror = e => { err = /not-allowed|service|audio/.test(e.error) ? 'The microphone is blocked. Type your route instead.' : 'I did not hear anything. Try again or type your route.'; };
      rec.onend = () => { rec = null; micOn(false); say(err); if (!err && text) ask(text); };
      micOn(true); rec.start();
    });
  }
}

// ---------- planning
function plan(quiet) {
  optSum(); if (!R || !S.from || !S.to) return;
  try { localStorage.setItem('tv-opts', JSON.stringify({ max: S.max, prefer: S.prefer })); } catch {}
  const o = R.route([S.from, ...S.vias, S.to], { max: S.max, prefer: S.prefer, avoid: new Set([...S.avoid.keys(), ...(S.limits?.skip || [])]), ...S.limits });
  if (o.error) {
    last = null; drawRoute(null); const next = { green: 'blue', blue: 'red', red: 'black' }[S.max];
    $('result').innerHTML = o.error === 'far' ? '<p>That start is too far from any run or lift. Pick a point closer to the slopes.</p>' : `<p>There is no route from ${esc(label(S.from))} to ${esc(label(S.to))} ${S.max === 'black' ? 'with these choices' : `on ${S.max} runs or easier`}.</p>${next ? `<button type="button" id="harder">Allow ${next} runs</button>` : ''}`;
    $('harder')?.addEventListener('click', () => { setOpt('max', next); plan(); }); return;
  }
  last = o; show(o); drawRoute(o, !quiet);
}
const ICON = { lift: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 20V5M6 11l6-6 6 6"/></svg>', run: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 4v15M6 13l6 6 6-6"/></svg>', walk: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg>' };
function show(o) {
  let t = mins($('leave').value || '09:30'); const t0 = t;
  const li = o.steps.map((s, i) => {
    const at = t; t += s.min; let warn = '';
    if (s.hours) { const [a, b] = s.hours.split(' ').map(mins); if (at > b) warn = `Closes ${clock(b)}, you get there about ${clock(at)}`; else if (at < a) warn = `Opens ${clock(a)}, you get there about ${clock(at)}`; else if (b - at < 20) warn = `Closes ${clock(b)}, only ${Math.round(b - at)} min to spare`; }
    const d = Math.abs(s.dz), what = s.kind === 'lift' ? `${s.type}, ${s.down ? 'down' : 'up'} ${d} m to ${s.to} m` : s.kind === 'run' ? `${s.free ? 'Off-piste itinerary, not groomed' : cap(s.diff) || 'Ungraded'}, ${km(s.len)}, ${s.dz < 0 ? 'down ' + d : 'up ' + d} m` : km(s.len);
    const verb = s.kind === 'lift' ? (s.down ? 'Ride down ' : 'Take ') : s.kind === 'run' ? 'Ski ' : '';
    const nm = s.unnamed ? `the unnamed ${s.diff || ''} run` : s.name;
    return `<li><span class="dot ${s.kind} ${s.diff || ''}">${ICON[s.down ? 'run' : s.kind]}</span><button type="button" class="go" data-i="${i}"><b>${verb}${esc(nm)}</b><small>${what}, ${dur(s.min)}</small>${warn ? `<small class="warn">${warn}</small>` : ''}</button>${s.kind === 'walk' || s.unnamed ? '<span></span>' : `<button type="button" class="av" data-av="${s.kind + s.id}" data-n="${esc(s.name)}" aria-label="Avoid ${esc(s.name)}">Avoid</button>`}</li>`;
  }).join('');
  $('result').innerHTML = `<div class="sum"><b>${dur(o.min)}</b><span>arrive about ${clock(t)}</span></div><p class="facts">${o.lifts} lift${o.lifts === 1 ? '' : 's'}, ${km(o.ski)} of skiing, ${o.drop.toLocaleString('en')} m down${o.hardest ? `, hardest run ${o.hardest}` : ''}.</p><svg id="prof" role="img" aria-label="Height profile of the route; the steps below give the same figures"></svg><div id="tip">Move over the profile to see where you are.</div><ol>${li}</ol>`;
  profile(o);
}
$('result').addEventListener('click', e => {
  const a = e.target.closest('[data-av]'), g = e.target.closest('.go');
  if (a) { S.avoid.set(a.dataset.av, a.dataset.n); sync(); plan(); } else if (g && last) fit(last.steps[+g.dataset.i].line, 50, 16);
});
// Height profile: one line, each stretch in its piste colour, lifts dashed
function profile(o) {
  const svg = $('prof'), W = svg.clientWidth || 360, H = 130, l = 40, b = 20, tp = 8, pts = []; let x = 0;
  const parts = o.steps.map(s => { const P = s.kind === 'lift' ? [s.line[0], s.line[s.line.length - 1]] : s.line, q = []; const len = P.reduce((t, p, i) => i ? t + R.dist(P[i - 1], p) : 0, 0) || 1; let c = 0; P.forEach((p, i) => { if (i) c += R.dist(P[i - 1], p); q.push([x + c, p[2]]); pts.push({ x: x + c, z: p[2], p, s }); }); x += len; return { s, q }; });
  const z = pts.map(p => p.z), lo = Math.floor((Math.min(...z) - 40) / 100) * 100, hi = Math.ceil((Math.max(...z) + 40) / 100) * 100;
  const X = v => l + v / x * (W - l - 6), Y = v => tp + (hi - v) / (hi - lo) * (H - b - tp), step = hi - lo > 1400 ? 500 : hi - lo > 600 ? 250 : 100; let g = '';
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) g += `<line x1="${l}" x2="${W - 6}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${l - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="13" fill="var(--soft)">${v}</text>`;
  g += parts.map(({ s, q }) => `<polyline fill="none" stroke-width="${s.kind === 'lift' ? 2 : 3}" stroke-linejoin="round" ${s.kind === 'lift' ? 'stroke-dasharray="5 4"' : ''} style="stroke:${s.kind === 'run' && s.diff !== 'black' ? COL[s.diff] || 'var(--soft)' : 'var(--ink)'}" points="${q.map(p => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ')}"/>`).join('');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = g + `<text x="${l}" y="${H - 4}" font-size="13" fill="var(--soft)">Metres above sea level over ${km(x)}</text><g id="cur" visibility="hidden"><line y1="${tp}" y2="${H - b}" stroke="var(--ink)"/><circle r="5" fill="${HOT}" stroke="var(--bg)" stroke-width="2"/></g>`;
  const cur = svg.querySelector('#cur');
  svg.onpointermove = e => { const v = (e.clientX - svg.getBoundingClientRect().left - l) / (W - l - 6) * x; const p = pts.reduce((a, c) => Math.abs(c.x - v) < Math.abs(a.x - v) ? c : a); cur.setAttribute('visibility', 'visible'); cur.setAttribute('transform', `translate(${X(p.x)},0)`); cur.lastChild.setAttribute('cy', Y(p.z)); $('tip').textContent = `${p.s.name}, ${p.z} m`; if (map) hover.setLngLat(ll(p.p)).addTo(map); };
  svg.onpointerleave = () => { cur.setAttribute('visibility', 'hidden'); hover?.remove(); };
}
let rw = 0; const profRO = new ResizeObserver(() => { const w = $('panel').clientWidth; if (w !== rw) { rw = w; if (last) profile(last); } map?.resize(); }); profRO.observe($('panel')); profRO.observe($('mapbox'));

// ---------- map
const line = (P, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: P.map(ll) } }), set = features => ({ type: 'FeatureCollection', features });
function drawRoute(o, move) {
  if (!map) return; const all = o ? o.steps.flatMap(s => s.line) : [];
  map.getSource('route').setData(set(all.length ? [line(all, { k: 'all' }), ...o.steps.map(s => line(s.line, { k: s.kind === 'lift' ? 'lift' : 'ski' })), ...[[all[0], '#fff'], [all[all.length - 1], HOT]].map(([p, c]) => ({ type: 'Feature', properties: { c }, geometry: { type: 'Point', coordinates: ll(p) } }))] : []));
  if (move && all.length) fit(all, { top: 60, left: 36, right: 60, bottom: 64 }, 15);
}
function info(kind, id, at) {
  const N = R.net; let h, p = [], line, x = kind === 'lift' ? N.lifts[id] : N.runs[id];
  if (kind === 'lift') { h = x.name || 'Unnamed lift'; p.push(`${R.TYPE[x.type]}, ${x.resort}`, `${km(x.len)} long, from ${x.bottom} to ${x.top} m (${x.top - x.bottom} m up)`, `About ${dur(x.mins)} ride${x.capacity ? `, ${x.capacity.toLocaleString('en')} people an hour` : ''}`); }
  else {
    const g = N.segs.filter(s => s.run === id), len = g.reduce((t, s) => t + s.len, 0), a = R.runTop[id], b = R.runEnd[id]; h = x.name || 'Unnamed run';
    p.push(`${x.free ? 'Off-piste itinerary, not groomed' : (cap(x.diff) || 'Ungraded') + ' run'}, ${x.resort}`); if (a != null) p.push(`${km(len)} mapped, from ${N.nodes[a][2]} to ${N.nodes[b][2]} m (${N.nodes[a][2] - N.nodes[b][2]} m down)`);
    const mx = Math.max(0, ...g.map(s => s.pitch)); if (mx) p.push(`Steepest 100 m: about ${mx}%`);
  }
  if (x.hours) p.push(`Open ${x.hours.replace(' ', ' to ')}`); if (/closed/i.test(x.status || '')) p.push(`Listed as “${x.status}” on 22 December. Check the resort’s live page before you go`);
  const hit = x.name ? { hit: { kind, id, name: x.name } } : point(at.lat, at.lng, `Point near ${h.toLowerCase()}`);
  const el = $('info'); el.innerHTML = `<button class="x" type="button" aria-label="Close">×</button><h2>${esc(h)}</h2>${p.map(t => `<p>${esc(t)}</p>`).join('')}<div class="row"><button type="button" data-r="from">Start here</button><button type="button" data-r="to">Go here</button></div>`; el.hidden = false;
  el.onclick = e => { const r = e.target.closest('button'); if (!r) return; el.hidden = true; if (r.dataset.r) { S[r.dataset.r] = hit; if (r.dataset.r === 'from') stopWatch(); say(''); sync(); plan(); } };
}
function labels(contours) {
  const N = R.net, c = []; let shown = [];
  N.places.filter(p => p.kind !== 'peak').forEach(p => c.push({ t: p.name.replace(/ \(.*\)/, ''), at: N.nodes[p.node], k: p.kind === 'village' ? 'v' : p.kind === 'summit' ? 's' : '', z: { village: 10, summit: 11, place: 12 }[p.kind] || 14 }));
  const long = {}; N.segs.forEach(s => { if (N.runs[s.run].name && (!long[s.run] || s.len > long[s.run].len)) long[s.run] = s; });
  N.lifts.forEach(l => { const a = l.pts[0], b = l.pts[l.pts.length - 1]; if (l.name && l.len > 300) c.push({ t: l.name, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], k: '', z: 13 }); });
  Object.values(long).sort((a, b) => b.len - a.len).forEach(s => c.push({ t: N.runs[s.run].name, at: N.nodes[s.n[s.n.length >> 1]], k: s.diff || '', z: 13 }));
  contours.filter(x => x[0] % 500 === 0 && x[1].length > 60).forEach(x => c.push({ t: x[0] + ' m', at: x[1][x[1].length >> 1], k: 'h', z: 12 }));
  const draw = () => { // keep names upright and apart, whichever way the map is turned
    const z = map.getZoom(), W = map.getContainer().clientWidth, H = map.getContainer().clientHeight, used = [], now = [];
    for (const l of c) {
      if (z < l.z) continue; const p = map.project(ll(l.at)); if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
      const w = l.t.length * (l.k === 'v' ? 4.6 : 3.8) + 6, b = [p.x - w, p.y - 10, p.x + w, p.y + 10]; if (used.some(u => b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1])) continue;
      used.push(b); now.push(l); if (now.length > 90) break;
    }
    shown.filter(l => !now.includes(l)).forEach(l => l.m.remove());
    now.forEach(l => { if (!l.m) { const e = dot('lb ' + l.k); e.textContent = l.t; l.m = new maplibregl.Marker({ element: e }).setLngLat(ll(l.at)); } if (!shown.includes(l)) l.m.addTo(map); }); shown = now;
  };
  map.on('moveend', draw); map.on('resize', draw); draw();
}
async function buildMap(contours) {
  const N = R.net, file = f => new URL(f, document.baseURI).href, col = d => COL[d] || '#5b6b76', src = f => ({ type: 'geojson', data: set(f) }), round = { 'line-cap': 'round', 'line-join': 'round' }, W = 6.416015625, E = 6.7236328125, top = 45.490945692627314, low = 45.151053265563384;
  const wide = (a, b) => ['interpolate', ['linear'], ['zoom'], 11, a, 15, b], is = (k, v) => ['==', ['get', k], v], spot = (p, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: ll(p) } });
  const m = new maplibregl.Map({
    container: 'map', center: [6.58, 45.345], zoom: 11, minZoom: 9, maxZoom: 17, maxPitch: 60, maxBounds: [[6.0, 44.9], [7.14, 45.74]], attributionControl: false,
    style: {
      version: 8,
      sources: {
        shade: { type: 'image', url: file('hillshade.jpg'), coordinates: [[W, top], [E, top], [E, low], [W, low]] },
        ...(inClaude ? {} : { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19 } }),
        contours: src(contours.map(c => line(c[1], { m: +(c[0] % 500 === 0) }))), areas: src(N.areas.map(a => ({ type: 'Feature', properties: { kind: 'run', id: a.run, c: col(a.diff) }, geometry: { type: 'Polygon', coordinates: [[...a.poly, a.poly[0]].map(ll)] } }))),
        runs: src(N.segs.map(s => line(s.n.map(i => N.nodes[i]), { kind: 'run', id: s.run, c: col(s.diff) }))), lifts: src(N.lifts.map((l, id) => line(l.pts, { kind: 'lift', id }))),
        ends: src(N.lifts.flatMap(l => [l.pts[0], l.pts[l.pts.length - 1]]).map(p => spot(p))), route: src([])
      },
      layers: [
        { id: 'back', type: 'background', paint: { 'background-color': '#e9eef1' } }, { id: 'shade', type: 'raster', source: 'shade', paint: { 'raster-fade-duration': 0 } },
        ...(inClaude ? [] : [{ id: 'osm', type: 'raster', source: 'osm', layout: { visibility: 'none' } }]),
        { id: 'contours', type: 'line', source: 'contours', paint: { 'line-color': '#8a6a43', 'line-width': ['case', is('m', 1), 1.5, .6], 'line-opacity': ['case', is('m', 1), .7, .5] } },
        { id: 'areas', type: 'fill', source: 'areas', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': .3 } },
        { id: 'runs', type: 'line', source: 'runs', layout: round, paint: { 'line-color': ['get', 'c'], 'line-width': wide(1.6, 4), 'line-opacity': .9 } },
        { id: 'lifts', type: 'line', source: 'lifts', paint: { 'line-color': '#0c2233', 'line-width': wide(1.2, 2.2), 'line-dasharray': [4, 2.4] } },
        { id: 'ends', type: 'circle', source: 'ends', paint: { 'circle-radius': wide(1.6, 4), 'circle-color': '#0c2233' } },
        { id: 'route-edge', type: 'line', source: 'route', filter: is('k', 'all'), layout: round, paint: { 'line-color': '#fff', 'line-width': 11 } },
        { id: 'route-ski', type: 'line', source: 'route', filter: is('k', 'ski'), layout: round, paint: { 'line-color': HOT, 'line-width': 6 } },
        { id: 'route-lift', type: 'line', source: 'route', filter: is('k', 'lift'), layout: round, paint: { 'line-color': HOT, 'line-width': 6, 'line-dasharray': [.2, 1.7] } },
        { id: 'route-ends', type: 'circle', source: 'route', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 7, 'circle-color': ['get', 'c'], 'circle-stroke-color': HOT, 'circle-stroke-width': 4 } }
      ]
    }
  });
  m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right'); m.addControl(new maplibregl.ScaleControl(), 'bottom-left');
  m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://openskimap.org">OpenSkiMap</a>' }), 'bottom-left');
  await new Promise(r => m.once('style.load', r)); map = m;
  hover = new maplibregl.Marker({ element: dot('me small') });
  map.on('click', e => {
    if (S.pick) return picked(e.lngLat); const { x, y } = e.point, hits = b => map.queryRenderedFeatures(b, { layers: ['lifts', 'runs'] })[0];
    const f = hits([[x - 3, y - 3], [x + 3, y + 3]]) || hits([[x - 11, y - 11], [x + 11, y + 11]]) || map.queryRenderedFeatures(e.point, { layers: ['areas'] })[0];
    if (f) info(f.properties.kind, f.properties.id, e.lngLat); else $('info').hidden = true;
  });
  if (!inClaude) { let street = false; $('base').hidden = false; $('base').addEventListener('click', () => { street = !street; map.setLayoutProperty('osm', 'visibility', street ? 'visible' : 'none'); map.setLayoutProperty('shade', 'visibility', street ? 'none' : 'visible'); $('base').textContent = street ? 'Terrain map' : 'Street map'; }); }
  labels(contours);
}
function picked(at) { S.pick = null; document.body.classList.remove('pick'); say(''); S.from = point(at.lat, at.lng, 'Chosen point'); if (S.back) { S.to = S.from; S.back = false; } showMe(at.lat, at.lng); sync(); plan(); }

// ---------- start
const state = () => ({ from: S.from, to: S.to, vias: S.vias, max: S.max, prefer: S.prefer, avoid: [...S.avoid], limits: S.limits, leave: $('leave').value, q: $('q').value });
async function start(d) {
  try {
    const [net, con] = await Promise.all(['data/network.json', 'data/contours.json'].map(u => fetch(u).then(r => { if (!r.ok) throw Error(u); return r.json(); })));
    R = SkiRouter.create(net); try { await buildMap(con); } catch (e) { console.error(e); $('map').textContent = 'The map cannot be shown on this device. Routes still work.'; }
    const u = new URLSearchParams(location.search), here = u.get('from') === 'here' && !d.from, home = { hit: R.search('Val Thorens', 1)[0] }, a = here ? home : R.decode(u.get('from')), b = here && u.get('to') === 'here' ? home : R.decode(u.get('to')); // a route shared as a link
    if (a && b && !d.from) d = { from: a, to: b, vias: (u.get('via') || '').split('_').map(R.decode).filter(Boolean), max: COL[u.get('max')] ? u.get('max') : 'black', prefer: ['easiest', 'lifts'].includes(u.get('prefer')) ? u.get('prefer') : 'fastest', leave: /^\d\d:\d\d$/.test(u.get('leave') || '') ? u.get('leave') : '',
      avoid: (u.get('avoid') || '').split('_').map(k => [k, /^(run|lift)(\d+)$/.exec(k)]).filter(([, m]) => m && net[m[1] + 's'][m[2]]).map(([k, m]) => [k, net[m[1] + 's'][m[2]].name || 'unnamed ' + m[1]]),
      limits: u.get('nolift') || u.get('in') || u.get('skip') || +u.get('steep') ? { skip: (u.get('skip') || '').split('_').filter(k => /^(run|lift)\d+$/.test(k)), noTypes: (u.get('nolift') || '').split('_').filter(Boolean), resorts: (u.get('in') || '').split('_').filter(Boolean), steep: +u.get('steep') || 0 } : null };
    const f = q => ({ hit: R.search(q, 1)[0] }); S.start = home; S.from = d.from || home; S.to = d.to || f('Courchevel 1850'); S.vias = d.vias || []; S.avoid = new Map(d.avoid || []); S.limits = d.limits || null;
    if (d.max) setOpt('max', d.max); if (d.prefer) setOpt('prefer', d.prefer); if (d.leave) $('leave').value = d.leave; if (d.q) $('q').value = d.q;
    sync(); if (here && b) { $('result').innerHTML = ''; S.back = u.get('to') === 'here'; locate(); } else plan();
  } catch (e) { console.error(e); $('result').innerHTML = '<p>The slope data did not load. Check your connection and reload the page.</p>'; }
}
window.claude?.hot?.snapshot?.(state);
if (window.claude?.hot?.ready) window.claude.hot.ready(d => start(d || {})); else start(window.claude?.hot?.data ?? {});
if (!inClaude && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
