// Cases from the first review by a client, on a fixed evening with fixed closures
const test = require('node:test'), assert = require('node:assert'), tools = require('../tools.js'), live = require('../live.js'), { planRoute, search, travelTimes, R } = tools, { net } = R;
tools.setNow(() => new Date('2026-12-22T21:15:00Z')); // 22:15 in Paris
const SHUT = ['Lapin', 'Golf', 'Biche', 'Blanchot', 'Tougnète 1', 'Tougnète 2'];
[...net.runs, ...net.lifts].forEach(x => { if (x.official && !/off season/i.test(x.status || '')) x.status = SHUT.includes(x.name) && x.resort === 'Méribel' ? 'Closed' : 'Forecast'; });
const loop = { from: 'Les Menuires', to: 'Les Menuires', max_colour: 'blue', stops: [{ at: 'Méribel Village', stay_minutes: 30 }], leave_at: '09:30' }, open = { ...loop, closed_policy: 'ignore' }, fails = (a, re) => assert.throws(() => planRoute(a), e => { assert.match(e.message, re); return e instanceof tools.ToolError; });
test('closed items are avoided, or named in the first line', () => {
  fails(loop, /Méribel Village.*(listed closed).*Nearest village/s);
  const r = planRoute({ ...loop, closed_policy: 'warn' }); assert.match(r.text, /^WARNING: uses \d+ items? listed closed \(/); assert.ok(r.summary.closed_items.includes('Lapin'));
  const v = planRoute({ from: 'Les Menuires', to: 'La Tania' }); assert.deepEqual(v.summary.closed_items, []); assert.ok(v.summary.steps.every(s => s.status !== 'closed'));
  fails({ from: 'Méribel', to: 'Méribel', stops: [{ at: 'Lapin', action: 'ski' }] }, /Lapin is listed closed/);
});
test('a missed last lift is not a route, and the latest departure is given', () => {
  const back = { from: 'Méribel Village', to: 'Les Menuires', max_colour: 'blue', closed_policy: 'ignore' }; fails({ ...back, leave_at: '16:10' }, /Tougnète 2 at 16:\d\d, and it closes at 16:35.*latest departure for this trip is 15:\d\d/);
  const s = planRoute({ ...back, leave_at: '15:30' }).summary; assert.match(s.latest_departure, /^15:[45]\d$/); assert.match(s.latest_departure_set_by, /closes/); assert.ok(planRoute({ ...back, leave_at: s.latest_departure }).summary.minutes);
  fails({ ...back, leave_at: '22:11' }, /Lifts are closed at 22:11.*2026-12-23/);
});
test('a limit equal to the unrestricted time is accepted', () => { for (const from of ['Les Menuires', '45.3241,6.5352']) { const a = { ...open, from, to: from }, m = planRoute(a).summary.minutes; assert.equal(planRoute({ ...a, time_limit_minutes: m }).summary.minutes, m); assert.throws(() => planRoute({ ...a, time_limit_minutes: m - 5 }), new RegExp(`takes ${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`)); } });
test('filling time does not use moving carpets, and the spare time is explained', () => {
  const a = { from: 'Les Menuires', to: 'Méribel Village', max_colour: 'blue', time_limit_minutes: 300, maximise: 'distance', closed_policy: 'ignore' }, r = planRoute(a); assert.ok(r.summary.steps.every(s => s.type !== 'Moving carpet')); assert.match(r.text, /unused.*buffer_minutes/);
  assert.ok(planRoute({ ...a, buffer_minutes: 0 }).summary.minutes > 280);
});
test('links hide the exact position and lead to the same route', () => {
  const r = planRoute({ from: '45.3241,6.5352', to: 'Val Thorens' }), u = new URL(r.summary.app_link).searchParams; assert.doesNotMatch(r.text + JSON.stringify(r.data), /45\.3241|6\.5352/); assert.match(u.get('from'), /^45\.32\d+,6\.53\d+$/);
  for (const a of [{ from: 'Val Thorens', to: 'La Tania', alternatives: 2 }, { from: 'La Tania', to: 'Saint Martin' }]) for (const x of planRoute(a).data.routes) { const q = new URL(x.app_link).searchParams, g = R.route([q.get('from'), ...(q.get('via') || '').split('_').filter(Boolean), q.get('to')].map(R.decode), { max: q.get('max'), avoid: new Set((q.get('skip') || '').split('_')) }); assert.ok(Math.abs(g.min - x.minutes) <= 1.5, `${g.min} ${x.minutes}`); assert.equal(g.lifts, x.lifts); }
});
test('the error names the items that block the way', () => { fails({ from: 'Les Menuires', to: 'Méribel Village', max_colour: 'blue', avoid: ['Lapin', 'Golf'], closed_policy: 'ignore' }, /Méribel Village needs .*Lapin \(avoided\)/); fails({ from: 'Les Menuires', to: 'Méribel Village', max_colour: 'green', closed_policy: 'ignore' }, /blue runs|red runs/); });
test('status, hours and dates are explicit', () => {
  const s = search({ query: 'Ours', kind: 'run', limit: 1 }); assert.match(s.text, /status forecast/); assert.match(s.text, /Status read Tuesday 22 December \d\d:\d\d/); assert.equal(s.data.items[0].status, 'forecast'); assert.ok(s.data.status_read_at);
  const r = planRoute({ from: 'Val Thorens', to: 'Les Menuires' }); assert.equal(r.data.date, '2026-12-23'); assert.match(r.text, /check again that morning/); assert.ok(r.summary.steps.filter(x => x.kind === 'lift').every(x => x.closes));
  assert.equal(planRoute({ from: 'Val Thorens', to: 'Les Menuires', date: '2026-12-30' }).data.closed_policy, 'warn'); fails({ from: 'Val Thorens', to: 'Les Menuires', date: '2026-12-01' }, /in the past/); fails({ from: 'Val Thorens', to: 'Les Menuires', date: '2026-02-31' }, /not a date/);
});
test('alternatives differ', () => { const r = planRoute({ from: 'Val Thorens', to: 'La Tania', alternatives: 3 }).data.routes; assert.ok(r.length >= 2); assert.equal(new Set(r.map(x => JSON.stringify(x.runs_by_colour))).size, r.length); assert.equal(r[0].steps, undefined); });
test('unnamed links say where to, and uphill bits are not skiing', () => { const s = planRoute(open).summary; for (const x of s.lines) { if (/unnamed/.test(x)) assert.match(x, /towards/); if (/ m up/.test(x)) assert.doesNotMatch(x, / Ski /); } });
test('closed places are left out of travel times', () => { const t = travelTimes({ from: ['Les Menuires'], to: ['Méribel Village'], max_colour: 'blue' }); assert.equal(t.data.places[0].minutes[0], null); assert.ok(travelTimes({ from: ['Les Menuires'], to: ['Méribel Village'], max_colour: 'blue', closed_policy: 'ignore' }).data.places[0].minutes[0] > 30); });
test('live pages: parsed when good, older reading kept when not', async () => {
  const item = (n, st, circle) => `<div class="prl__state-track-item"><svg>${circle ? '<circle cx="1" r="6" fill="#00A0FF"/>' : ''}</svg><span class="prl__state-track-label-container"> <span>${n}</span></span><span class="prl__state-track-label-schedule">09:10 16:20</span><span class="tag tag--x">${st}</span></div>`;
  const html = item('Ours', 'Opened', 1) + item('Golf', 'Closed (off season)') + Array.from({ length: 50 }, (_, i) => item('X' + i, 'Forecast')).join(''), copy = structuredClone(net), was = copy.meta.read.courchevel;
  await live.refresh(copy, async u => u.endsWith('/meribel') ? { ok: true, text: async () => html } : { ok: false, status: 500 }, Date.parse('2026-12-23T08:00:00Z'));
  assert.equal(copy.runs.find(x => x.name === 'Ours').status, 'Opened'); assert.equal(copy.lifts.find(x => x.name === 'Golf').hours, '09:10 16:20'); assert.equal(copy.meta.read.meribel, '2026-12-23T08:00:00.000Z'); assert.equal(copy.meta.read.courchevel, was);
});
