const test = require('node:test'), assert = require('node:assert'), tools = require('../tools.js'), { R } = tools;
const best = q => R.named(q)?.name || R.search(q, 1)[0]?.name, goal = t => { const p = R.parse(t); return p.to && R.search(p.to.q, 1)[0]?.name + (p.to.end ? ` ${p.to.end}` : ''); };
const NAMES = {
  'Sommet des 3 Vallées': ['sommet de trois Vallees', 'Sommet des Trois Vallées', 'sommet 3 vallees', 'sommet des trois valles', 'top of the 3 valleys', 'top of the Three Valleys', 'three valleys summit', 'Sommet des 3 Vallée', 'Col du Bouchet', 'top van de drie valleien'],
  'La Saulire': ['Saulire summit', 'sommet de la Saulire', 'Saulire'], 'Cime Caron': ['Cime de Caron', 'sommet Cime Caron', 'cime carron'], 'Col de la Chambre': ['col de la chambre', 'Mont de la Chambre'],
  'Col de Rosaël': ['Col de Rosael', 'Rosaël pass'], 'Col de Thorens': ['col de thorens'], 'Mont de la Challe': ['La Challe', 'mont de la chale'], 'Col de Chanrossa': ['col de chanrossa'], 'Cherferie': ['cherferie'],
  'Roc des Trois Marches': ['3 marches', 'trois marches', 'Roc des 3 Marches'], 'Pointe de la Masse': ['La Masse', 'sommet de la Masse'], 'Mont Vallon': ['mont vallon', 'Mt Vallon', 'top of Mont Vallon'],
  'Le Cap Horn': ['cap horn', 'restaurant Cap Horn'], 'La Soucoupe': ['soucoupe'], 'Le Chalet de Pierres': ['chalet de pierres'], 'Caron 3200': ['caron 3200'],
  'Grand Fond': ['VT26', 'vt 26'], 'Bouchet': ['OR5'], 'Saint-Bon (bus back)': ['Saint Bon', 'St Bon'], 'Saint-Martin-de-Belleville': ['St Martin'], 'Les Menuires - Reberty': ['Reberty village', 'Reberty 2000'], 'Méribel (Chaudanne)': ['Meribel', 'La Chaudanne'], 'Val Thorens': ['val thorens']
};
test('names people use, in several spellings and languages', () => { for (const [name, qs] of Object.entries(NAMES)) for (const q of qs) assert.equal(best(q), name, q); });
test('the same in full sentences', () => {
  for (const t of ['from Val Thorens to sommet de trois Vallees', 'naar de top van de 3 valleien', "je veux aller au sommet des trois vallées", 'van Val Thorens naar Sommet des Trois Vallées', 'take me to the top of the three valleys', 'nach Sommet des 3 Vallées']) assert.equal(goal(t), 'Sommet des 3 Vallées', t);
  assert.equal(goal('to the top of Côte Brune'), 'Côte Brune top'); assert.equal(goal('naar de top van Cime Caron').replace(' top', ''), 'Cime Caron');
});
test('every place is found by its own name and other names, and is on the network', () => { for (const p of R.net.places) { for (const q of [p.name, ...p.alias]) assert.ok(best(q) === p.name || /folie douce/i.test(q) && /Folie Douce/.test(best(q)), `${q}: ${best(q)}`); assert.ok(R.net.nodes[p.node]); } });
test('every lift and run is still found by its own name', () => { for (const [k, list] of [['lift', R.net.lifts], ['run', R.net.runs]]) list.forEach((x, i) => { if (x.name && (k === 'lift' || R.runTop[i] !== null)) assert.ok(R.search(x.name, 40).some(h => h.kind === k && h.name === x.name), x.name); }); });
test('the summit is a destination, there and back', () => {
  tools.setNow(() => new Date('2026-12-22T07:00:00Z')); const s = tools.planRoute({ from: 'Val Thorens', to: 'sommet de trois Vallees', closed_policy: 'ignore' }).summary; assert.equal(s.to, 'Sommet des 3 Vallées'); assert.equal(s.steps.at(-1).name, 'Bouchet'); assert.ok(tools.planRoute({ from: 'Sommet des 3 Vallées', to: 'Val Thorens', closed_policy: 'ignore' }).summary.minutes < 90);
  assert.ok(tools.planRoute({ from: 'Méribel', to: 'La Tania', avoid: ['Vizelle', 'Signal'], closed_policy: 'ignore' }).summary.minutes);
});
test('every restaurant can be reached and left, and a shared name is pointed out', () => {
  for (const [q, name] of [['Folie Douce Val Thorens', 'La Folie Douce (Val Thorens)'], ['pepe nicolas', 'Chez Pépé Nicolas'], ['restaurant La Sittelle', 'La Sittelle (restaurant)'], ['chalet de la marine', 'Chalet de la Marine']]) assert.equal(best(q), name);
  const o = { max: 'black' }, home = { hit: R.search('Val Thorens', 1)[0] }; R.net.places.forEach((p, id) => { if (p.kind !== 'restaurant') return; const s = { hit: { kind: p.kind, id, name: p.name } }; assert.ok(!R.route([home, s], o).error, p.name); assert.ok(!R.route([s, home], o).error, p.name); });
  assert.match(tools.planRoute({ from: 'Val Thorens', to: 'Folie Douce', closed_policy: 'ignore' }).text, /There is also La Folie Douce/);
});
