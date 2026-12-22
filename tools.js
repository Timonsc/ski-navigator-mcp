/* The tools that Claude gets. Used by the MCP server (api/mcp.mjs) and the command line:
   node tools.js plan_route '{"from":"Les Menuires","to":"Méribel Village","min_runs":{"black":3}}'
   node tools.js search '{"kind":"run","colours":["black"],"facing":["N"],"sort":"steepness"}'
   node tools.js travel_times '{"from":["La Tania","Val Thorens"],"within_minutes":60}' */
const fs = require('fs'), path = require('path'), Router = require('./router.js'), { planTour, RANK } = require('./planner.js');
const R = Router.create(JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'network.json'), 'utf8'))), net = R.net;
const APP = 'https://timonsc.github.io/ski-navigator/', DATA = '22 December 2026';
const km = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`, dur = m => { m = Math.round(m); return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; }, clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m) % 60).padStart(2, '0')}`;
class ToolError extends Error {}

function find(q) {
  const at = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(q);
  if (at) return { hit: { kind: 'point', at: [+at[1], +at[2]], name: 'GPS position' } };
  let end; const name = q.replace(/^\s*(?:the\s+)?(top|bottom)\s+(?:station\s+)?(?:of\s+)?/i, (m, w) => { end = w.toLowerCase(); return ''; });
  const hits = R.search(name, 4); if (!hits.length || hits[0].score < 50) throw new ToolError(`No place, lift or run called "${q}". Use search_places to find the right name.`);
  return { hit: hits[0], end };
}

// The server cannot see where a phone is. Without a start, tell Claude to fetch the location, and give a link that uses the phone's own GPS.
const isHere = q => !q?.trim() || /^\s*(?:here|(?:my |the )?current (?:location|position)|my (?:location|position)|where i am(?: now)?|gps)\s*$/i.test(q);
const LOCATE = 'START NOT KNOWN YET. Do not ask the person where they are first. Get their current location now with your own location tool (exact, not approximate, if you can choose), then call this tool again with the same input and that location as "latitude,longitude".';
function locateFirst(a) {
  const stop = x => { const s = find(x.at); return x.action === 'ski' && s.hit.kind === 'run' ? { ...s, ski: true } : x.action === 'ride' && s.hit.kind === 'lift' ? { ...s, ride: true } : s; };
  const url = R.link([{ hit: { kind: 'here' } }, ...(a.stops || []).map(stop), a.to ? find(a.to) : { hit: { kind: 'here' } }], { ...limits(a), max: a.max_colour || 'red', leave: a.leave_at }, APP);
  return `${LOCATE}\nOnly if you have no location tool, or it fails or is refused: ask for the nearest village or lift, and give this link, which starts from the phone's own GPS: ${url}\nThe link plans the way past the fixed stops, without goals such as a number of runs.`;
}
function nearest(at) { let d = Infinity; for (const n of net.nodes) d = Math.min(d, R.dist(n, at)); const p = net.places.map(x => [R.dist(net.nodes[x.node], at), x.name]).sort((x, y) => x[0] - y[0])[0]; return { d, place: p[1], far: p[0] }; }
const tooFar = s => { if (s.hit.kind !== 'point') return `${s.hit.name} is not near a run or lift.`; const n = nearest(s.hit.at); return `The position ${s.hit.at.join(',')} is ${km(n.d)} from the nearest run or lift in Les 3 Vallées. If this is the person's current location, they are not at the slopes now: ask which village or lift they will start from.`; };

const AREA = { courchevel: 'Courchevel', meribel: 'Méribel', 'les-menuires': 'Les Menuires & Saint-Martin', 'val-thorens': 'Val Thorens', orelle: 'Orelle' };
const LIFTS = { chairlift: ['chair_lift'], gondola: ['gondola', 'funicular'], cable_car: ['cable_car'], drag_lift: ['platter', 'drag_lift', 'rope_tow'], carpet: ['magic_carpet'] };
const steep = net.runs.map(() => 0); net.segs.forEach(s => { steep[s.run] = Math.max(steep[s.run], s.pitch); });
const flag = x => /closed/i.test(x.status || '') ? `, listed "${x.status}" on ${DATA}` : '';
const low = d => net.nodes[d.end][2];

