/* The tools that Claude gets. Used by the MCP server (api/mcp.mjs) and the command line:
   node tools.js plan_route '{"from":"Les Menuires","to":"Méribel Village","min_runs":{"black":3}}'
   node tools.js search '{"kind":"run","colours":["black"],"facing":["N"],"sort":"steepness"}'
   node tools.js travel_times '{"from":["La Tania","Val Thorens"],"within_minutes":60}' */
const fs = require('fs'), path = require('path'), Router = require('./router.js'), { planTour, RANK } = require('./planner.js');
const R = Router.create(JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'network.json'), 'utf8'))), net = R.net;
const APP = 'https://timonsc.github.io/ski-navigator/';
const km = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`, dur = m => { m = Math.round(m); return m < 60 ? `${Math.max(1, m)} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const mins = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; }, clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m) % 60).padStart(2, '0')}`;
class ToolError extends Error {}

function find(q) {
  const at = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(q);
  if (at) return { hit: { kind: 'point', at: [+at[1], +at[2]], name: 'GPS position' } };
  const whole = R.named(q); if (whole) { const twin = R.search(q, 4).find(h => h.id !== whole.id && h.kind === whole.kind && h.score === whole.score); return { hit: whole, ...(twin ? { twin: twin.name } : {}) }; }
  let end; const name = q.replace(/^\s*(?:the\s+)?(top|bottom)\s+(?:station\s+)?(?:of\s+)?/i, (m, w) => { end = w.toLowerCase(); return ''; });
  const hits = R.search(name, 4); if (!hits.length || hits[0].score < 50) throw new ToolError(`No place, lift or run called "${q}". Use search to find the right name.`);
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
function nearest(at) { let d = Infinity; for (const n of net.nodes) d = Math.min(d, R.dist(n, at)); const p = net.places.filter(x => !['peak', 'restaurant'].includes(x.kind)).map(x => [R.dist(net.nodes[x.node], at), x.name]).sort((x, y) => x[0] - y[0])[0]; return { d, place: p[1], far: p[0] }; }
const tooFar = s => { if (s.hit.kind !== 'point') return `${s.hit.name} is not near a run or lift.`; const n = nearest(s.hit.at); return `The position ${s.hit.at.join(',')} is ${km(n.d)} from the nearest run or lift in Les 3 Vallées. If this is the person's current location, they are not at the slopes now: ask which village or lift they will start from.`; };

const AREA = { courchevel: 'Courchevel', meribel: 'Méribel', 'les-menuires': 'Les Menuires & Saint-Martin', 'val-thorens': 'Val Thorens', orelle: 'Orelle' };
const LIFTS = { chairlift: ['chair_lift'], gondola: ['gondola', 'funicular'], cable_car: ['cable_car'], drag_lift: ['platter', 'drag_lift', 'rope_tow'], carpet: ['magic_carpet'] };
const steep = net.runs.map(() => 0); net.segs.forEach(s => { steep[s.run] = Math.max(steep[s.run], s.pitch); });
const flag = x => `, status ${label(x)}`;
const low = d => net.nodes[d.end][2];

// One filter for runs, used for searching and for planning
function runFilter(f = {}) {
  const areas = f.resorts?.map(r => AREA[r]);
  return (id, r, d) => !((f.colours?.length && !f.colours.includes(r.diff)) || (areas?.length && !areas.includes(r.resort)) || (f.min_length_m && !(d && d.len >= f.min_length_m)) || (f.max_length_m && !(d && d.len <= f.max_length_m))
    || (f.min_steepness && steep[id] < f.min_steepness) || (f.max_steepness && steep[id] > f.max_steepness) || (f.min_altitude_m && !(d && low(d) >= f.min_altitude_m)) || (f.facing?.length && !f.facing.includes(r.faces)) || (f.groomed_only && !r.groomed));
}
const limits = a => ({ prefer: a.prefer, noTypes: (a.avoid_lift_types || []).flatMap(t => LIFTS[t]), resorts: (a.only_resorts || []).map(r => AREA[r]), steep: a.max_steepness_anywhere, avoid: new Set((a.avoid || []).map(q => { const hit = R.search(q, 200).find(h => ['lift', 'run'].includes(h.kind) && h.score >= 50); if (!hit) throw new ToolError(`No run or lift called "${q}". Only runs and lifts can be avoided.`); return hit.kind + hit.id; })) });

