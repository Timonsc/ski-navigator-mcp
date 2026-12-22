'use strict';
{
const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const COL = { green: '#177a43', blue: '#1769d2', red: '#cf2222', black: '#161616' }, HOT = '#d6006c';
const inClaude = !!window.claude;
const S = { from: null, to: null, vias: [], max: 'red', prefer: 'fastest', avoid: new Map(), pick: null };
let R, map, routeLayer, hover, me, watch, last = null;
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
    if (first) { first = false; say(''); S.from = point(a, b, 'My location'); S.gps = [a, b]; sync(); plan(); }
    else if (S.from?.hit.name === 'My location' && R.dist([a, b], S.gps) > 150) { S.gps = [a, b]; S.from = point(a, b, 'My location'); plan(true); }
  }, () => { stopWatch(); pickOnMap('Your location is not available. Tap the map where you are now.'); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
}
function showMe(a, b) { if (!me) me = L.circleMarker([a, b], { radius: 9, color: '#fff', weight: 3, fillColor: HOT, fillOpacity: 1, pane: 'top' }).addTo(map); me.setLatLng([a, b]); }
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
  if (!S.from && !p.from) { return locate(); }
  plan();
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
  const o = R.route([S.from, ...S.vias, S.to], { max: S.max, prefer: S.prefer, avoid: new Set(S.avoid.keys()), ...S.limits });
  if (o.error) {
    last = null; routeLayer.clearLayers(); const next = { green: 'blue', blue: 'red', red: 'black' }[S.max];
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
  if (a) { S.avoid.set(a.dataset.av, a.dataset.n); sync(); plan(); } else if (g && last) map.fitBounds(L.latLngBounds(last.steps[+g.dataset.i].line), { padding: [50, 50], maxZoom: 16 });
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
  svg.onpointermove = e => { const v = (e.clientX - svg.getBoundingClientRect().left - l) / (W - l - 6) * x; const p = pts.reduce((a, c) => Math.abs(c.x - v) < Math.abs(a.x - v) ? c : a); cur.setAttribute('visibility', 'visible'); cur.setAttribute('transform', `translate(${X(p.x)},0)`); cur.lastChild.setAttribute('cy', Y(p.z)); $('tip').textContent = `${p.s.name}, ${p.z} m`; hover.setLatLng(p.p).setStyle({ opacity: 1, fillOpacity: 1 }); };
  svg.onpointerleave = () => { cur.setAttribute('visibility', 'hidden'); hover.setStyle({ opacity: 0, fillOpacity: 0 }); };
}
let rw = 0; const profRO = new ResizeObserver(() => { const w = $('panel').clientWidth; if (w !== rw) { rw = w; if (last) profile(last); } map?.invalidateSize(); }); profRO.observe($('panel')); profRO.observe($('mapbox'));

