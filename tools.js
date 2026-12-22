/* The tools that Claude gets. Used by the MCP server (api/mcp.mjs) and the command line:
   node tools.js plan_route '{"from":"Les Menuires","to":"Méribel Village","min_runs":{"black":3}}' */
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

const steepest = id => Math.max(0, ...net.segs.filter(s => s.run === id).map(s => s.pitch));
function searchPlaces({ query, colour, kind, limit = 12 }) {
  let hits = R.search(query, 200); if (kind) hits = hits.filter(h => kind === 'place' ? !['lift', 'run'].includes(h.kind) : h.kind === kind); if (colour) hits = hits.filter(h => h.diff === colour);
  return hits.length ? hits.slice(0, limit).map(h => {
    if (h.kind === 'lift') { const l = net.lifts[h.id]; return `${h.name} (${h.sub}): ${km(l.len)}, ${l.bottom} to ${l.top} m, about ${dur(l.mins)}${l.hours ? `, open ${l.hours.replace(' ', '-')}` : ''}${flag(l)}`; }
    if (h.kind === 'run') { const r = net.runs[h.id], d = R.descent(h.id), steep = steepest(h.id); return `${h.name} (${r.free ? `Off-piste itinerary, ${r.resort}` : h.sub}): ${d ? `${km(d.len)} descent, ${d.drop} m drop` : 'no full descent mapped'}${steep ? `, steepest 100 m about ${steep}%` : ''}${r.hours ? `, open ${r.hours.replace(' ', '-')}` : ''}${flag(r)}`; }
    return `${h.name} (${h.sub}), ${net.nodes[net.places[h.id].node][2]} m`;
  }).join('\n') : `Nothing found for "${query}".`;
}
const flag = x => /closed/i.test(x.status || '') ? `, listed "${x.status}" on ${DATA}` : '';

function planRoute(a) {
  const from = find(a.from), to = find(a.to), vias = (a.via || []).map(find), leave = a.leave_at || '09:30', t0 = mins(leave);
  const avoid = new Set((a.avoid || []).map(q => { const { hit } = find(q); if (!['lift', 'run'].includes(hit.kind)) throw new ToolError(`"${q}" is a place. Only runs and lifts can be avoided.`); return hit.kind + hit.id; }));
  let minutes = a.time_limit_minutes; if (a.arrive_by) { const m = mins(a.arrive_by) - t0; if (m <= 0) throw new ToolError(`arrive_by (${a.arrive_by}) is not after leave_at (${leave}).`); minutes = Math.min(minutes || Infinity, m); }
  const need = Object.fromEntries(Object.entries(a.min_runs || {}).filter(([, v]) => v > 0)), tour = a.favour_colour || Object.keys(need).length;
  const notes = []; let o, stops, opt;
  if (tour) {
    if (a.favour_colour && !minutes) { minutes = 180; notes.push('No time limit was given, so I planned for 3 hours.'); }
    const spare = minutes ? Math.min(15, minutes * .08) : 0; // keep a margin before the deadline
    o = planTour(R, from, to, { need, favour: a.favour_colour, minutes: minutes && minutes - spare, max: a.max_colour, prefer: a.prefer, avoid }, vias);
    if (o.error === 'colour') throw new ToolError(`max_colour is ${o.max}, but harder runs were asked for.`);
    if (o.missing?.length) notes.push(`Not fully possible${minutes ? ' within the time' : ''}: ${o.missing.join(' and ')} would be needed.`);
    stops = o.stops; opt = o.options;
  } else { opt = { max: a.max_colour || 'black', prefer: a.prefer, avoid }; stops = [from, ...vias, to]; o = R.route(stops, opt); }
  if (o.error) throw new ToolError(o.error === 'far' ? 'That position is not near a run or lift in Les 3 Vallées.' : `No route from ${from.hit.name} to ${to.hit.name} on ${opt?.max || o.max} runs or easier${avoid.size ? ' with those runs and lifts avoided' : ''}. Try a harder max_colour or fewer limits.`);
  if (minutes && o.min > minutes) notes.push(`This takes ${dur(o.min)}, longer than the ${dur(minutes)} available.`);
  let t = t0; const closed = [], tally = {}, seen = new Set();
  const lines = o.steps.map((s, i) => {
    const at = t; t += s.min; let w = '';
    if (s.hours) { const [x, y] = s.hours.split(' ').map(mins); if (at > y) w = ` (WARNING: closes ${clock(y)})`; else if (at < x) w = ` (WARNING: opens ${clock(x)})`; else if (y - at < 20) w = ` (tight: closes ${clock(y)})`; if (w) notes.push(`${s.name}: you get there about ${clock(at)}${w}.`); }
    if (/closed/i.test(s.status || '')) closed.push(s.name);
    if (s.kind === 'run' && !s.unnamed && s.len >= 300 && !seen.has(s.id)) { seen.add(s.id); const c = s.free ? 'off-piste' : s.diff; tally[c] = [...(tally[c] || []), s.name]; }
    const what = s.kind === 'lift' ? `${s.down ? 'Ride down' : 'Take'} ${s.name} (${s.type.toLowerCase()}) ${s.down ? 'down' : 'up'} to ${s.to} m` : s.kind === 'run' ? `Ski ${s.unnamed ? `an unnamed ${s.diff || ''} link` : `${s.name} (${s.free ? 'OFF-PISTE itinerary, not groomed' : s.diff || 'ungraded'}${s.diff === 'black' ? `, steepest 100 m about ${steepest(s.id)}%` : ''})`}, ${km(s.len)}, ${Math.abs(s.dz)} m ${s.dz <= 0 ? 'down' : 'up'}` : `Walk or skate ${km(s.len)}`;
    return `${i + 1}. ${clock(at)} ${what}, ${dur(s.min)}${w}`;
  });
  if (closed.length) notes.push(`Listed closed on ${DATA}: ${[...new Set(closed)].join(', ')}. Check before going.`);
  const url = avoid.size ? null : R.link(stops, { max: opt.max, prefer: opt.prefer, leave }, APP);
  const summary = { from: from.hit.name, to: to.hit.name, leave_at: leave, arrive_at: clock(t), minutes: Math.round(o.min), lifts: o.lifts, ski_km: +(o.ski / 1000).toFixed(1), descent_m: o.drop, hardest: o.hardest, runs_by_colour: tally, app_link: url };
  return { summary, text: [`${from.hit.name}${from.end ? ` (${from.end})` : ''} to ${to.hit.name}${to.end ? ` (${to.end})` : ''}: ${dur(o.min)}, leave ${leave}, arrive about ${clock(t)}. ${o.lifts} lifts, ${km(o.ski)} of skiing, ${o.drop} m down, hardest ${o.hardest || 'none'}.`, `Runs of 300 m or more: ${Object.entries(tally).sort((x, y) => (RANK[y[0]] ?? 4) - (RANK[x[0]] ?? 4)).map(([c, n]) => `${n.length} ${c} (${n.join(', ')})`).join('; ') || 'none'}.`, ...lines, ...(notes.length ? ['Notes: ' + notes.join(' ')] : []), url ? `Open on the map: ${url}` : 'No map link, because avoided runs and lifts cannot be put in a link.', `Times are estimates that include lift waits. Hours are from ${DATA}; live closures are not known.`].join('\n') };
}
module.exports = { R, searchPlaces, planRoute, ToolError };
if (require.main === module) { const [, , n, j] = process.argv; try { console.log(n === 'search_places' ? searchPlaces(JSON.parse(j)) : planRoute(JSON.parse(j)).text); } catch (e) { console.error(e instanceof ToolError ? e.message : e); process.exit(1); } }