function search(a) {
  const { query, kind, limit = 15 } = a, pick = runFilter(a), runOnly = ['colours', 'min_length_m', 'max_length_m', 'min_steepness', 'max_steepness', 'min_altitude_m', 'facing', 'groomed_only'].some(k => a[k] !== undefined), areas = a.resorts?.map(r => AREA[r]);
  const at = a.near && find(a.near), spot = at && (at.hit.kind === 'point' ? at.hit.at : net.nodes[R.anchor(at.hit, 'to', at.end)[0][0]]);
  let hits = query ? R.search(query, 400) : [...net.places.map((p, id) => ({ kind: p.kind, id, name: p.name, sub: p.kind[0].toUpperCase() + p.kind.slice(1) })), ...net.lifts.map((l, id) => ({ kind: 'lift', id, name: l.name, sub: `${R.TYPE[l.type]}, ${l.resort}` })), ...net.runs.map((r, id) => ({ kind: 'run', id, name: r.name, sub: `${r.diff ? r.diff[0].toUpperCase() + r.diff.slice(1) : 'Ungraded'} run, ${r.resort}` }))].filter(h => h.name);
  hits = hits.filter(h => (!kind || (kind === 'place' ? !['lift', 'run'].includes(h.kind) : h.kind === kind)) && (!runOnly || h.kind === 'run')).map(h => {
    if (h.kind === 'lift') { const l = net.lifts[h.id]; if (areas && !areas.includes(l.resort)) return; return { h, len: l.len, steep: 0, alt: l.top, drop: l.top - l.bottom, pos: l.pts[0], t: `${h.name} (${h.sub}): ${km(l.len)}, ${l.bottom} to ${l.top} m, about ${dur(l.mins)}${l.hours ? `, open ${l.hours.replace(' ', '-')}` : ''}${flag(l)}` }; }
    if (h.kind === 'run') { const r = net.runs[h.id], d = R.descent(h.id); if (!pick(h.id, r, d)) return; return { h, len: d?.len || 0, steep: steep[h.id], alt: d ? net.nodes[d.start][2] : 0, drop: d?.drop || 0, pos: net.nodes[R.runTop[h.id]], t: `${h.name} (${r.free ? `Off-piste itinerary, ${r.resort}` : h.sub}): ${d ? `${km(d.len)}, ${net.nodes[d.start][2]} to ${low(d)} m, ${d.drop} m drop` : 'no full descent mapped'}${steep[h.id] ? `, steepest 100 m about ${steep[h.id]}%` : ''}${r.faces ? `, faces ${r.faces}` : ''}${r.groomed === 1 ? ', groomed' : r.groomed === 0 ? ', not groomed' : ''}${r.hours ? `, open ${r.hours.replace(' ', '-')}` : ''}${flag(r)}` }; }
    const p = net.places[h.id], q = net.nodes[p.node], n = [q[0], q[1], p.ele || q[2]]; return areas ? null : { h, len: 0, steep: 0, alt: n[2], drop: 0, pos: n, t: `${h.name} (${h.sub}), ${n[2]} m` };
  }).filter(Boolean);
  if (spot) { hits.forEach(x => { x.far = R.dist(x.pos, spot); x.t += `, ${km(x.far)} away as the crow flies`; }); if (!a.sort) hits.sort((x, y) => x.far - y.far); }
  const key = { length: 'len', steepness: 'steep', altitude: 'alt', drop: 'drop' }[a.sort]; if (key) hits.sort((x, y) => (y[key] - x[key]) * (a.ascending ? -1 : 1));
  const shown = hits.slice(0, limit), read = `Status read ${statusRead().text} (Paris time) from les3vallees.com. Forecast means planned to open; unknown means the resort lists no status.`;
  return { text: hits.length ? `${hits.length} found${hits.length > limit ? `, first ${limit} shown` : ''}. ${read}\n` + shown.map(x => x.t).join('\n') : 'Nothing matches. Loosen the filter or check the spelling.',
    data: { status: 'ok', found: hits.length, status_read_at: oldest(), items: shown.map(({ h, len, alt, drop, steep: p }) => { const x = ['lift', 'run'].includes(h.kind) && net[h.kind + 's'][h.id], [opens, closes] = x ? hoursOf(x) : []; return { kind: h.kind, ...(x ? { id: h.kind + h.id } : {}), name: h.name, ...(x ? { resort: x.resort, length_m: len, drop_m: drop, status: statusOf(x) } : {}), ...(h.kind === 'run' ? { colour: x.free ? 'off-piste' : x.diff || 'ungraded', steepness: p } : {}), top_m: alt, ...(opens ? { opens, closes } : {}) }; }) } };
}

