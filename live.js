/* Reads opening status, hours and grooming from the public pages of les3vallees.com into the network. Keeps the last reading when a page does not answer. */
const PAGES = ['courchevel', 'meribel', 'les-menuires', 'val-thorens'], URL_ = 'https://www.les3vallees.com/en/live/lifts-and-trails-opening/';
const PAGE = { Courchevel: 'courchevel', 'Méribel': 'meribel', 'Les Menuires & Saint-Martin': 'les-menuires', 'Val Thorens': 'val-thorens', Orelle: 'val-thorens' };
const LABELS = /^(opened|forecast|closed|closed \(off season\))$/i, FRESH = 5 * 60e3;
const norm = s => s.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const text = s => s.replace(/&#0?39;|&apos;|&rsquo;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x([0-9a-f]+);/gi, (m, c) => String.fromCodePoint(parseInt(c, 16))).replace(/&#(\d+);/g, (m, c) => String.fromCodePoint(+c)).trim();

// One page as a map: "run|name" or "lift|name" to { status, hours, groomed }
function parse(html) {
  const out = new Map();
  for (const b of html.split('<div class="prl__state-track-item">').slice(1)) {
    const name = /label-container">\s*<span>([^<]*)<\/span>/.exec(b), status = /class="tag[^"]*">([^<]*)</.exec(b), hours = /schedule">\s*(\d\d:\d\d)\s+(\d\d:\d\d)\s*</.exec(b);
    if (!name || !status || !LABELS.test(text(status[1]))) continue;
    const run = /<circle[^>]*r="6"/.test(b), key = `${run ? 'run' : 'lift'}|${norm(text(name[1]))}`;
    if (!out.has(key)) out.set(key, { status: text(status[1]), hours: hours ? `${hours[1]} ${hours[2]}` : null, groomed: b.includes('M23.478 16.185') });
  }
  return out;
}
function apply(net, page, items, at) {
  for (const [list, kind] of [[net.runs, 'run'], [net.lifts, 'lift']]) for (const x of list) {
    if (PAGE[x.resort] !== page || !x.official) continue;
    const i = items.get(`${kind}|${norm(x.official)}`); if (!i) { x.status = null; continue; }
    x.status = i.status; if (i.hours) x.hours = i.hours; if (kind === 'run') x.groomed = +i.groomed;
  }
  net.meta.read[page] = at;
}
let last = 0, busy = null;
// Never throws. A failed page keeps its older reading, and net.meta.read says how old that is.
function refresh(net, get = fetch, now = Date.now()) {
  if (now - last < FRESH) return Promise.resolve();
  return busy ??= Promise.all(PAGES.map(async page => {
    try {
      const r = await get(URL_ + page, { signal: AbortSignal.timeout(6000), headers: { accept: 'text/html' } }); if (!r.ok) throw Error(`status ${r.status}`);
      const items = parse(await r.text()); if (items.size < 40) throw Error('unexpected page'); apply(net, page, items, new Date(now).toISOString()); return true;
    } catch (e) { console.error(`${page}: ${e.message}`); return false; }
  })).then(ok => { last = ok.every(Boolean) ? now : now - FRESH + 60e3; }).finally(() => { busy = null; });
}
module.exports = { refresh, parse, apply, PAGES, PAGE };
