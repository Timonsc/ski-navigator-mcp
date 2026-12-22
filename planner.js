/* Plans tours with goals on top of router.js: "at least 3 black runs", "many blue runs within 3 hours". */
const RANK = { green: 0, blue: 1, red: 2, black: 3 }, COLOURS = Object.keys(RANK);
const MIN_LEN = 300; // a run counts from this many metres of descent

// Small seeded generator, so that the same question gives the same plan
const random = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/* goal: { need: {black: 3}, favour: 'blue', minutes: 180, max: 'black', prefer, avoid: Set } */
function planTour(R, from, to, goal, vias = []) {
  const { net } = R, need = goal.need || {}, favour = goal.favour, limit = goal.minutes ? goal.minutes * 60 : Infinity;
  const asked = [...Object.keys(need).filter(c => need[c] > 0), ...(favour ? [favour] : [])];
  const max = goal.max || asked.reduce((m, c) => RANK[c] > RANK[m] ? c : m, 'blue'), o = { max, prefer: goal.prefer, avoid: goal.avoid };
  if (asked.some(c => RANK[c] > RANK[max])) return { error: 'colour', max };
  const begin = R.anchor(from.hit, 'from', from.end), finish = R.anchor(to.hit, 'to', to.end);
  if (!begin.length || !finish.length) return { error: 'far' };
  const T0 = R.explore(begin, null, o).time, home = time => finish.reduce((m, [v, c]) => Math.min(m, time[v] + c), Infinity);
  const direct = home(T0);
  if (direct === Infinity && !vias.length) return { error: 'none', max };
  // Candidate runs: one full descent for each named run in a wanted colour
  const names = new Set(), pool = [];
  net.runs.forEach((r, id) => {
    if (!r.name || r.free || !asked.includes(r.diff) || goal.avoid?.has('run' + id) || /off season/i.test(r.status || '')) return;
    const d = R.descent(id); if (!d || d.len < MIN_LEN || d.sec + T0[d.start] > limit || d.path.some(([, e]) => e.diff && RANK[e.diff] > RANK[max])) return;
    pool.push({ id, name: r.name + '|' + r.resort, diff: r.diff, d });
  });
  const worth = c => c.d.len / (1200 + T0[c.d.start]); // long runs close to the start first
  const cands = asked.filter((c, i) => asked.indexOf(c) === i).flatMap(c => pool.filter(x => x.diff === c).sort((a, b) => worth(b) - worth(a)).slice(0, 70)).filter(c => !names.has(c.name) && names.add(c.name));
  const fixed = vias.map((v, i) => ({ fixed: true, order: i, stop: v, top: R.anchor(v.hit, 'to', v.end), d: { sec: 0, len: 0 } }));
  const all = [...cands, ...fixed];
  all.forEach(c => { const t = R.explore(c.fixed ? c.top.slice(0, 1).map(([v]) => [v, 0]) : [[c.d.end, 0]], null, o).time; c.row = t; c.home = home(t); });
  const arrive = (time, c) => c.fixed ? c.top.reduce((m, [v, x]) => Math.min(m, time[v] + x), Infinity) : time[c.d.start];
  const total = seq => { let t = 0, time = T0; for (const c of seq) { t += arrive(time, c) + c.d.sec; time = c.row; } return t + (seq.length ? seq[seq.length - 1].home : direct); };
  const count = (seq, k) => seq.reduce((n, c) => n + (c.diff === k), 0);
  const score = (seq, t) => 1e7 * Object.keys(need).reduce((s, k) => s + Math.min(need[k], count(seq, k)), 0) + (favour ? seq.reduce((s, c) => s + (c.diff === favour ? c.d.len : 0), 0) - t / 100 : -t);
  const place = (seq, c) => { // cheapest position for c
    let best = null; const lo = c.fixed ? seq.findLastIndex(x => x.fixed && x.order < c.order) + 1 : 0, after = c.fixed ? seq.findIndex(x => x.fixed && x.order > c.order) : -1, hi = after < 0 ? seq.length : after;
    for (let i = lo; i <= hi; i++) { const s = [...seq.slice(0, i), c, ...seq.slice(i)], t = total(s); if (t < Infinity && (!best || t < best.t)) best = { s, t }; } return best;
  };
  const grow = (seq, rnd) => {
    let t = total(seq);
    for (;;) {
      let pick = null; const open = Object.keys(need).filter(k => count(seq, k) < need[k]);
      for (const c of cands) {
        if (seq.includes(c)) continue; const wanted = open.includes(c.diff);
        if (!wanted && (open.length || c.diff !== favour)) continue;
        const p = place(seq, c); if (!p || p.t > limit) continue;
        const extra = Math.max(20, t === Infinity ? p.t : p.t - t), v = (wanted ? 1 : c.d.len) / extra * (rnd ? .6 + .8 * rnd() : 1);
        if (!pick || v > pick.v) pick = { v, ...p };
      }
      if (!pick) return seq; seq = pick.s; t = pick.t;
    }
  };
  let seq = []; for (const f of fixed) { const p = place(seq, f); if (!p) return { error: 'none', max }; seq = p.s; }
  const base = seq; let best = grow(base), bs = score(best, total(best)); const rnd = random(7), stop = Date.now() + (goal.effort || 1200);
  let cur = best, cs = bs;
  for (let i = 0; i < 400 && Date.now() < stop; i++) { // take out a few runs, refill, keep improvements
    const loose = cur.filter(c => !c.fixed), k = 1 + Math.floor(rnd() * Math.max(1, loose.length * .5)), out = new Set(); while (out.size < Math.min(k, loose.length)) out.add(loose[Math.floor(rnd() * loose.length)]);
    const s = grow(cur.filter(c => !out.has(c)), rnd), v = score(s, total(s)); if (v >= cs) { cur = s; cs = v; } if (v > bs) { best = s; bs = v; } if (i % 60 === 59) { cur = grow(base, rnd); cs = score(cur, total(cur)); }
  }
  const stops = [from, ...best.map(c => c.fixed ? c.stop : { hit: { kind: 'run', id: c.id, name: net.runs[c.id].name }, ski: true }), to];
  const r = R.route(stops, o); if (r.error) return { error: r.error, max };
  const missing = Object.keys(need).filter(k => count(best, k) < need[k]).map(k => `${need[k] - count(best, k)} more ${k}`);
  return { ...r, stops, options: o, direct: direct / 60, chosen: best.filter(c => !c.fixed).map(c => ({ id: c.id, name: net.runs[c.id].name, diff: c.diff, len: c.d.len, drop: c.d.drop })), missing, late: goal.minutes && r.min > goal.minutes ? Math.round(r.min - goal.minutes) : 0 };
}
module.exports = { planTour, RANK, COLOURS };
