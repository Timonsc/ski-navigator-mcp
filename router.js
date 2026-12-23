/* 3 Vallées router: used by the web app and by the command line tool (route.js). */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(); else root.SkiRouter = make();
})(typeof self !== 'undefined' ? self : this, function () {
  const RANK = { green: 0, blue: 1, red: 2, black: 3 };
  // Average moving speed in m/s per colour for an average skier, stops included
  const SPEED = { green: 4, blue: 5, red: 5, black: 3 };
  const TYPE = { chair_lift: 'Chairlift', gondola: 'Gondola', cable_car: 'Cable car', platter: 'Drag lift', drag_lift: 'Drag lift', magic_carpet: 'Moving carpet', rope_tow: 'Rope tow', funicular: 'Funicular' };
  const norm = s => String(s).toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\bste?\b/g, 'saint').replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(deux|two|twee|zwei)\b/g, '2').replace(/\b(trois|three|drie|drei)\b/g, '3').replace(/\b(vallee|valley|valleys|vallei|valleien|dalen|taler)\b/g, 'vallees').trim();
  const STOP = /\b(the|a|le|la|les|l|de|du|des|d|het|der|die|das|piste|pistes|slope|run|trail|lift|chairlift|chair|gondola|cable car|telesiege|telecabine|teleski|funitel|village|dorp|afdaling|stoeltjeslift)\b/g;
  const bare = s => norm(s).replace(STOP, ' ').replace(/\s+/g, ' ').trim() || norm(s);
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 3) return 9;
    let p = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); p = q; }
    return p[b.length];
  }
  const dist = (a, b) => Math.hypot((a[0] - b[0]) * 110574, (a[1] - b[1]) * 78290);

  function create(net) {
    const { nodes, segs, runs, lifts, links, areas, places } = net, n = nodes.length;
    const adj = Array.from({ length: n }, () => []);
    segs.forEach((s, si) => {
      for (let i = 1; i < s.n.length; i++) {
        const a = s.n[i - 1], b = s.n[i], d = dist(nodes[a], nodes[b]);
        adj[a].push({ to: b, k: 'run', id: s.run, seg: si, diff: s.diff, d });
        if (s.two) adj[b].push({ to: a, k: 'run', id: s.run, seg: si, diff: s.diff, d, back: 1 });
      }
    });
    areas.forEach(z => z.e.forEach(([a, b, d]) => adj[a].push({ to: b, k: 'run', id: z.run, diff: z.diff, d, area: 1 })));
    links.forEach(([a, b, d]) => { adj[a].push({ to: b, k: 'link', d }); adj[b].push({ to: a, k: 'link', d }); });
    lifts.forEach((l, li) => {
      for (let i = 1; i < l.n.length; i++) {
        const f = 1 / (l.n.length - 1);
        adj[l.n[i - 1]].push({ to: l.n[i], k: 'lift', id: li, d: l.len * f, min: l.mins * f });
        if (l.down) adj[l.n[i]].push({ to: l.n[i - 1], k: 'lift', id: li, d: l.len * f, min: l.mins * f, back: 1 });
      }
    });

    const secs = (e, a) => {
      if (e.k === 'lift') return (e.min + lifts[e.id].wait) * 60;
      const dz = nodes[e.to][2] - nodes[a][2];
      if (e.k === 'link') return dz > 0 ? e.d / 1.1 + dz * 6 : e.d / (dz < -.04 * e.d ? 2.5 : 1.4);
      const up = Math.max(0, dz), flat = dz > -.03 * e.d;
      return (e.back && dz > 0 ? e.d / 1 : e.d / (flat ? 2.2 : SPEED[e.diff] || 4)) + (e.back ? up * 6 : 0);
    };
    const runTop = runs.map(() => null), runEnd = runs.map(() => null);
    segs.forEach(s => {
      const a = s.n[0], b = s.n[s.n.length - 1];
      if (runTop[s.run] === null || nodes[a][2] > nodes[runTop[s.run]][2]) runTop[s.run] = a;
      if (runEnd[s.run] === null || nodes[b][2] < nodes[runEnd[s.run]][2]) runEnd[s.run] = b;
    });
    areas.forEach(z => z.e.forEach(([a, b]) => {
      if (runTop[z.run] === null || nodes[a][2] > nodes[runTop[z.run]][2]) runTop[z.run] = a;
      if (runEnd[z.run] === null || nodes[b][2] < nodes[runEnd[z.run]][2]) runEnd[z.run] = b;
    }));

    // Search index
    const index = [];
    places.forEach((p, i) => index.push({ kind: p.kind, id: i, name: p.name, keys: [p.name, ...p.alias], sub: { village: 'Village', summit: 'Summit', restaurant: 'Restaurant', peak: 'No lift to it, so the closest point on the slopes' }[p.kind] || 'Place' }));
    lifts.forEach((l, i) => l.name && index.push({ kind: 'lift', id: i, name: l.name, keys: [l.name, l.official || l.name, ...(l.code ? [l.code] : [])], sub: `${TYPE[l.type]}, ${l.resort}`, resort: l.resort }));
    runs.forEach((r, i) => r.name && runTop[i] !== null && index.push({ kind: 'run', id: i, name: r.name, keys: [r.name, r.official || r.name], sub: `${r.diff ? r.diff[0].toUpperCase() + r.diff.slice(1) + ' run' : 'Run'}, ${r.resort}`, resort: r.resort, diff: r.diff }));
    index.forEach(x => { x.full = [...new Set(x.keys.map(norm))]; x.bare = [...new Set(x.keys.map(bare))]; });
    const PRI = { village: 9, summit: 6, place: 6, peak: 4, restaurant: 2, lift: 3, run: 0 };

    function search(q, limit = 8) {
      const wantLift = /\b(lift|chair|chairlift|gondola|telesiege|telecabine|funitel|cable car|stoeltjeslift)\b/.test(norm(q)), wantRun = /\b(run|slope|piste|trail|afdaling)\b/.test(norm(q));
      const f = norm(q), b = bare(q); if (!f) return [];
      // "Sommet de la Saulire", "Vizelle peak", "restaurant Cap Horn": also look without the word for the kind of place
      const KIND = /\b(sommet|summit|peak|top|pic|gipfel|piek|bergtop|restaurant|resto|refuge|hutte?|berghut)\b/g, wantFood = /\b(restaurant|resto|refuge|hutte?|berghut)\b/.test(f), rest = f.replace(KIND, ' ').replace(/\b(of|van)\b/g, ' ').replace(/\s+/g, ' ').trim(), short = rest && rest !== f ? [rest, bare(rest)] : null;
      const out = [];
      for (const x of index) {
        const fit = (f, b) => { let s = 0;
        for (const k of x.full) { if (k === f) s = Math.max(s, 100); else if (k.startsWith(f)) s = Math.max(s, 78 - Math.min(20, k.length - f.length)); }
        for (const k of x.bare) {
          if (k === b) s = Math.max(s, 95);
          else if (k.startsWith(b)) s = Math.max(s, 74 - Math.min(20, k.length - b.length));
          else if (b.length > 2 && (' ' + k).includes(' ' + b)) s = Math.max(s, 58);
          else if (k.length > 3 && (' ' + b + ' ').includes(' ' + k + ' ')) s = Math.max(s, 50 + k.length);
          else if (b.length > 3) { const d = lev(b, k); if (d <= Math.max(1, Math.floor(b.length / 4))) s = Math.max(s, 72 - d * 8); }
        }
        return s; };
        let s = fit(f, b); if (short) { const t = fit(...short); if (t) s = Math.max(s, t - 8 + (wantFood ? (x.kind === 'restaurant' ? 45 : 0) : x.kind === 'summit' || x.kind === 'peak' ? 20 : 0)); }
        if (!s) continue;
        s += PRI[x.kind] * .6; if (wantLift && x.kind === 'lift') s += 25; if (wantRun && x.kind === 'run') s += 25;
        if (x.resort && !x.full.includes(f) && norm(x.resort).split(' ').some(w => w.length > 4 && f.includes(w))) s += 8;
        out.push({ ...x, score: s });
      }
      return out.sort((a, b) => b.score - a.score || a.name.length - b.name.length).slice(0, limit);
    }

    // A place whose full name was typed, such as "top of the 3 Vallées", so that "top of" is not read as the end of a lift
    const named = q => { const h = search(q, 1)[0]; return h && h.score >= 98 && !['lift', 'run'].includes(h.kind) ? h : null; };

    // Turn a search hit or a coordinate into start or end points on the network: [[node, seconds]]
    function anchor(x, role, end) {
      if (x.kind === 'point') {
        const c = []; for (let i = 0; i < n; i++) { const d = dist(nodes[i], x.at); if (d < 3000) c.push([i, d]); }
        c.sort((a, b) => a[1] - b[1]); if (!c.length) return [];
        const r = Math.max(60, c[0][1] + 40); return c.filter(v => v[1] <= r).slice(0, 25).map(([i, d]) => [i, d / 1.1]);
      }
      if (x.kind === 'lift') { const l = lifts[x.id]; return [[end === 'top' ? l.n[l.n.length - 1] : l.n[0], 0]]; }
      if (x.kind === 'run') return [[end === 'bottom' ? runEnd[x.id] : runTop[x.id], 0]];
      const p = places[x.id].node, o = []; // a village covers its lift bases and nearby run ends
      const R = x.kind === 'village' ? 260 : 130;
      for (let i = 0; i < n; i++) { const d = dist(nodes[i], nodes[p]); if (d < R && Math.abs(nodes[i][2] - nodes[p][2]) < 40) o.push([i, d / 1.2]); }
      return o;
    }

    // Opening hours "09:15 16:30" as seconds after midnight
    const spans = new Map(), span = h => { if (!spans.has(h)) spans.set(h, h.split(' ').map(t => { const [a, b] = t.split(':').map(Number); return (a * 60 + b) * 60; })); return spans.get(h); };
    function explore(from, to, o) {
      const max = RANK[o.max || 'black'], avoid = o.avoid || new Set(), pref = o.prefer || 'fastest', noTypes = new Set(o.noTypes || []), tired = o.tired || new Set(), only = o.resorts?.length ? new Set(o.resorts) : null, steep = o.steep || Infinity;
      const cost = new Float64Array(n).fill(Infinity), time = new Float64Array(n).fill(Infinity), rides = new Uint8Array(n), prev = new Int32Array(n).fill(-1), via = new Array(n), H = [];
      const push = (c, v) => { let i = H.length; H.push([c, v]); while (i) { const p = (i - 1) >> 1; if (H[p][0] <= H[i][0]) break; [H[p], H[i]] = [H[i], H[p]]; i = p; } };
      const pop = () => { const t = H[0], l = H.pop(); if (H.length) { H[0] = l; let i = 0; for (;;) { let m = i, a = 2 * i + 1; if (a < H.length && H[a][0] < H[m][0]) m = a; if (a + 1 < H.length && H[a + 1][0] < H[m][0]) m = a + 1; if (m === i) break; [H[m], H[i]] = [H[i], H[m]]; i = m; } } return t; };
      const goal = new Map(to || []); let best = Infinity, end = -1;
      from.forEach(([v, c]) => { if (c < cost[v]) { cost[v] = time[v] = c; push(c, v); } });
      while (H.length) {
        const [c, v] = pop(); if (c > cost[v]) continue; if (c >= best) break;
        if (goal.has(v) && c + goal.get(v) < best) { best = c + goal.get(v); end = v; }
        for (const e of adj[v]) {
          let real = secs(e, v), w = real;
          if (e.k === 'run') {
            const r = e.diff ? RANK[e.diff] : 1; if (r > max || avoid.has('run' + e.id) || (only && runs[e.id].name && !only.has(runs[e.id].resort)) || (steep < Infinity && (e.seg === undefined ? r > 1 : segs[e.seg].pitch > steep))) continue;
            if (runs[e.id].free) w = w * 8 + 600; // off-piste itineraries only when there is no other way
            if (pref === 'easiest') w *= [1, 1.2, 3, 8][r];
            if (e.area) w += 8;
            if (o.clock !== undefined && runs[e.id].hours && o.clock + time[v] > span(runs[e.id].hours)[1]) continue;
            if (tired.has('run' + e.id)) w *= 2.2;
          } else if (e.k === 'lift') {
            const l = lifts[e.id]; if (avoid.has('lift' + e.id) || noTypes.has(l.type) || (only && !only.has(l.resort)) || (l.status && /off season/i.test(l.status))) continue;
            if (o.clock !== undefined && l.hours && !(via[v]?.k === 'lift' && via[v].id === e.id)) { // o.clock: seconds after midnight at the start
              const at = o.clock + time[v], [open, close] = span(l.hours); if (at > close) continue; if (at < open) { real += open - at; w += open - at; }
            }
            if (tired.has('lift' + e.id)) w *= 2.2;
            if (o.tidy && l.type === 'magic_carpet') w += 420;
            if (e.back) w += 600; // riding down is a last resort
            if (pref === 'lifts') w += 900;
          } else w = w * (e.d > 40 || real > 60 ? 3 : 1) + 12; // walking is a last resort
          if (c + w < cost[e.to]) { cost[e.to] = c + w; time[e.to] = time[v] + real; rides[e.to] = rides[v] + (e.k === 'lift' && !(via[v]?.k === 'lift' && lifts[via[v].id].name === lifts[e.id].name)); prev[e.to] = v; via[e.to] = e; push(c + w, e.to); }
        }
      }
      return { end, prev, via, time, rides, cost };
    }
    function leg(from, to, o) {
      const { end, prev, via, time } = explore(from, to, o);
      if (end < 0) return null;
      const path = []; for (let v = end; prev[v] >= 0; v = prev[v]) path.push([prev[v], via[v], v]);
      return { start: end >= 0 && path.length ? path[path.length - 1][0] : end, end, path: path.reverse(), sec: time[end] };
    }

    // The longest full descent of one run, from its top, staying on that run
    const descents = new Map();
    function descent(id) {
      if (descents.has(id)) return descents.get(id);
      const own = new Set(), into = new Set();
      segs.forEach(s => s.run === id && s.n.forEach((v, i) => { own.add(v); if (i) into.add(v); })); areas.forEach(z => z.run === id && z.e.forEach(([a, b]) => { own.add(a); own.add(b); into.add(b); }));
      let best = null;
      for (const a of new Set([runTop[id], ...[...own].filter(v => !into.has(v))])) {
        if (a == null) continue;
        const D = new Map([[a, 0]]), P = new Map(), Q = [a];
        while (Q.length) {
          let k = 0; for (let i = 1; i < Q.length; i++) if (D.get(Q[i]) < D.get(Q[k])) k = i; const v = Q.splice(k, 1)[0];
          for (const e of adj[v]) { if (e.back || !own.has(e.to) || !(e.k === 'run' && e.id === id || e.k === 'link')) continue; const d = D.get(v) + e.d + (e.k === 'link' ? 30 : 0); if (d < (D.get(e.to) ?? Infinity)) { if (!D.has(e.to) || !Q.includes(e.to)) Q.push(e.to); D.set(e.to, d); P.set(e.to, [v, e]); } }
        }
        for (const [v, d] of D) if (nodes[v][2] < nodes[a][2] && (!best || d > best.len)) best = { len: d, a, b: v, P };
      }
      if (best) { const path = []; for (let v = best.b; v !== best.a;) { const [u, e] = best.P.get(v); path.push([u, e, v]); v = u; } path.reverse(); best = { start: best.a, end: best.b, path, len: Math.round(path.reduce((t, x) => t + (x[1].k === 'run' ? x[1].d : 0), 0)), drop: nodes[best.a][2] - nodes[best.b][2], sec: path.reduce((t, x) => t + secs(x[1], x[0]), 0) }; }
      descents.set(id, best); return best;
    }

    function describe(legs) {
      const steps = [];
      let grp = 0;
      legs.forEach((g, gi) => { if (g.fresh) grp++; g.path.forEach(([a, e, b]) => {
        const id = e.k === 'link' ? -1 : e.id; let s = steps[steps.length - 1];
        const unnamed = e.k === 'run' && !runs[id].name;
        const same = s && s.grp === grp && s.k === e.k && (s.id === id && (e.k !== 'lift' || !s.back === !e.back) || (e.k === 'run' && unnamed && s.unnamed && s.diff === e.diff));
        if (!same) { s = { k: e.k, id, grp, leg: gi, diff: e.diff, unnamed, back: e.back, pts: [a], len: 0, sec: 0 }; steps.push(s); }
        if (e.k === 'run' && e.diff && (!s.diff || RANK[e.diff] > RANK[s.diff])) s.diff = e.diff;
        s.pts.push(b); s.len += e.d; s.sec += secs(e, a);
      }); });
      // Drop link hops, then join a run that was only interrupted by a hop
      const out = [];
      for (const s of steps) {
        const p = out[out.length - 1];
        if (s.k === 'link' && s.len < 90) { if (p && p.grp === s.grp) { p.pts.push(...s.pts.slice(1)); p.sec += s.sec; } else out.push(s); continue; }
        if (p && p.grp === s.grp && p.k === s.k && s.k === 'run' && (p.id === s.id || (p.unnamed && s.unnamed && p.diff === s.diff))) { p.pts.push(...s.pts.slice(1)); p.len += s.len; p.sec += s.sec; continue; }
        out.push(s);
      }
      if (out.length > 1 && out[0].grp === out[1].grp && out[0].k === 'link' && out[0].len < 90) { out[1].pts.unshift(...out[0].pts.slice(0, -1)); out[1].sec += out[0].sec; out.shift(); }
      // Fold short connectors into the neighbouring run, unless they are harder than it
      const isRun = s => s && s.k === 'run', small = s => isRun(s) && (s.len < 140 || (s.unnamed && s.len < 260)), rk = s => s.diff ? RANK[s.diff] : 0;
      for (let go = true; go;) {
        go = false;
        for (let i = 0; i < out.length; i++) {
          const s = out[i], p = out[i - 1]?.grp === s.grp ? out[i - 1] : null, q = out[i + 1]?.grp === s.grp ? out[i + 1] : null;
          if (isRun(p) && isRun(s) && p.id === s.id) { p.pts.push(...s.pts.slice(1)); p.len += s.len; p.sec += s.sec; out.splice(i, 1); go = true; break; }
          if (p && p.k === 'lift' && s.k === 'lift' && lifts[p.id].name === lifts[s.id].name && !p.back === !s.back) { p.pts.push(...s.pts.slice(1)); p.len += s.len; p.sec += s.sec - lifts[s.id].wait * 60; out.splice(i, 1); go = true; break; }
          if (!small(s)) continue;
          if (isRun(p) && !small(p) && rk(p) >= rk(s)) { p.pts.push(...s.pts.slice(1)); p.len += s.len; p.sec += s.sec; }
          else if (isRun(q) && (rk(q) >= rk(s) || s.len < 40)) { q.pts.unshift(...s.pts.slice(0, -1)); q.len += s.len; q.sec += s.sec; }
          else if (isRun(p) && rk(p) >= rk(s)) { p.pts.push(...s.pts.slice(1)); p.len += s.len; p.sec += s.sec; }
          else continue;
          out.splice(i, 1); go = true; break;
        }
      }
      return out.map(s => {
        const z = s.pts.map(i => nodes[i][2]), up = z[z.length - 1] - z[0];
        const base = { kind: s.k === 'link' ? 'walk' : s.k, id: s.id, group: s.grp, len: Math.round(s.len), min: s.sec / 60, dz: Math.round(up), from: z[0], to: z[z.length - 1], line: s.pts.map(i => nodes[i]) };
        if (s.k === 'lift') { const l = lifts[s.id]; return { ...base, name: l.name || 'Unnamed lift', type: TYPE[l.type], down: !!s.back, hours: l.hours, status: l.status, resort: l.resort }; }
        if (s.k === 'run') { const r = runs[s.id]; return { ...base, name: r.name || `Unnamed ${s.diff || ''} link`.replace('  ', ' '), unnamed: s.unnamed, diff: s.diff, free: !!r.free, hours: r.hours, status: r.status, resort: r.resort }; }
        return { ...base, name: 'Walk or skate across' };
      });
    }

    // A stop that is done from start to end: ski a whole run, or ride a lift up
    function forced(s) {
      if (s.ski && s.hit.kind === 'run') return descent(s.hit.id);
      if (!s.ride || s.hit.kind !== 'lift') return null;
      const l = lifts[s.hit.id], path = l.n.slice(1).map((b, i) => [l.n[i], adj[l.n[i]].find(e => e.k === 'lift' && e.id === s.hit.id && !e.back), b]);
      return { start: l.n[0], end: l.n[l.n.length - 1], path, len: 0, drop: 0, sec: (l.mins + l.wait) * 60, lift: 1 };
    }
    function route(stops, o = {}) {
      // stops: [{hit, end, ski}] with end 'top' or 'bottom' (optional); ski: true skis the whole run
      const legs = [], late = (x, t) => o.clock !== undefined && x.hours && o.clock + t > span(x.hours)[1]; let from = anchor(stops[0].hit, 'from', stops[0].end), t = 0;
      if (!from.length) return { error: 'far' };
      for (let i = 1; i < stops.length; i++) {
        const full = forced(stops[i]), fresh = !!(stops[i - 1].stay || stops[i - 1].notBefore);
        const g = leg(from, full ? [[full.start, 0]] : anchor(stops[i].hit, 'to', stops[i].end), o.clock === undefined ? o : { ...o, clock: o.clock + t });
        if (!g) return { error: 'none', at: i };
        legs.push({ ...g, fresh }); t += g.sec; from = [[g.path.length ? g.end : from[0][0], 0], ...(full ? [] : anchor(stops[i].hit, 'to', stops[i].end))]; // leave a village from any of its lifts
        if (full) { if (late(stops[i].ride ? lifts[stops[i].hit.id] : runs[stops[i].hit.id], t)) return { error: 'none', at: i }; legs.push(full); from = [[full.end, 0]]; t += full.sec; }
        t = Math.max(t, stops[i].notBefore || 0) + (stops[i].stay || 0);
      }
      const used = new Map(); legs.forEach(g => g.path.forEach(([, e]) => e.k !== 'link' && used.set(e.k + e.id, (used.get(e.k + e.id) || 0) + e.d)));
      const steps = describe(legs), sum = (f, g) => steps.filter(f).reduce((t, s) => t + g(s), 0);
      return {
        steps, used, min: sum(() => true, s => s.min), lifts: steps.filter(s => s.kind === 'lift').length,
        ski: sum(s => s.kind === 'run', s => s.len), drop: sum(s => s.kind === 'run', s => Math.max(0, -s.dz)), climb: sum(s => s.kind === 'lift', s => Math.max(0, s.dz)),
        hardest: steps.reduce((m, s) => s.diff && RANK[s.diff] > (m ? RANK[m] : -1) ? s.diff : m, null)
      };
    }

    // "from Val Thorens to Courchevel via Saulire, no black runs" in English, Dutch, French or German
    function parse(text) {
      let t = ' ' + text.trim().replace(/[?!]+/g, ' ').replace(/\s+/g, ' ') + ' '; const o = {};
      const C = { green: 'green|groene?|vertes?|verts?|grüne?n?', blue: 'blue|blauwe?|bleue?s?|blaue?n?', red: 'red|rode|rood|rouges?|rote?n?', black: 'black|zwarte?|noire?s?|schwarze?n?' }, order = ['green', 'blue', 'red', 'black'];
      const lim = c => { if (!o.max || RANK[c] < RANK[o.max]) o.max = c; };
      const RUN = '(?:\\s*(?:runs?|slopes?|pistes?n?|trails?|afdalingen))?';
      const strip = (re, f) => { t = t.replace(new RegExp(re, 'giu'), (...m) => { f(...m); return ' '; }); };
      order.forEach((c, i) => {
        strip(`[,;]?\\s*(?:and\\s+|en\\s+|et\\s+|und\\s+)?(?<=[\\s,;])(?:only|just|max(?:imum)?|alleen|enkel|seulement|uniquement|nur|up to)\\s+(?:pistes?\\s+)?(?:${C[c]})(?![\\p{L}])${RUN}`, () => lim(c));
        if (i) strip(`[,;]?\\s*(?:and\\s+|en\\s+|et\\s+|und\\s+)?(?<=[\\s,;])(?:no|without|avoid(?:ing)?|geen|zonder|vermijd|pas de|sans|évite[rz]?|ohne|keine)\\s+(?:any\\s+)?(?:pistes?\\s+)?(?:${C[c]})(?:\\s+(?:or|and|of|en|ou|et|oder|und)\\s+(?:${order.slice(1).map(k => C[k]).join('|')}))?(?![\\p{L}])${RUN}`, m => order.forEach((k, j) => { if (j && new RegExp(`(?<![\\p{L}])(?:${C[k]})(?![\\p{L}])`, 'iu').test(m)) lim(order[j - 1]); }));
      });
      strip(`[,;]?\\s*(?<=[\\s,;])(?:(?:the|de|le|la|der)\\s+)?(?:easiest|easy|makkelijkste|makkelijk|facile|einfachste)(?:\\s+(?:way|route|weg|chemin))?(?![\\p{L}])`, () => o.prefer = 'easiest');
      strip(`[,;]?\\s*(?<=[\\s,;])(?:(?:with\\s+)?(?:the\\s+)?(?:fewest|least)\\s+lifts|(?:met\\s+)?(?:zo\\s+)?(?:min mogelijk|minste)\\s+liften)(?![\\p{L}])`, () => o.prefer = 'lifts');
      strip(`[,;]?\\s*(?<=[\\s,;])(?:(?:the|de|le|la)\\s+)?(?:fastest|quickest|snelste|schnellste|rapide)(?:\\s+(?:way|route|weg|chemin))?(?![\\p{L}])`, () => o.prefer = 'fastest');
      t = t.replace(/[.,;]+\s*$/, ' ').replace(/\b(top|bovenkant|onderkant|bottom)\s+van\s+/giu, '$1 of ');
      const W = {
        from: "from|i am at|i'm at|i am on|i'm on|i am in|i'm in|starting at|starting from|start at|vanaf|vanuit|van|ik ben bij|ik ben in|ik ben op|ik sta bij|depuis|je suis à|von|ab|ich bin in|ich bin bei",
        to: "to|towards|naar|tot|jusqu'à|jusqu'a|vers|à|nach|zu|zum|zur",
        via: "via|through|over|past|stopping at|langs|en passant par|über"
      };
      if (/^\s*de\s.+\s(à|vers|jusqu)/iu.test(t)) t = t.replace(/^\s*de\s/i, ' depuis ');
      const re = new RegExp(`(?<=[\\s,])(${W.from}|${W.to}|${W.via})\\s+`, 'giu'), kind = w => { w = w.toLowerCase(); for (const k in W) if (W[k].split('|').includes(w)) return k; };
      const marks = [...t.matchAll(re)], parts = [];
      // "to get to X", "how do I go to": keep the last marker before each name
      marks.forEach((m, i) => { const s = m.index + m[0].length, e = i + 1 < marks.length ? marks[i + 1].index : t.length; parts.push({ k: kind(m[1]), q: t.slice(s, e) }); });
      const FILL = /\b(i want|i would like|i'd like|i need|want|go|get|ski|how|do i|can i|please|bring me|take me|navigate|route|and|ik wil|wil ik|ik|wil|graag|hoe kom|gaan|skiën|je veux|aller|ich will|ich möchte|then|dan|en)\b/giu;
      const clean = q => q.replace(FILL, ' ').replace(/[,;.]+/g, ' ').replace(/\s+/g, ' ').trim();
      const spot = q => {
        if (named(clean(q))) return { q: clean(q) };
        let end; const c = clean(q).replace(/\b(?:the\s+|de\s+)?(top|bottom|bovenkant|onderkant|base|foot)(?:\s+station)?(?:\s+(?:of|van|de|du|station))?\b/i, (m, w) => { end = /top|boven/i.test(w) ? 'top' : 'bottom'; return ' '; }).trim();
        return { q: c, end };
      };
      const HERE = /^(here|my (current )?(location|position)|current (location|position)|where i am|hier|mijn (huidige )?(locatie|positie)|ici|ma position|meine(m)? (standort|position))$/i;
      let from = null, to = null; const vias = [];
      for (const p of parts) { const s = spot(p.q); if (!s.q) continue; s.here = HERE.test(s.q); if (p.k === 'from') from = s; else if (p.k === 'via') vias.push(s); else to = s; }
      if (!parts.length) { const s = spot(t); if (s.q) to = s; }
      else if (!from && marks[0] && kind(marks[0][1]) === 'to') { const s = spot(t.slice(0, marks[0].index)); if (s.q && search(s.q, 1)[0]?.score > 60) from = s; }
      if (from?.here) from = { here: true };
      return { from, to, vias, options: o };
    }
    const KEY = { p: 'place', l: 'lift', r: 'run' };
    // Links get passed on, so a position is moved to the nearest point on a run or lift
    const snap = at => { let b = at, d = 3000; for (const p of nodes) { const x = dist(p, at); if (x < d) { d = x; b = p; } } return [b[0], b[1]]; };
    const code = s => s.hit.kind === 'here' ? 'here' : s.hit.kind === 'point' ? snap(s.hit.at).map(v => (+v).toFixed(5)).join(',') : (s.hit.kind === 'lift' ? 'l' : s.hit.kind === 'run' ? 'r' : 'p') + s.hit.id + (s.end === 'top' ? 't' : s.end === 'bottom' ? 'b' : s.ski ? 's' : s.ride ? 'r' : '');
    function decode(c) {
      let m = /^(-?\d+\.\d+),(-?\d+\.\d+)$/.exec(c || ''); if (m) return { hit: { kind: 'point', at: [+m[1], +m[2]], name: 'Chosen point' } };
      m = /^([plr])(\d+)([tbsr]?)$/.exec(c || ''); if (!m) return null; const k = KEY[m[1]], id = +m[2];
      const hit = index.find(x => x.id === id && (k === 'place' ? !['lift', 'run'].includes(x.kind) : x.kind === k)); return hit ? { hit, ...(m[3] === 't' ? { end: 'top' } : m[3] === 'b' ? { end: 'bottom' } : m[3] === 's' ? { ski: true } : m[3] === 'r' ? { ride: true } : {}) } : null;
    }
    const link = (stops, o = {}, base = '') => `${base}?from=${code(stops[0])}&to=${code(stops[stops.length - 1])}${stops.length > 2 ? '&via=' + stops.slice(1, -1).map(code).join('_') : ''}${o.max ? '&max=' + o.max : ''}${o.prefer ? '&prefer=' + o.prefer : ''}${o.leave ? '&leave=' + o.leave : ''}${o.avoid?.size ? '&avoid=' + [...o.avoid].join('_') : ''}${o.noTypes?.length ? '&nolift=' + o.noTypes.join('_') : ''}${o.resorts?.length ? '&in=' + o.resorts.map(encodeURIComponent).join('_') : ''}${o.steep ? '&steep=' + o.steep : ''}${o.skip?.length ? '&skip=' + o.skip.join('_') : ''}`;
    // Items in a set that lead from the reached part of the network to the rest
    function frontier(time, set) { const f = new Set(); adj.forEach((A, v) => { if (time[v] < Infinity) for (const e of A) if (e.k !== 'link' && time[e.to] === Infinity && set.has(e.k + e.id)) f.add(e.k + e.id); }); return [...f]; }
    return { explore, named, frontier, span, anchor, descent, forced, code, decode, link, net, search, route, parse, runTop, runEnd, dist, norm, RANK, TYPE };
  }
  return { create, norm, dist };
});
