/* Plans tours on top of router.js from any mix of goals, limits, fixed stops and times.
   stops: [start, ...fixed stops in order, end]; a stop may have stay, notBefore and by (seconds after the start), ski (whole run) or ride (whole lift)
   goal: need {black: 3}, needRuns, needKm, needDrop, maximise 'distance' | 'vertical' | 'variety' | 'steepness', repeats,
         run filter pick(id, run, descent), limit and soft in seconds (fill up to soft, never pass limit), maxLifts, targetKm, tired (ids to use less)
   o: network limits for router.js (max, avoid, noTypes, resorts, steep, prefer, clock) */
const RANK = { green: 0, blue: 1, red: 2, black: 3 }, MIN_LEN = 300;
const random = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// Real duration in seconds of a route from router.js, pauses included
function duration(r, stops) {
  const breaks = stops.filter((s, i) => i && (s.stay || s.notBefore)); let t = 0;
  for (let g = 0; g <= breaks.length; g++) { for (const s of r.steps) if (s.group === g) t += s.min * 60; const b = breaks[g]; if (b) t = Math.max(t, b.notBefore || 0) + (b.stay || 0); }
  return t;
}
function planTour(R, stops, goal, full) {
  const { clock, ...rest } = full, o = goal.maximise || goal.targetKm ? { ...rest, tidy: true } : rest;
  const { net } = R, need = goal.need || {}, limit = goal.limit || Infinity, tired = o.tired || new Set(), colours = Object.keys(need).filter(c => need[c] > 0);
  const from = stops[0], to = stops[stops.length - 1], begin = R.anchor(from.hit, 'from', from.end);
  if (!begin.length) return { error: 'far' };
  const mk = (s, i) => { const f = R.forced(s); return { fixed: true, order: i, stop: s, d: f, top: f ? [[f.start, 0]] : R.anchor(s.hit, 'to', s.end), sec: f ? f.sec : 0, len: f?.len || 0, drop: f?.drop || 0, rides: f?.lift ? 1 : 0, diff: s.ski ? net.runs[s.hit.id].diff : null, id: s.ski ? s.hit.id : null, out: f ? [[f.end, 0]] : null }; };
  const fixed = stops.slice(1).map(mk), last = fixed[fixed.length - 1]; if (fixed.some(f => !f.top.length)) return { error: 'far' };
  const row = x => R.explore(x.out || x.top, null, o), R0 = R.explore(begin, null, o); fixed.slice(0, -1).forEach(f => f.row = row(f));
  const hop = (r, c) => { let b = Infinity, v = -1; for (const [n, x] of c.top) if (r.time[n] + x < b) { b = r.time[n] + x; v = n; } return b === Infinity ? null : [b, r.rides[v], r.cost[v] - r.time[v], v]; };
  // Candidate runs that match the filter
  const wants = goal.maximise || goal.needRuns || goal.needKm || goal.needDrop || goal.targetKm, names = new Set(fixed.filter(f => f.id !== null).map(f => net.runs[f.id].name + net.runs[f.id].resort)), pool = [];
  if (wants || colours.length) net.runs.forEach((r, id) => {
    if (!r.name || (r.free && !goal.offPiste) || (o.avoid && o.avoid.has('run' + id)) || /off season/i.test(r.status || '') || (o.resorts?.length && !o.resorts.includes(r.resort))) return;
    const d = R.descent(id); if (!d || d.len < MIN_LEN || R0.time[d.start] + d.sec > limit) return;
    if (d.path.some(([, e]) => (e.diff && RANK[e.diff] > RANK[o.max || 'black']) || (o.steep && e.seg !== undefined && net.segs[e.seg].pitch > o.steep)) || !goal.pick(id, r, d)) return;
    pool.push({ id, key: r.name + r.resort, diff: r.diff, d, top: [[d.start, 0]], out: [[d.end, 0]], sec: d.sec, len: d.len, drop: d.drop, rides: 0 });
  });
  const steep = c => c.steep ??= Math.max(0, ...net.segs.filter(s => s.run === c.id).map(s => s.pitch));
  const fresh = c => tired.has('run' + c.id) ? .25 : 1, value = c => fresh(c) * (goal.maximise === 'vertical' ? c.drop * 6 : goal.maximise === 'variety' ? 1000 : goal.maximise === 'steepness' ? c.drop * steep(c) / 8 : c.len);
  const worth = c => value(c) / (1200 + R0.time[c.d.start]); pool.sort((a, b) => worth(b) - worth(a));
  const cands = []; const cap = wants ? 80 : 0, per = {}; pool.forEach(c => { if (names.has(c.key)) return; per[c.diff] = (per[c.diff] || 0) + 1; if (cands.length < cap || (colours.includes(c.diff) && per[c.diff] <= 60)) { names.add(c.key); cands.push(c); } });
  cands.forEach(c => { c.row = row(c); });
  let cap_t = Infinity, cap_l = Infinity;
  // Walk through a sequence: null when a deadline, the time limit or the lift limit is broken
  // Opening hours along the way of a hop: the latest start that catches everything, and the earliest that waits nowhere
  const hoursOf = (k, id) => { const h = net[k + 's'][id].hours; return h ? R.span(h) : null; };
  const span = (r, v) => { r.span ??= new Map(); let s = r.span.get(v); if (!s) { let last = Infinity, first = 0; for (let x = v; r.prev[x] >= 0; x = r.prev[x]) { const e = r.via[x], h = e.k !== 'link' && hoursOf(e.k, e.id), at = r.time[r.prev[x]]; if (h) { last = Math.min(last, h[1] - at); if (e.k === 'lift') first = Math.max(first, h[0] - at); } } r.span.set(v, s = [last, first]); } return s; };
  const walk = (seq, hard = true, hours = clock !== undefined) => {
    let t = 0, lifts = 0, r = R0, waited = 0, pen = 0;
    for (const c of seq) {
      const h = hop(r, c); if (!h) return null;
      if (hours) { const [end, start] = span(r, h[3]), at = clock + t; if (hard && at > end) return null; if (at < start) { t += start - at; waited += start - at; } }
      t += h[0]; lifts += h[1] + c.rides; pen += h[2];
      const s = c.stop; if (s) { if (s.notBefore && t < s.notBefore) { waited += s.notBefore - t; t = s.notBefore; } if (hard && s.by && t > s.by) return null; t += s.stay || 0; }
      if (hours && hard && c.key && c.sec) { const h = hoursOf('run', c.id); if (h && clock + t > h[1]) return null; }
      t += c.sec; r = c.row;
    }
    return hard && (t > cap_t || lifts > cap_l) ? null : { t, lifts, waited, pen };
  };
  // Metres' worth of lifts taken again and runs skied again, connections included
  const items = (r, v) => { r.memo ??= new Map(); if (!r.memo.has(v)) { const l = new Set(), m = new Map(); for (let x = v; r.prev[x] >= 0; x = r.prev[x]) { const e = r.via[x]; if (e.k === 'lift') l.add(e.id); else if (e.k === 'run' && net.runs[e.id].name) m.set(e.id, (m.get(e.id) || 0) + e.d); } r.memo.set(v, [l, m]); } return r.memo.get(v); };
  const again = seq => { const L = new Set(), M = new Set(); let r = R0, p = 0; for (const c of seq) { const h = hop(r, c), [l, m] = items(r, h[3]); for (const i of l) { if (L.has(i)) p += 500; L.add(i); } for (const [i, d] of m) { if (M.has(i) && d > 150) p += d; if (d > 150) M.add(i); } if (c.id !== null) { if (M.has(c.id)) p += c.len; M.add(c.id); } r = c.row; } return p; };
  const sum = (seq, k) => seq.reduce((s, c) => s + c[k], 0), count = (seq, k) => seq.reduce((n, c) => n + (c.diff === k), 0), runs = seq => seq.filter(c => c.diff !== null).length;
  const open = seq => ({ colours: colours.filter(k => count(seq, k) < need[k]), runs: (goal.needRuns || 0) > runs(seq), km: (goal.needKm || 0) * 1000 > sum(seq, 'len'), drop: (goal.needDrop || 0) > sum(seq, 'drop') });
  const score = seq => {
    const w = walk(seq); if (!w) return -Infinity; let s = 0;
    for (const k of colours) s += Math.min(need[k], count(seq, k)) / need[k]; if (goal.needRuns) s += Math.min(1, runs(seq) / goal.needRuns); if (goal.needKm) s += Math.min(1, sum(seq, 'len') / 1000 / goal.needKm); if (goal.needDrop) s += Math.min(1, sum(seq, 'drop') / goal.needDrop);
    if (goal.targetKm) return s * 1e7 - Math.abs(sum(seq, 'len') - goal.targetKm * 1000) * 3 - w.t;
    return s * 1e7 + (goal.maximise ? seq.reduce((v, c) => v + (c.diff !== null && !c.fixed ? value(c) : 0), 0) - w.t / 100 - w.waited / 2 - w.pen - (goal.repeats ? 0 : again(seq)) : -w.t - w.pen);
  };
  const place = (seq, c) => { let best = null; for (let i = 0; i < seq.length; i++) { if (goal.repeats && (seq[i] === c || seq[i - 1] === c) && cands.length > 3) continue; const s = [...seq.slice(0, i), c, ...seq.slice(i)], w = walk(s); if (w && (!best || w.t - w.waited < best.w.t - best.w.waited)) best = { s, w }; } return best; };
  const grow = (seq, rnd) => {
    let w = walk(seq); if (!w) return seq;
    for (;;) {
      const n = open(seq), any = n.colours.length || n.runs || n.km || n.drop; let pick = null;
      if (!any && !goal.maximise && !(goal.targetKm && sum(seq, 'len') < goal.targetKm * 1000 - 400)) return seq;
      for (const c of cands) {
        if (!goal.repeats && seq.includes(c)) continue;
        const gain = n.colours.length ? (n.colours.includes(c.diff) ? 1000 * fresh(c) : 0) : n.runs ? 1000 * fresh(c) : n.km || goal.targetKm ? c.len : n.drop ? c.drop * 6 : value(c); if (!gain) continue;
        const p = place(seq, c); if (!p) continue;
        const v = gain / Math.max(20, p.w.t - p.w.waited - w.t + w.waited) * (goal.repeats && seq.includes(c) ? .7 : 1) * (rnd ? .6 + .8 * rnd() : 1); if (!pick || v > pick.v) pick = { v, ...p };
      }
      if (!pick || (rnd && Date.now() > stop)) return seq; seq = pick.s; w = pick.w; if (seq.length > 60) return seq;
    }
  };
  const base = fixed;
  const w0 = walk(base, false, false), r0 = w0 && R.route(stops, o); if (!w0 || r0.error) return { error: 'none' };
  // The quick sums in walk() run a little above the finished route, so move the limits by that difference
  const t0 = duration(r0, stops), extra = Math.max(0, w0.t - t0), top_t = limit + extra + 30;
  cap_t = top_t; cap_l = (goal.maxLifts ?? Infinity) + Math.max(0, w0.lifts - r0.lifts);
  if (!walk(base, true, false)) return { error: 'time', needs: { t: t0, lifts: r0.lifts } };
  const plain = () => { const r = R.route(stops, { ...o, clock }); return r.error ? { error: 'late' } : { ...r, stops, matching: pool.length, missing: colours.map(k => `${need[k]} ${k} run(s)`), rushed: true }; };
  if (!walk(base)) return plain(); // the usual way misses a lift: look for one that does not
  const tidyUp = seq => { if (!goal.maximise) return seq; let s = score(seq); for (let j = seq.length - 1; j >= 0; j--) { if (seq[j].fixed) continue; const x = seq.filter((c, i) => i !== j), v = score(x); if (v > s) { seq = x; s = v; } } return seq; };
  let stop = 0; const solve = effort => {
    let best = tidyUp(grow(base)), bs = score(best);
    if (cands.length) {
      const rnd = random(7); stop = Date.now() + effort; let cur = best, cs = bs;
      for (let i = 0; i < 400 && Date.now() < stop; i++) { // take out a few runs, refill, keep improvements
        const loose = cur.map((c, j) => c.fixed ? -1 : j).filter(j => j >= 0), k = 1 + Math.floor(rnd() * Math.max(1, loose.length * .5)), out = new Set(); while (out.size < Math.min(k, loose.length)) out.add(loose[Math.floor(rnd() * loose.length)]);
        const s = tidyUp(grow(cur.filter((c, j) => !out.has(j)), rnd)), v = score(s); if (v >= cs) { cur = s; cs = v; } if (v > bs) { best = s; bs = v; } if (i % 60 === 59) { cur = grow(base, rnd); cs = score(cur); }
      }
    }
    return best;
  };
  if (goal.maximise || goal.targetKm) cap_t = Math.min(top_t, Math.max((goal.soft ?? limit) + extra, w0.t));
  const effort = goal.effort || 1200; let best = solve(effort); if (cap_t < top_t) { const n = open(best); if (n.colours.length || n.runs || n.km || n.drop) { cap_t = top_t; best = solve(effort / 2); } } // goals may use the spare time, filling may not
  const all = [from, ...best.map(c => c.fixed ? c.stop : { hit: { kind: 'run', id: c.id, name: net.runs[c.id].name }, ski: true })], r = R.route(all, clock === undefined ? o : { ...o, clock }); if (r.error) return clock === undefined ? { error: r.error } : plain();
  const n = open(best), missing = [...n.colours.map(k => `${need[k] - count(best, k)} more ${k} run(s)`), ...(n.runs ? [`${goal.needRuns - runs(best)} more run(s)`] : []), ...(n.km ? [`${(goal.needKm - sum(best, 'len') / 1000).toFixed(1)} km more`] : []), ...(n.drop ? [`${goal.needDrop - sum(best, 'drop')} m more descent`] : [])];
  return { ...r, stops: all, matching: pool.length, missing };
}
module.exports = { planTour, duration, RANK };