// ---------- map
function drawRoute(o, fit) {
  routeLayer.clearLayers(); const all = o.steps.flatMap(s => s.line);
  L.polyline(all, { color: '#fff', weight: 11, opacity: .95, pane: 'route', interactive: false }).addTo(routeLayer);
  o.steps.forEach(s => L.polyline(s.line, { color: HOT, weight: 6, dashArray: s.kind === 'lift' ? '2 10' : null, pane: 'route', interactive: false }).addTo(routeLayer));
  [[all[0], '#fff'], [all[all.length - 1], HOT]].forEach(([p, c]) => p && L.circleMarker(p, { radius: 8, color: HOT, weight: 4, fillColor: c, fillOpacity: 1, pane: 'route', interactive: false }).addTo(routeLayer));
  if (fit && all.length) map.fitBounds(L.latLngBounds(all), { padding: [36, 36], maxZoom: 15 });
}
function info(kind, id, ll) {
  const N = R.net; let h, p = [], line, x = kind === 'lift' ? N.lifts[id] : N.runs[id];
  if (kind === 'lift') { h = x.name || 'Unnamed lift'; p.push(`${R.TYPE[x.type]}, ${x.resort}`, `${km(x.len)} long, from ${x.bottom} to ${x.top} m (${x.top - x.bottom} m up)`, `About ${dur(x.mins)} ride${x.capacity ? `, ${x.capacity.toLocaleString('en')} people an hour` : ''}`); }
  else {
    const g = N.segs.filter(s => s.run === id), len = g.reduce((t, s) => t + s.len, 0), a = R.runTop[id], b = R.runEnd[id]; h = x.name || 'Unnamed run';
    p.push(`${x.free ? 'Off-piste itinerary, not groomed' : (cap(x.diff) || 'Ungraded') + ' run'}, ${x.resort}`); if (a != null) p.push(`${km(len)} mapped, from ${N.nodes[a][2]} to ${N.nodes[b][2]} m (${N.nodes[a][2] - N.nodes[b][2]} m down)`);
    const mx = Math.max(0, ...g.map(s => s.pitch)); if (mx) p.push(`Steepest 100 m: about ${mx}%`);
  }
  if (x.hours) p.push(`Open ${x.hours.replace(' ', ' to ')}`); if (/closed/i.test(x.status || '')) p.push(`Listed as “${x.status}” on 22 December`);
  const hit = x.name ? { hit: { kind, id, name: x.name } } : point(ll.lat, ll.lng, `Point near ${h.toLowerCase()}`);
  const el = $('info'); el.innerHTML = `<button class="x" type="button" aria-label="Close">×</button><h2>${esc(h)}</h2>${p.map(t => `<p>${esc(t)}</p>`).join('')}<div class="row"><button type="button" data-r="from">Start here</button><button type="button" data-r="to">Go here</button></div>`; el.hidden = false;
  el.onclick = e => { const r = e.target.closest('button'); if (!r) return; el.hidden = true; if (r.dataset.r) { S[r.dataset.r] = hit; if (r.dataset.r === 'from') stopWatch(); say(''); sync(); plan(); } };
}
function labels(contours) {
  const g = L.layerGroup().addTo(map), N = R.net, c = [];
  N.places.forEach(p => c.push({ t: p.name.replace(/ \(.*\)/, ''), at: N.nodes[p.node], k: p.kind === 'village' ? 'v' : 's', z: p.kind === 'village' ? 11 : 12 }));
  const long = {}; N.segs.forEach(s => { if (N.runs[s.run].name && (!long[s.run] || s.len > long[s.run].len)) long[s.run] = s; });
  N.lifts.forEach(l => l.name && l.len > 300 && c.push({ t: l.name, at: l.pts[l.pts.length >> 1].length && [(l.pts[0][0] + l.pts[l.pts.length - 1][0]) / 2, (l.pts[0][1] + l.pts[l.pts.length - 1][1]) / 2], k: '', z: 14 }));
  Object.values(long).sort((a, b) => b.len - a.len).forEach(s => c.push({ t: N.runs[s.run].name, at: N.nodes[s.n[s.n.length >> 1]], k: s.diff || '', z: 14 }));
  contours.filter(x => x[0] % 500 === 0 && x[1].length > 60).forEach(x => c.push({ t: x[0] + ' m', at: x[1][x[1].length >> 1], k: 'h', z: 13 }));
  const draw = () => {
    g.clearLayers(); const z = map.getZoom(), B = map.getBounds().pad(.05), used = [];
    for (const l of c) { if (z < l.z || !B.contains(l.at)) continue; const p = map.latLngToContainerPoint(l.at), w = l.t.length * (l.k === 'v' ? 4.6 : 3.8) + 6, b = [p.x - w, p.y - 10, p.x + w, p.y + 10]; if (used.some(u => b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1])) continue; used.push(b); L.marker(l.at, { icon: L.divIcon({ className: 'lb ' + l.k, html: esc(l.t) }), interactive: false, keyboard: false, pane: 'names' }).addTo(g); if (used.length > 90) break; }
  };
  map.on('moveend zoomend', draw); draw();
}
function buildMap(contours) {
  map = L.map('map', { preferCanvas: true, minZoom: 10, maxZoom: 17, maxBounds: [[45.12, 6.36], [45.52, 6.78]], zoomControl: false }).setView([45.345, 6.58], 12);
  L.control.zoom({ position: 'bottomright' }).addTo(map); L.control.scale({ imperial: false }).addTo(map); map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>').addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, <a href="https://openskimap.org">OpenSkiMap</a>');
  [['ground', 210], ['cont', 390], ['pistes', 400], ['route', 450], ['names', 620], ['top', 640]].forEach(([n, z]) => { const p = map.createPane(n); p.style.zIndex = z; if (n !== 'pistes') p.style.pointerEvents = 'none'; });
  const B = [[45.151053265563384, 6.416015625], [45.490945692627314, 6.7236328125]], shade = L.imageOverlay('hillshade.jpg', B, { pane: 'ground', alt: '' }).addTo(map);
  const cr = L.canvas({ pane: 'cont' }), pr = L.canvas({ pane: 'pistes', tolerance: 8 }), N = R.net;
  const lines = m => contours.filter(c => (c[0] % 500 === 0) === m).map(c => c[1]);
  L.polyline(lines(false), { renderer: cr, color: '#8a6a43', weight: .6, opacity: .5, interactive: false }).addTo(map); L.polyline(lines(true), { renderer: cr, color: '#8a6a43', weight: 1.5, opacity: .7, interactive: false }).addTo(map);
  const click = (k, id) => e => { L.DomEvent.stopPropagation(e); if (S.pick) return picked(e.latlng); info(k, id, e.latlng); };
  N.areas.forEach(a => L.polygon(a.poly, { renderer: pr, stroke: false, fillColor: COL[a.diff] || '#5b6b76', fillOpacity: .3 }).on('click', click('run', a.run)).addTo(map));
  N.segs.forEach(s => L.polyline(s.n.map(i => N.nodes[i]), { renderer: pr, color: COL[s.diff] || '#5b6b76', weight: 2.6, opacity: .9 }).on('click', click('run', s.run)).addTo(map));
  N.lifts.forEach((l, i) => { L.polyline(l.pts, { renderer: pr, color: '#0c2233', weight: 1.8, dashArray: '7 4' }).on('click', click('lift', i)).addTo(map); [l.pts[0], l.pts[l.pts.length - 1]].forEach(p => L.circleMarker(p, { renderer: pr, radius: 2.5, stroke: false, fillColor: '#0c2233', fillOpacity: 1, interactive: false }).addTo(map)); });
  routeLayer = L.layerGroup().addTo(map); hover = L.circleMarker([45.3, 6.58], { radius: 7, color: '#fff', weight: 3, fillColor: HOT, opacity: 0, fillOpacity: 0, pane: 'top', interactive: false }).addTo(map);
  map.on('click', e => { if (S.pick) picked(e.latlng); else $('info').hidden = true; });
  if (!inClaude) { const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 17, attribution: '' }); $('base').hidden = false; $('base').addEventListener('click', () => { const on = map.hasLayer(osm); if (on) { osm.remove(); shade.addTo(map); } else { shade.remove(); osm.addTo(map); } $('base').textContent = on ? 'Street map' : 'Terrain map'; }); }
  labels(contours);
}
function picked(ll) { S.pick = null; document.body.classList.remove('pick'); say(''); S.from = point(ll.lat, ll.lng, 'Chosen point'); showMe(ll.lat, ll.lng); sync(); plan(); }

