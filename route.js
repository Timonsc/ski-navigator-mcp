#!/usr/bin/env node
/* Ask for a route from the command line:
   node route.js "from Val Thorens to Courchevel 1850, no black runs"
   node route.js --search saulire        find slopes, lifts, villages
   node route.js --json "..."            full detail                      */
const fs = require('fs'), path = require('path'), R = require('./router.js');
const r = R.create(JSON.parse(fs.readFileSync(path.join(__dirname, 'data/network.json'))));
const a = process.argv.slice(2), json = a.includes('--json'), q = a.filter(x => !x.startsWith('--')).join(' ');
if (a.includes('--search')) { r.search(q, 15).forEach(h => console.log(`${h.name}  [${h.sub}]`)); process.exit(); }
const p = r.parse(q), pick = s => { const h = s && s.q && r.search(s.q, 1)[0]; if (!h) { console.error('Not found:', s ? s.q || 'your location (name a place)' : 'start or destination missing'); process.exit(1); } return { hit: h, end: s.end }; };
const stops = [p.from, ...p.vias, p.to].map(pick), o = r.route(stops, p.options);
if (o.error) { console.error('No route with these limits', p.options); process.exit(1); }
if (json) { console.log(JSON.stringify(o)); process.exit(); }
console.log(stops.map(s => `${s.hit.name} (${s.hit.sub}${s.end ? ', ' + s.end : ''})`).join('  ->  '), JSON.stringify(p.options));
console.log(`${Math.round(o.min)} min, ${o.lifts} lifts, ${(o.ski / 1000).toFixed(1)} km skiing, ${o.drop} m down, hardest ${o.hardest || 'none'}`);
o.steps.forEach((s, i) => console.log(`${i + 1}. ${s.kind === 'lift' ? (s.down ? 'Ride down ' : 'Take ') + s.name + ' (' + s.type + ')' : s.kind === 'run' ? 'Ski ' + s.name + (s.unnamed ? '' : ' (' + s.diff + ')') : s.name}: ${s.len} m, ${s.from} -> ${s.to} m, ${s.min.toFixed(1)} min${s.hours ? ', open ' + s.hours.replace(' ', '-') : ''}`));