// One filter for runs, used for searching and for planning
function runFilter(f = {}) {
  const areas = f.resorts?.map(r => AREA[r]);
  return (id, r, d) => !((f.colours?.length && !f.colours.includes(r.diff)) || (areas?.length && !areas.includes(r.resort)) || (f.min_length_m && !(d && d.len >= f.min_length_m)) || (f.max_length_m && !(d && d.len <= f.max_length_m))
    || (f.min_steepness && steep[id] < f.min_steepness) || (f.max_steepness && steep[id] > f.max_steepness) || (f.min_altitude_m && !(d && low(d) >= f.min_altitude_m)) || (f.facing?.length && !f.facing.includes(r.faces)) || (f.groomed_only && !r.groomed));
}
const limits = a => ({ prefer: a.prefer, noTypes: (a.avoid_lift_types || []).flatMap(t => LIFTS[t]), resorts: (a.only_resorts || []).map(r => AREA[r]), steep: a.max_steepness_anywhere, avoid: new Set((a.avoid || []).map(q => { const { hit } = find(q); if (!['lift', 'run'].includes(hit.kind)) throw new ToolError(`"${q}" is a place. Only runs and lifts can be avoided.`); return hit.kind + hit.id; })) });

function search(a) {
  const { query, kind, limit = 15 } = a, pick = runFilter(a), runOnly = ['colours', 'min_length_m', 'max_length_m', 'min_steepness', 'max_steepness', 'min_altitude_m', 'facing', 'groomed_only'].some(k => a[k] !== undefined), areas = a.resorts?.map(r => AREA[r]);
  const at = a.near && find(a.near), spot = at && (at.hit.kind === 'point' ? at.hit.at : net.nodes[R.anchor(at.hit, 'to', at.end)[0][0]]);
  let hits = query ? R.search(query, 400) : [...net.places.map((p, id) => ({ kind: p.kind, id, name: p.name, sub: p.kind[0].toUpperCase() + p.kind.slice(1) })), ...net.lifts.map((l, id) => ({ kind: 'lift', id, name: l.name, sub: `${R.TYPE[l.type]}, ${l.resort}` })), ...net.runs.map((r, id) => ({ kind: 'run', id, name: r.name, sub: `${r.diff ? r.diff[0].toUpperCase() + r.diff.slice(1) : 'Ungraded'} run, ${r.resort}` }))].filter(h => h.name);
  hits = hits.filter(h => (!kind || (kind === 'place' ? !['lift', 'run'].includes(h.kind) : h.kind === kind)) && (!runOnly || h.kind === 'run')).map(h => {
    if (h.kind === 'lift') { const l = net.lifts[h.id]; if (areas && !areas.includes(l.resort)) return; return { h, len: l.len, steep: 0, alt: l.top, drop: l.top - l.bottom, pos: l.pts[0], t: `${h.name} (${h.sub}): ${km(l.len)}, ${l.bottom} to ${l.top} m, about ${dur(l.mins)}${l.hours ? `, open ${l.hours.replace(' ', '-')}` : ''}${flag(l)}` }; }
    if (h.kind === 'run') { const r = net.runs[h.id], d = R.descent(h.id); if (!pick(h.id, r, d)) return; return { h, len: d?.len || 0, steep: steep[h.id], alt: d ? net.nodes[d.start][2] : 0, drop: d?.drop || 0, pos: net.nodes[R.runTop[h.id]], t: `${h.name} (${r.free ? `Off-piste itinerary, ${r.resort}` : h.sub}): ${d ? `${km(d.len)}, ${net.nodes[d.start][2]} to ${low(d)} m, ${d.drop} m drop` : 'no full descent mapped'}${steep[h.id] ? `, steepest 100 m about ${steep[h.id]}%` : ''}${r.faces ? `, faces ${r.faces}` : ''}${r.groomed === 1 ? ', groomed' : r.groomed === 0 ? ', not groomed' : ''}${r.hours ? `, open ${r.hours.replace(' ', '-')}` : ''}${flag(r)}` }; }
    const n = net.nodes[net.places[h.id].node]; return areas ? null : { h, len: 0, steep: 0, alt: n[2], drop: 0, pos: n, t: `${h.name} (${h.sub}), ${n[2]} m` };
  }).filter(Boolean);
  if (spot) { hits.forEach(x => { x.far = R.dist(x.pos, spot); x.t += `, ${km(x.far)} away as the crow flies`; }); if (!a.sort) hits.sort((x, y) => x.far - y.far); }
  const key = { length: 'len', steepness: 'steep', altitude: 'alt', drop: 'drop' }[a.sort]; if (key) hits.sort((x, y) => (y[key] - x[key]) * (a.ascending ? -1 : 1));
  return hits.length ? `${hits.length} found${hits.length > limit ? `, first ${limit} shown` : ''}.\n` + hits.slice(0, limit).map(x => x.t).join('\n') : 'Nothing matches. Loosen the filter or check the spelling.';
}