// ---------- start
const state = () => ({ from: S.from, to: S.to, vias: S.vias, max: S.max, prefer: S.prefer, avoid: [...S.avoid], limits: S.limits, leave: $('leave').value, q: $('q').value });
async function start(d) {
  try {
    const [net, con] = await Promise.all(['data/network.json', 'data/contours.json'].map(u => fetch(u).then(r => { if (!r.ok) throw Error(u); return r.json(); })));
    R = SkiRouter.create(net); buildMap(con);
    const u = new URLSearchParams(location.search), a = R.decode(u.get('from')), b = R.decode(u.get('to')); // a route shared as a link
    if (a && b && !d.from) d = { from: a, to: b, vias: (u.get('via') || '').split('_').map(R.decode).filter(Boolean), max: COL[u.get('max')] ? u.get('max') : 'black', prefer: ['easiest', 'lifts'].includes(u.get('prefer')) ? u.get('prefer') : 'fastest', leave: /^\d\d:\d\d$/.test(u.get('leave') || '') ? u.get('leave') : '',
      avoid: (u.get('avoid') || '').split('_').map(k => [k, /^(run|lift)(\d+)$/.exec(k)]).filter(([, m]) => m && net[m[1] + 's'][m[2]]).map(([k, m]) => [k, net[m[1] + 's'][m[2]].name || 'unnamed ' + m[1]]),
      limits: u.get('nolift') || u.get('in') || +u.get('steep') ? { noTypes: (u.get('nolift') || '').split('_').filter(Boolean), resorts: (u.get('in') || '').split('_').filter(Boolean), steep: +u.get('steep') || 0 } : null };
    const f = q => ({ hit: R.search(q, 1)[0] }); S.from = d.from || f('Val Thorens'); S.to = d.to || f('Courchevel 1850'); S.vias = d.vias || []; S.avoid = new Map(d.avoid || []); S.limits = d.limits || null;
    if (d.max) setOpt('max', d.max); if (d.prefer) setOpt('prefer', d.prefer); if (d.leave) $('leave').value = d.leave; if (d.q) $('q').value = d.q;
    sync(); plan();
  } catch (e) { console.error(e); $('result').innerHTML = '<p>The slope data did not load. Check your connection and reload the page.</p>'; }
}
window.claude?.hot?.snapshot?.(state);
if (window.claude?.hot?.ready) window.claude.hot.ready(d => start(d || {})); else start(window.claude?.hot?.data ?? {});
if (!inClaude && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
