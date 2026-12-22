import test from 'node:test'; import assert from 'node:assert'; import { POST, GET } from '../api/mcp.mjs';
globalThis.fetch = async () => ({ ok: false, status: 503 }); // tests never call the resort
const call = (method, params, id = 1) => POST(new Request('https://x.test/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) }));
const body = async r => { const t = await r.text(); return JSON.parse(t.startsWith('{') ? t : t.split('\n').find(l => l.startsWith('data: {')).slice(6)); };
test('initialize, list and call (2025 clients)', async () => {
  assert.equal((await body(await call('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } }))).result.serverInfo.name, 'ski-navigator');
  assert.deepEqual((await body(await call('tools/list', {}))).result.tools.map(t => t.name).sort(), ['plan_route', 'search', 'travel_times']);
  assert.match((await body(await call('tools/call', { name: 'plan_route', arguments: { from: 'Les Menuires', to: 'Méribel Village', min_runs: { black: 3 }, closed_policy: 'ignore' } }))).result.content[0].text, /[3-9] black/);
  const r = (await body(await call('tools/call', { name: 'plan_route', arguments: { from: 'Val Thorens', to: 'Les Menuires', closed_policy: 'ignore' } }))).result; assert.ok(r.structuredContent.routes[0].steps.length); assert.equal(r.structuredContent.routes[0].lines, undefined);
  for (const [name, a] of [['plan_route', { to: 'Méribel' }], ['search', { query: 'Ours' }], ['travel_times', { from: ['Val Thorens'] }]]) { const x = (await body(await call('tools/call', { name, arguments: a }))).result; assert.ok(!x.isError, JSON.stringify(x).slice(0, 300)); assert.ok(x.structuredContent.status); }
  assert.equal((await body(await call('tools/call', { name: 'plan_route', arguments: { from: 'Narnia', to: 'Méribel' } }))).result.isError, true);
});
test('other origins and GET are refused', async () => { assert.equal((await POST(new Request('https://x.test/mcp', { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' }))).status, 403); assert.equal((await GET(new Request('https://x.test/mcp'))).status, 405); });