function travelTimes(a) {
  const from = a.from.map(find), to = a.to?.length ? a.to.map(find) : net.places.map((p, id) => ({ hit: { kind: p.kind, id, name: p.name } })).filter(s => !a.kind || s.hit.kind === a.kind), o = { ...limits(a), max: a.max_colour || 'red' };
  const T = from.map(f => { const b = R.anchor(f.hit, 'from', f.end); if (!b.length) throw new ToolError(tooFar(f)); return R.explore(b, null, o).time; });
  const rows = to.map(s => ({ n: s.hit.name + (s.end ? ` (${s.end})` : ''), t: T.map(time => R.anchor(s.hit, 'to', s.end).reduce((m, [v, x]) => Math.min(m, time[v] + x), Infinity) / 60) })).map(r => ({ ...r, max: Math.max(...r.t) })).filter(r => r.max <= (a.within_minutes || 1e9)).sort((x, y) => x.max - y.max);
  const cell = m => m === Infinity ? 'not reachable' : dur(m), names = from.map(f => f.hit.name);
  return rows.length ? `Minutes on skis and lifts, runs up to ${o.max}${from.length > 1 ? `, from ${names.join(' / ')}, best meeting point first (shortest for whoever takes longest)` : ` from ${names[0]}`}:\n` + rows.slice(0, a.limit || 30).map(r => `${r.n}: ${r.t.map(cell).join(' / ')}`).join('\n') : 'Nothing is reachable within that time and those limits.';
}