// ---------- time, dates and opening status
let clockNow = () => new Date();
const paris = d => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
const DAY = 864e5, dayNo = d => Date.parse(d + 'T00:00:00Z') / DAY, dayText = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const statusOf = x => !x.status ? 'unknown' : /closed/i.test(x.status) ? 'closed' : /open/i.test(x.status) ? 'open' : /forecast/i.test(x.status) ? 'forecast' : 'unknown';
const label = x => /off season/i.test(x.status || '') ? 'closed (off season)' : statusOf(x), hoursOf = x => x.hours ? x.hours.split(' ') : [];
const oldest = () => Object.values(net.meta.read).sort()[0], statusRead = () => { const p = paris(new Date(oldest())); return { date: p.date, text: `${dayText(p.date)} ${p.time}` }; };
const orList = (a, w = 'or') => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${w} ${a[a.length - 1]}`;
const itemOf = k => { const m = /^(run|lift)(\d+)$/.exec(k); return net[m[1] + 's'][m[2]]; };
const closedKeys = () => new Set(['run', 'lift'].flatMap(k => net[k + 's'].flatMap((x, i) => statusOf(x) === 'closed' ? [k + i] : [])));
const LAST_LIFT = 17 * 60;

// The day to plan for: the one given, or today, or tomorrow once the start time has passed
function when(a) {
  const now = paris(clockNow()), leave = a.leave_at?.padStart(5, '0') || '09:30', t0 = mins(leave); let date = a.date;
  if (date && (Number.isNaN(dayNo(date)) || new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) !== date)) throw new ToolError(`"${date}" is not a date.`);
  if (date && date < now.date) throw new ToolError(`${date} is in the past. Today is ${now.date}.`);
  date ||= t0 >= mins(now.time) - 30 ? now.date : new Date((dayNo(now.date) + 1) * DAY).toISOString().slice(0, 10);
  if (t0 >= LAST_LIFT) throw new ToolError(`Lifts are closed at ${leave}. Plan for the next opening: ${date === now.date ? `date ${new Date((dayNo(now.date) + 1) * DAY).toISOString().slice(0, 10)}, ` : ''}leave_at 09:00 or later.`);
  const read = statusRead(), gap = dayNo(date) - dayNo(read.date), policy = a.closed_policy || (gap <= 1 ? 'avoid' : 'warn');
  return { date, leave, t0, read, policy, gap, statusNote: `Status read ${read.text} (Paris time) from les3vallees.com.${gap > 0 ? ` The plan is for ${dayText(date)}, so check again that morning.` : ''}` };
}
// Network limits for one request. User choices go in "avoid", closed items are kept apart so that messages can name the reason.
function network(a, w, max) {
  const mine = limits(a), closed = w.policy === 'avoid' ? closedKeys() : new Set();
  return { ...mine, max, mine: mine.avoid, closed, avoid: new Set([...mine.avoid, ...closed]), clock: w.t0 * 60 };
}

const nameOf = s => s.hit.name + (s.end ? ` (${s.end})` : '');
const placeStop = p => ({ hit: { kind: p.kind, id: net.places.indexOf(p), name: p.name } });

function travelTimes(a) {
  const w = when(a), from = a.from.map(find), to = a.to?.length ? a.to.map(find) : net.places.filter(p => a.kind ? p.kind === a.kind : ['village', 'summit'].includes(p.kind)).map(placeStop), o = network(a, w, a.max_colour || 'red');
  const T = from.map(f => { const b = R.anchor(f.hit, 'from', f.end); if (!b.length) throw new ToolError(tooFar(f)); return R.explore(b, null, o).time; });
  const rows = to.map(s => ({ name: nameOf(s), minutes: T.map(time => { const m = R.anchor(s.hit, 'to', s.end).reduce((m, [v, x]) => Math.min(m, time[v] + x), Infinity) / 60; return m === Infinity ? null : Math.ceil(m); }) })).map(r => ({ ...r, max: r.minutes.includes(null) ? Infinity : Math.max(...r.minutes) })).filter(r => r.max <= (a.within_minutes || Infinity)).sort((x, y) => x.max - y.max).slice(0, a.limit || 30);
  const names = from.map(nameOf), policy = { avoid: 'Closed runs and lifts are avoided.', warn: 'Closed runs and lifts are NOT avoided.', ignore: 'Closed runs and lifts are not avoided.' }[w.policy];
  const head = `Minutes on skis and lifts, leaving ${w.leave} on ${dayText(w.date)}, runs up to ${o.max}${from.length > 1 ? `, from ${names.join(' / ')}, best meeting point first (shortest for whoever takes longest)` : ` from ${names[0]}`}. ${policy} ${w.statusNote}`;
  return { text: rows.length ? `${head}\n` + rows.map(r => `${r.name}: ${r.minutes.map(m => m === null ? 'not reachable' : dur(m)).join(' / ')}`).join('\n') : `Nothing is reachable within that time and those limits. ${policy} ${w.statusNote}`,
    data: { status: 'ok', date: w.date, leave_at: w.leave, closed_policy: w.policy, status_read_at: oldest(), from: names, places: rows.map(({ name, minutes }) => ({ name, minutes })) } };
}

// ---------- why there is no route, and what is close by instead
function explain(stops, o) {
  const at = R.route(stops, o).at || 1, a = stops[at - 1], b = stops[at], next = stops[at + 1], leg = x => !R.route([{ ...a, stay: 0, notBefore: 0 }, b], { ...x, clock: undefined }).error, base = { ...o, clock: undefined };
  const f = R.forced(a), start = f ? [[f.end, 0]] : R.anchor(a.hit, 'from', a.end), time = R.explore(start, null, base).time, name = nameOf(b);
  const why = k => `${itemOf(k).name || `an unnamed ${itemOf(k).diff || ''} link`.replace('  ', ' ')} (${[o.mine.has(k) && 'avoided', o.closed.has(k) && 'listed closed'].filter(Boolean).join(', ')})`, uniq = ks => [...new Set(ks.map(why))]; let text;
  const free = { ...base, avoid: new Set() };
  if (leg(free)) {
    const without = ks => ({ ...base, avoid: new Set([...o.avoid].filter(k => !ks.has(k))) }), single = R.frontier(time, o.avoid).slice(0, 60).filter(k => leg(without(new Set([k]))));
    if (single.length) text = `On ${o.max} runs or easier, ${name} needs ${orList(uniq(single))}.`;
    else { // several blocked items are needed together: keep only the ones that matter
      const need = new Set([...R.route([a, b], free).used.keys()].filter(k => o.avoid.has(k))); for (const k of [...need]) { need.delete(k); if (!leg(without(need))) need.add(k); }
      const n = uniq([...need]); text = `On ${o.max} runs or easier, ${name} cannot be reached. The quickest way there would need ${n.length > 6 ? `${orList(n.slice(0, 6), 'and')} and ${n.length - 6} more` : orList(n, 'and')}.`;
    }
  }
  const order = Object.keys(RANK), harder = order.slice(RANK[o.max] + 1).find(max => leg({ ...base, max }));
  if (harder) text = `${text ? `${text} It is also possible` : `${name} can only be reached`} on ${harder} runs.`;
  if (!text) { const drop = [['resorts', 'only_resorts'], ['noTypes', 'avoid_lift_types'], ['steep', 'max_steepness_anywhere']].filter(([k]) => o[k] && leg({ ...base, [k]: undefined })); text = drop.length ? `${name} cannot be reached because of ${orList(drop.map(x => x[1]))}.` : `${name} cannot be reached with these limits together. Loosen max_colour, avoid, closed_policy, resorts, lift types or steepness.`; }
  const pos = s => s.hit.kind === 'point' ? s.hit.at : net.nodes[(R.anchor(s.hit, 'to', s.end)[0] || [0])[0]], goal = pos(b);
  const near = net.places.filter(p => p.kind === 'village' && p.name !== b.hit.name && p.name !== a.hit.name).map(p => ({ p, s: placeStop(p), d: R.dist(net.nodes[p.node], goal) })).sort((x, y) => x.d - y.d).filter(x => R.anchor(x.s.hit, 'to').some(([v]) => time[v] < Infinity) && (!next || !R.route([x.s, next], base).error)).slice(0, 2);
  if (near.length) text += ` Nearest village${near.length > 1 ? 's' : ''} that can be reached${next ? ', with a way on from there' : ''}: ${near.map(x => `${x.p.name} (${km(x.d)} away)`).join(' and ')}.`;
  return text;
}

// ---------- timetable
// Clock times for the steps of a route, what is missed, and how much later one can leave
function timetable(o, stops, t0) {
  const breaks = stops.filter((s, i) => i && (s.stay || s.notBefore)), rows = [], missed = [], early = []; let t = t0;
  for (let g = 0; g <= breaks.length; g++) {
    for (const s of o.steps.filter(x => x.group === g)) {
      const x = s.kind === 'lift' ? net.lifts[s.id] : s.kind === 'run' ? net.runs[s.id] : {}, [open, close] = hoursOf(x), row = { s, x, open, close, wait: 0 };
      if (s.kind === 'lift' && open && t < mins(open)) { row.wait = mins(open) - t; t = mins(open); }
      row.at = t; if (s.kind === 'run' && open && t < mins(open)) early.push(`${s.name} opens ${open}`); if (close && t > mins(close)) missed.push(row); t += s.min; rows.push(row);
    }
    const b = breaks[g]; if (b) { const go = Math.max(t, b.notBefore ? t0 + b.notBefore / 60 : 0) + (b.stay || 0) / 60; rows.push({ stop: b, at: t, until: go, wait: Math.max(0, go - t - (b.stay || 0) / 60) }); t = go; }
  }
  // Backwards: how long the start can be put off. Waiting along the way absorbs a later start.
  let slack = Infinity, by = null;
  for (const r of [...rows].reverse()) {
    if (r.stop?.by !== undefined) { const m = t0 + r.stop.by / 60 - r.at; if (m < slack) { slack = m; by = `arrive_by at ${r.stop.hit.name}`; } }
    slack += r.wait; if (r.close && mins(r.close) - r.at < slack - r.wait) { slack = mins(r.close) - r.at + r.wait; by = `${r.s.name}, which closes ${r.close}`; }
  }
  return { rows, end: t, missed, early, slack, by };
}

// ---------- plan_route
const MARGIN = 10; // minutes kept before the last closing time in latest_departure
function planRoute(a) {
  const w = when(a), { t0 } = w, after = (t, what) => { const m = mins(t) - t0; if (m < 0) throw new ToolError(`${what} (${t}) is before leave_at (${w.leave}).`); return m * 60; };
  const middle = (a.stops || []).map(x => {
    const s = find(x.at); if (x.action === 'ski') { if (s.hit.kind !== 'run') { const r = R.search(x.at, 200).find(h => h.kind === 'run'); if (!r) throw new ToolError(`"${x.at}" is not a run, so it cannot be skied.`); s.hit = r; } if (!R.descent(s.hit.id)) throw new ToolError(`No full descent is mapped for ${s.hit.name}.`); s.ski = true; delete s.end; }
    if (x.action === 'ride') { if (s.hit.kind !== 'lift') { const l = R.search(x.at, 200).find(h => h.kind === 'lift'); if (!l) throw new ToolError(`"${x.at}" is not a lift, so it cannot be ridden.`); s.hit = l; } s.ride = true; delete s.end; }
    if ((s.ski || s.ride) && w.policy === 'avoid' && statusOf(itemOf(s.hit.kind + s.hit.id)) === 'closed') throw new ToolError(`${s.hit.name} is listed ${label(itemOf(s.hit.kind + s.hit.id))}. ${w.statusNote} Pick another ${s.hit.kind}, or set closed_policy "warn" to plan it anyway.`);
    if (x.stay_minutes) s.stay = x.stay_minutes * 60; if (x.not_before) s.notBefore = after(x.not_before, 'not_before'); if (x.arrive_by) s.by = after(x.arrive_by, 'arrive_by'); return s;
  });
  const stops = [find(a.from), ...middle, find(a.to)], lost = stops.find(s => !R.anchor(s.hit, 'from', s.end).length); if (lost) throw new ToolError(tooFar(lost));
  const count = a.alternatives || 1, plans = [], tired = new Set(); let dropped = 0;
  for (let i = 0; i < count; i++) {
    const p = planOnce(a, w, stops, i ? { tired: new Set(tired) } : {}, i, count);
    if (i) { const all = p.metres.reduce((s, [, m]) => s + m, 0), same = Math.max(...plans.map(q => { const u = new Map(q.metres); return p.metres.reduce((s, [k, m]) => s + (u.has(k) ? m : 0), 0); })); if (all && same / all > .7) { dropped = count - i; break; } }
    plans.push(p); p.used.forEach((m, k) => tired.add(k));
  }
  const detail = a.detail || (count > 1 ? 'summary' : 'full'), parts = plans.map((p, i) => (count > 1 ? `OPTION ${i + 1}\n` : '') + p.text(detail)); if (dropped) parts.push(`No other clearly different route was found (over 70% would be the same runs).`);
  const data = p => { const { steps, lines, ...rest } = p.summary; return detail === 'full' ? { ...rest, steps } : rest; };
  return { summary: plans[0].summary, text: [...parts, `${w.statusNote} "Forecast" means planned to open. Times are estimates and include lift queues.`].join('\n\n'), data: { status: 'ok', date: w.date, closed_policy: w.policy, status_read_at: oldest(), routes: plans.map(data) } };
}

function planOnce(a, w, stops, extra, turn, count) {
  const { t0 } = w, notes = [], from = stops[0], to = stops[stops.length - 1], middle = stops.slice(1, -1), f = a.run_filter || {}, { total, ...per } = a.min_runs || {}, need = Object.fromEntries(Object.entries(per).filter(([, v]) => v > 0));
  let limit = a.time_limit_minutes ? a.time_limit_minutes * 60 : Infinity; if (a.arrive_by) { const m = mins(a.arrive_by) - t0; if (m < 0) throw new ToolError(`arrive_by (${a.arrive_by}) is before leave_at (${w.leave}).`); limit = Math.min(limit, m * 60); }
  const maximise = a.maximise, wants = maximise || total || Object.keys(need).length || a.min_ski_km || a.min_descent_m || a.target_ski_km;
  if (maximise && limit === Infinity && a.max_lifts === undefined) { limit = 3 * 3600; notes.push('No time limit was given, so I planned for 3 hours.'); }
  const hard = limit, fills = maximise || a.target_ski_km, buffer = !fills || hard === Infinity ? 0 : a.buffer_minutes !== undefined ? a.buffer_minutes * 60 : Math.min(900, hard * .08);
  // Colours: what was asked for sets the limit, unless one is given; loosen only when nothing was given
  const order = Object.keys(RANK), asked = [...Object.keys(need), ...(f.colours || []), ...middle.filter(s => s.ski).map(s => net.runs[s.hit.id].diff).filter(Boolean)], top = asked.reduce((m, c) => RANK[c] > RANK[m] ? c : m, asked.length ? 'blue' : 'red');
  if (a.max_colour && RANK[top] > RANK[a.max_colour] && asked.length) throw new ToolError(`max_colour is ${a.max_colour}, but ${top} runs were asked for.`);
  const goal = { need, needRuns: total, needKm: a.min_ski_km, needDrop: a.min_descent_m, targetKm: a.target_ski_km, maximise, repeats: a.allow_repeats, offPiste: a.include_off_piste, limit: hard, soft: hard - buffer, maxLifts: a.max_lifts, pick: runFilter(f), effort: count > 1 ? 800 : 1200 };
  let o, opt; for (const max of a.max_colour ? [a.max_colour] : order.slice(RANK[top])) {
    opt = { ...network(a, w, max), ...extra }; o = planTour(R, stops, goal, opt); const stuck = !o.error && o.missing.length && hard === Infinity && a.max_lifts === undefined && !a.max_colour && max !== 'black'; // for example a GPS start halfway down a harder run
    if (o.error !== 'none' && !stuck) { if (!a.max_colour && max !== top) notes.push(`This is not possible on ${top} runs or easier, so it allows ${max} runs on the way.`); break; }
  }
  if (o.error === 'time') {
    const free = planTour(R, stops, { ...goal, need: {}, needRuns: 0, needKm: 0, needDrop: 0, targetKm: 0, maximise: null, limit: Infinity, soft: Infinity, maxLifts: undefined }, { ...opt, clock: undefined });
    throw new ToolError(`Not possible within these limits: the quickest way past these stops takes ${dur(Math.ceil(o.needs.t / 60 - .01))} and ${o.needs.lifts} lifts${free.error === 'time' ? ', and a stop cannot be reached by its arrive_by time' : ''}. Give more time or lifts, or drop a stop.`);
  }
  if (o.error === 'late') {
    const r = R.route(stops, { ...opt, clock: undefined }), tt = timetable(r, stops, t0), m = tt.missed[0], last = t0 + tt.slack - MARGIN;
    throw new ToolError(`Not possible when leaving at ${w.leave}: ${m ? `you would reach ${m.s.name} at ${clock(m.at)}, and it closes at ${m.close}` : 'a lift on the way closes too early'}. No other way makes it in time. ${last >= 9 * 60 ? `The latest departure for this trip is ${clock(last)}, which keeps ${MARGIN} minutes in hand.` : 'It does not fit in one day.'}`);
  }
  if (o.error) throw new ToolError(`No route: ${explain(stops, { ...opt, clock: undefined })}${opt.closed.size ? ` ${w.statusNote} Set closed_policy "warn" to plan through closed items.` : ''}`);
  if (wants && !o.matching) notes.push(`No run matches run_filter${opt.closed.size ? ' among the runs that are not closed' : ''}, so only the connecting route is planned. Loosen the filter.`);
  for (const s of stops) if (s.twin) notes.push(`There is also ${s.twin}. This uses ${s.hit.name}, so check which one is meant.`);
  if (o.rushed && wants) notes.push('Closing times leave no room for extra runs, so this is only the way there.');
  if (o.missing.length) notes.push(`Not fully possible${hard < Infinity || a.max_lifts !== undefined ? ' within the limits' : ''}: ${o.missing.join(', ')} would be needed.`);
  if (from.hit.kind === 'point') { const n = nearest(from.hit.at); notes.push(`The start is a GPS position ${km(n.d)} from the nearest run or lift, ${km(n.far)} from ${n.place}.${n.d > 300 ? ' That is a long way from the slopes, so check the start with the person.' : ''} The map link starts from the nearest point on the slopes, not the exact position.`); }

  const tt = timetable(o, o.stops, t0), total_min = Math.ceil(tt.end - t0 - .01), arrive = clock(Math.ceil(tt.end - .01)), lines = [], steps = [], tally = {}, ski = {}, rides = {}, closed = new Map(); let no = 0;
  for (const [k, m] of o.used) if (statusOf(itemOf(k)) === 'closed' && (k.startsWith('lift') || m >= 40)) closed.set((itemOf(k).name || 'an unnamed link') + k[0], { name: itemOf(k).name || 'an unnamed link', label: label(itemOf(k)) });
  tt.rows.forEach((r, i) => {
    const add = x => lines.push(`${++no}. ${clock(r.at)} ${x}`), s = r.s; if (r.stop) { if (r.until - r.at >= 1) { add(`Stop at ${r.stop.hit.name} until ${clock(r.until)}`); steps.push({ kind: 'stop', name: r.stop.hit.name, start: clock(r.at), minutes: Math.round(r.until - r.at) }); } return; }
    const st = s.kind === 'walk' ? null : label(r.x), next = tt.rows.slice(i + 1).find(x => x.stop || !x.s.unnamed && x.s.kind !== 'walk'), towards = next ? ` towards ${next.stop ? next.stop.hit.name : next.s.name}` : ` towards ${nameOf(to)}`;
    const push = s.kind === 'run' && s.dz >= 0, bad = st?.startsWith('closed') ? `, LISTED ${st.toUpperCase()}` : '', shut = r.close ? `, closes ${r.close}` : '';
    if (s.kind === 'run' && !s.unnamed && !push) (ski[s.id] ??= { n: s.name, c: s.free ? 'off-piste' : s.diff || 'ungraded', m: 0 }).m += s.len; if (s.kind === 'lift') rides[s.name] = (rides[s.name] || 0) + 1;
    add(s.kind === 'lift' ? `${r.wait >= 1 ? `(after waiting ${dur(r.wait)} for it to open) ` : ''}${s.down ? 'Ride down' : 'Take'} ${s.name} (${s.type.toLowerCase()}) ${s.down ? 'down' : 'up'} to ${s.to} m, ${dur(s.min)}${shut}${bad}`
      : s.kind === 'walk' ? `Walk or skate ${km(s.len)}${towards}, ${dur(s.min)}` : push ? `Push or walk ${km(s.len)} along ${s.unnamed ? 'a flat link' : s.name}${s.dz ? `, ${s.dz} m up` : ''}${towards}, ${dur(s.min)}${bad}`
        : `Ski ${s.unnamed ? `an unnamed ${s.diff || ''} link${towards}`.replace('  ', ' ') : `${s.name} (${s.free ? 'OFF-PISTE itinerary, not groomed' : s.diff || 'ungraded'}${s.diff === 'black' ? `, steepest 100 m about ${steep[s.id]}%` : ''})`}, ${km(s.len)}, ${Math.abs(s.dz)} m down, ${dur(s.min)}${bad}`);
    steps.push({ kind: push ? 'walk' : s.kind, ...(s.kind === 'walk' ? {} : { id: s.kind + s.id }), name: s.kind === 'walk' ? 'Walk or skate' : s.unnamed ? 'Unnamed link' : s.name, ...(s.unnamed || s.kind === 'walk' || push ? { towards: towards.slice(9) } : {}), ...(s.kind === 'lift' ? { type: s.type } : s.kind === 'run' ? { colour: s.free ? 'off-piste' : s.diff || 'ungraded' } : {}), ...(s.resort ? { resort: s.resort } : {}), start: clock(r.at), minutes: Math.max(1, Math.round(s.min)), length_m: s.len, height_change_m: s.dz, ...(st ? { status: statusOf(r.x) } : {}), ...(r.open ? { opens: r.open, closes: r.close } : {}) });
  });
  for (const x of Object.values(ski)) if (x.m >= 300) (tally[x.c] ??= []).push(x.n);
  const twice = Object.entries(rides).filter(([, n]) => n > 1).map(([n, k]) => `${n} (${k} times)`); if (maximise && twice.length) notes.push(`Lifts taken more than once: ${twice.join(', ')}.`);
  if (tt.early.length) notes.push(`Too early: ${tt.early.join(', ')}.`);
  const latest = tt.slack === Infinity ? null : t0 + Math.floor(tt.slack) - MARGIN, tight = latest !== null && latest < t0, spare = hard === Infinity ? 0 : Math.round(hard / 60 - total_min);
  if (buffer && spare >= 1) notes.push(`${dur(spare)} of the time limit is unused: up to ${Math.round(buffer / 60)} min is kept spare on purpose (buffer_minutes), the rest is too short for another run or would only repeat lifts.`);
  if (hard < Infinity && spare < 0) notes.push(`This takes ${dur(total_min)}, longer than the ${dur(hard / 60)} available.`);
  const shut = [...closed.values()], warn = [shut.length && w.policy !== 'ignore' && `WARNING: uses ${shut.length} item${shut.length > 1 ? 's' : ''} listed closed (${shut.map(x => x.name).join(', ')}).`, tight && `WARNING: tight, only ${Math.max(0, Math.floor(tt.slack))} min before missing ${tt.by}.`].filter(Boolean).join(' ');
  const unknown = Object.keys(ski).filter(id => ski[id].m >= 300 && statusOf(net.runs[id]) === 'unknown').map(id => ski[id].n); if (unknown.length) notes.push(`The resort lists no status for ${unknown.join(', ')}.`);

  // The app knows nothing of status or alternatives, so the link names what its own route must leave out
  // For a GPS start or end it uses the first or last point of the route on the slopes, which also keeps the exact position out
  const track = o.steps.flatMap(s => s.line), onRoute = (s, p) => s.hit.kind === 'point' && p ? { ...s, hit: { ...s.hit, at: p.slice(0, 2) } } : s, shared = o.stops.map((s, i) => onRoute(s, i === 0 ? track[0] : i === o.stops.length - 1 ? track[track.length - 1] : null)).map(s => R.decode(R.code(s)));
  const skip = new Set(), { mine } = opt, plain = { max: opt.max, prefer: opt.prefer, noTypes: opt.noTypes, resorts: opt.resorts, steep: opt.steep }; let same = false, quick = 0;
  for (let i = 0; i < 25 && !same; i++) { const g = R.route(shared, { ...plain, avoid: new Set([...mine, ...skip]) }); if (g.error) break; const more = [...g.used.keys()].filter(k => !o.used.has(k)); same = !more.length; quick = g.min; more.forEach(k => skip.add(k)); }
  const url = R.link(shared, { ...plain, avoid: mine, leave: w.leave, skip: [...skip] }, APP); if (!same || Math.abs(o.min - quick) > 2) notes.push('The map may show a slightly different way.');
  const latestText = latest === null ? '' : tight ? '' : `Latest departure ${clock(latest)} (set by ${tt.by}; ${MARGIN} min in hand).`;
  const summary = { from: nameOf(from), to: nameOf(to), leave_at: w.leave, arrive_at: arrive, minutes: total_min, lifts: o.lifts, ski_km: +(o.ski / 1000).toFixed(1), descent_m: o.drop, hardest: o.hardest, runs_by_colour: tally, closed_items: shut.map(x => x.name), ...(latest === null ? {} : { latest_departure: clock(latest), latest_departure_set_by: tt.by }), app_link: url, notes, steps };
  const text = detail => [`${warn ? warn + ' ' : ''}${summary.from} to ${summary.to}: ${dur(total_min)}, leave ${w.leave} on ${dayText(w.date)}, arrive about ${arrive}. ${o.lifts} lifts, ${km(o.ski)} of skiing, ${o.drop} m down, hardest ${o.hardest || 'none'}.`, latestText, `Different runs of 300 m or more: ${Object.entries(tally).sort((x, y) => (RANK[y[0]] ?? 4) - (RANK[x[0]] ?? 4)).map(([c, n]) => `${n.length} ${c} (${n.join(', ')})`).join('; ') || 'none'}.`, ...(detail === 'full' ? lines : []), notes.length ? 'Notes: ' + notes.join(' ') : '', `Open on the map${o.stops.some(s => s.stay || s.notBefore) ? ' (pauses are not shown there)' : ''}: ${url}`].filter(Boolean).join('\n');
  return { summary: { ...summary, lines }, text, used: o.used, metres: [...o.used].filter(([k]) => k.startsWith('run') && itemOf(k).name) };
}
const ask = t => ({ text: t, data: { status: 'needs_start', message: LOCATE } });
const tools = {
  search: a => a.near !== undefined && isHere(a.near) ? ask(LOCATE) : search(a),
  plan_route: a => isHere(a.from) ? ask(locateFirst(isHere(a.to) ? { ...a, to: undefined } : a)) : planRoute(isHere(a.to) ? { ...a, to: a.from } : a),
  travel_times: a => !a.from?.length || a.from.some(isHere) ? ask(LOCATE) : travelTimes(a)
};
const run = Object.fromEntries(Object.entries(tools).map(([k, f]) => [k, a => f(a).text]));
module.exports = { R, search, travelTimes, planRoute, tools, run, ToolError, AREA, LIFTS, setNow: f => { clockNow = f; }, statusOf, itemOf };
if (require.main === module) { const [, , n, j] = process.argv; require('./live.js').refresh(net).then(() => { try { console.log(run[n](JSON.parse(j))); } catch (e) { console.error(e instanceof ToolError ? e.message : e); process.exitCode = 1; } }); }