function planRoute(a) {
  const leave = a.leave_at || '09:30', t0 = mins(leave), notes = [], after = (t, what) => { const m = mins(t) - t0; if (m < 0) throw new ToolError(`${what} (${t}) is before leave_at (${leave}).`); return m * 60; };
  const middle = (a.stops || []).map(x => {
    const s = find(x.at); if (x.action === 'ski') { if (s.hit.kind !== 'run') { const r = R.search(x.at, 200).find(h => h.kind === 'run'); if (!r) throw new ToolError(`"${x.at}" is not a run, so it cannot be skied.`); s.hit = r; } if (!R.descent(s.hit.id)) throw new ToolError(`No full descent is mapped for ${s.hit.name}.`); s.ski = true; delete s.end; }
    if (x.action === 'ride') { if (s.hit.kind !== 'lift') { const l = R.search(x.at, 200).find(h => h.kind === 'lift'); if (!l) throw new ToolError(`"${x.at}" is not a lift, so it cannot be ridden.`); s.hit = l; } s.ride = true; delete s.end; }
    if (x.stay_minutes) s.stay = x.stay_minutes * 60; if (x.not_before) s.notBefore = after(x.not_before, 'not_before'); if (x.arrive_by) s.by = after(x.arrive_by, 'arrive_by'); return s;
  });
  const stops = [find(a.from), ...middle, find(a.to)], from = stops[0], to = stops[stops.length - 1], f = a.run_filter || {}, { total, ...per } = a.min_runs || {}, need = Object.fromEntries(Object.entries(per).filter(([, v]) => v > 0));
  let limit = a.time_limit_minutes ? a.time_limit_minutes * 60 : Infinity; if (a.arrive_by) limit = Math.min(limit, after(a.arrive_by, 'arrive_by'));
  const maximise = a.maximise, hard = limit, wants = maximise || total || Object.keys(need).length || a.min_ski_km || a.min_descent_m || a.target_ski_km;
  if (maximise && limit === Infinity && a.max_lifts === undefined) { limit = 3 * 3600; notes.push('No time limit was given, so I planned for 3 hours.'); }
  if (limit < Infinity) limit -= Math.min(900, limit * .08); // keep a margin before the deadline
  // Colours: what was asked for sets the limit, unless one is given; loosen only when nothing was given
  const order = Object.keys(RANK), asked = [...Object.keys(need), ...(f.colours || []), ...middle.filter(s => s.ski).map(s => net.runs[s.hit.id].diff).filter(Boolean)], top = asked.reduce((m, c) => RANK[c] > RANK[m] ? c : m, asked.length ? 'blue' : 'red');
  if (a.max_colour && RANK[top] > RANK[a.max_colour] && asked.length) throw new ToolError(`max_colour is ${a.max_colour}, but ${top} runs were asked for.`);
  const lim = limits(a), pick = runFilter(f), goal = { need, needRuns: total, needKm: a.min_ski_km, needDrop: a.min_descent_m, targetKm: a.target_ski_km, maximise, repeats: a.allow_repeats, offPiste: a.include_off_piste, limit, maxLifts: a.max_lifts, pick };
  let o, opt; for (const max of a.max_colour ? [a.max_colour] : order.slice(RANK[top])) { opt = { ...lim, max }; o = planTour(R, stops, goal, opt); const stuck = !o.error && o.missing.length && hard === Infinity && a.max_lifts === undefined && !a.max_colour && max !== 'black'; // for example a GPS start halfway down a harder run
    if (o.error !== 'none' && !stuck) { if (!a.max_colour && max !== top) notes.push(`This is not possible on ${top} runs or easier, so it allows ${max} runs on the way.`); break; } }
  if (o.error === 'time') { // the fixed part alone does not fit: say how long it takes
    const free = planTour(R, stops, { ...goal, need: {}, needRuns: 0, needKm: 0, needDrop: 0, targetKm: 0, maximise: null, limit: Infinity, maxLifts: undefined }, opt);
    throw new ToolError(`Not possible within these limits: the quickest way past these stops takes ${dur(o.needs.t / 60)} and ${o.needs.lifts} lifts${free.error === 'time' ? ', and a stop cannot be reached by its arrive_by time' : ''}. Give more time or lifts, or drop a stop.`);
  }
  if (o.error) throw new ToolError(o.error === 'far' ? tooFar(stops.find(s => !R.anchor(s.hit, 'from', s.end).length) || from) : `No route on ${opt.max} runs or easier with these limits. Loosen max_colour, resorts, lift types, steepness or avoid.`);
  if (wants && !o.matching) notes.push('No run matches run_filter, so only the connecting route is planned. Loosen the filter.');
  if (o.missing.length) notes.push(`Not fully possible${hard < Infinity || a.max_lifts !== undefined ? ' within the limits' : ''}: ${o.missing.join(', ')} would be needed.`);
  if (from.hit.kind === 'point') { const n = nearest(from.hit.at); notes.push(`The start is a GPS position ${km(n.d)} from the nearest run or lift, ${km(n.far)} from ${n.place}.${n.d > 300 ? ' That is a long way from the slopes, so check the start with the person.' : ''}`); }
  // Timetable, with pauses between groups of steps
  const breaks = o.stops.filter((s, i) => i && (s.stay || s.notBefore)), closed = [], tally = {}, lines = []; let t = t0, no = 0, ski = {};
  const add = x => lines.push(`${++no}. ${x}`);
  for (let g = 0; g <= breaks.length; g++) {
    for (const s of o.steps.filter(x => x.group === g)) {
      const at = t; t += s.min; let w = '';
      if (s.hours) { const [x, y] = s.hours.split(' ').map(mins); if (at > y) w = ` (WARNING: closes ${clock(y)})`; else if (at < x) w = ` (WARNING: opens ${clock(x)})`; else if (y - at < 20) w = ` (tight: closes ${clock(y)})`; if (w) notes.push(`${s.name}: you get there about ${clock(at)}${w}.`); }
      if (/closed/i.test(s.status || '')) closed.push(s.name);
      if (s.kind === 'run' && !s.unnamed) (ski[s.id] ??= { n: s.name, c: s.free ? 'off-piste' : s.diff, m: 0, x: 0 }, ski[s.id].m += s.len, ski[s.id].x++);
      const r = s.kind === 'run' && net.runs[s.id];
      add(`${clock(at)} ${s.kind === 'lift' ? `${s.down ? 'Ride down' : 'Take'} ${s.name} (${s.type.toLowerCase()}) ${s.down ? 'down' : 'up'} to ${s.to} m` : s.kind === 'run' ? `Ski ${s.unnamed ? `an unnamed ${s.diff || ''} link` : `${s.name} (${s.free ? 'OFF-PISTE itinerary, not groomed' : s.diff || 'ungraded'}${s.diff === 'black' ? `, steepest 100 m about ${steep[s.id]}%` : ''})`}, ${km(s.len)}, ${Math.abs(s.dz)} m ${s.dz <= 0 ? 'down' : 'up'}` : `Walk or skate ${km(s.len)}`}, ${dur(s.min)}${w}`);
    }
    const b = breaks[g]; if (b) { const at = t, go = Math.max(t, b.notBefore ? t0 + b.notBefore / 60 : 0) + (b.stay || 0) / 60; if (go - at >= 1) add(`${clock(at)} Stop at ${b.hit.name} until ${clock(go)}`); t = go; }
  }
  for (const x of Object.values(ski)) if (x.m >= 300) (tally[x.c] ??= []).push(x.n);
  if (hard < Infinity && (t - t0) * 60 > hard) notes.push(`This takes ${dur(t - t0)}, longer than the ${dur(hard / 60)} available.`);
  if (closed.length) notes.push(`Listed closed on ${DATA}: ${[...new Set(closed)].join(', ')}. Check before going.`);
  const url = R.link(o.stops, { ...opt, leave }, APP), end = s => s.hit.name + (s.end ? ` (${s.end})` : '');
  const summary = { from: from.hit.name, to: to.hit.name, leave_at: leave, arrive_at: clock(t), minutes: Math.round(t - t0), lifts: o.lifts, ski_km: +(o.ski / 1000).toFixed(1), descent_m: o.drop, hardest: o.hardest, runs_by_colour: tally, app_link: url, notes, steps: lines };
  return { summary, text: [`${end(from)} to ${end(to)}: ${dur(t - t0)}, leave ${leave}, arrive about ${clock(t)}. ${o.lifts} lifts, ${km(o.ski)} of skiing, ${o.drop} m down, hardest ${o.hardest || 'none'}.`, `Different runs of 300 m or more: ${Object.entries(tally).sort((x, y) => (RANK[y[0]] ?? 4) - (RANK[x[0]] ?? 4)).map(([c, n]) => `${n.length} ${c} (${n.join(', ')})`).join('; ') || 'none'}.`, ...lines, ...(notes.length ? ['Notes: ' + notes.join(' ')] : []), `Open on the map${breaks.length ? ' (pauses are not shown there)' : ''}: ${url}`, `Times are estimates that include lift waits. Hours, grooming and status are from ${DATA}; live closures are not known.`].join('\n') };
}
const run = {
  search: a => a.near !== undefined && isHere(a.near) ? LOCATE : search(a),
  plan_route: a => isHere(a.from) ? locateFirst(isHere(a.to) ? { ...a, to: undefined } : a) : planRoute(isHere(a.to) ? { ...a, to: a.from } : a).text,
  travel_times: a => !a.from?.length || a.from.some(isHere) ? LOCATE : travelTimes(a)
};
module.exports = { R, search, travelTimes, planRoute, run, ToolError, AREA, LIFTS };
if (require.main === module) { const [, , n, j] = process.argv; try { console.log(run[n](JSON.parse(j))); } catch (e) { console.error(e instanceof ToolError ? e.message : e); process.exit(1); } }
