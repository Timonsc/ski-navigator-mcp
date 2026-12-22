// MCP server for Claude: read-only, no sign-in, keeps nothing between requests.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import tools from '../tools.js';

const colour = z.enum(['green', 'blue', 'red', 'black']), readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const spot = 'Village, lift, run or summit name; "top of X" or "bottom of X" for a lift or run; or GPS "45.3290,6.5790"';
const run = f => { try { return f(); } catch (e) { if (!(e instanceof tools.ToolError)) console.error(e); return { content: [{ type: 'text', text: e instanceof tools.ToolError ? e.message : 'The planner failed on this request.' }], isError: true }; } };

function server() {
  const s = new McpServer({ name: 'ski-navigator', title: '3 Vallées ski navigator', version: '1.0.0' }, {
    instructions: 'Plans ski routes in Les 3 Vallées (Courchevel, Méribel, Les Menuires, Saint-Martin, Val Thorens, Orelle). Always use plan_route for a route instead of making one up. Ask for the start only if the person has not said where they are. Give them the map link, and repeat any warning about closing times, off-piste itineraries or closed runs.'
  });
  s.registerTool('plan_route', {
    title: 'Plan a ski route', annotations: readOnly,
    description: 'Plan a route or a tour on skis, with times, lifts and runs step by step and a link that opens it on the map. For goals such as "at least 3 black runs" use min_runs; for "many blue runs" use favour_colour with a time limit; for "be there in 3 hours" use time_limit_minutes.',
    inputSchema: z.object({
      from: z.string().max(100).describe(`Start. ${spot}`), to: z.string().max(100).describe('Destination, same forms as from. May equal from for a round trip.'),
      via: z.array(z.string().max(100)).max(6).optional().describe('Places to pass, in order'),
      min_runs: z.object({ green: z.number().int().min(0).max(15), blue: z.number().int().min(0).max(15), red: z.number().int().min(0).max(15), black: z.number().int().min(0).max(15) }).partial().optional().describe('Least number of different runs to ski per colour, such as {"black": 3}. Finds the quickest way to do so.'),
      favour_colour: colour.optional().describe('Ski as much of this colour as fits in the time'),
      time_limit_minutes: z.number().int().min(5).max(600).optional().describe('Must arrive within this many minutes'),
      leave_at: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).optional().describe('Local start time HH:MM, used to check opening hours. Pass the current time if the person leaves now. Default 09:30.'),
      arrive_by: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).optional().describe('Local deadline HH:MM, instead of time_limit_minutes'),
      max_colour: colour.optional().describe('Hardest colour allowed anywhere on the way. Set it when the person names a limit. Default: black for a plain route, otherwise the hardest colour asked for (at least blue).'),
      prefer: z.enum(['fastest', 'easiest', 'lifts']).optional().describe('lifts means fewest lifts'),
      avoid: z.array(z.string().max(100)).max(30).optional().describe('Runs or lifts to avoid, such as closed ones')
    })
  }, a => run(() => { const r = tools.planRoute(a); return { content: [{ type: 'text', text: r.text }] }; }));
  s.registerTool('search_places', {
    title: 'Find runs, lifts and places', annotations: readOnly,
    description: 'Look up villages, summits, lifts and runs by name, with length, height, steepness and opening hours.',
    inputSchema: z.object({ query: z.string().min(1).max(100), kind: z.enum(['place', 'lift', 'run']).optional(), colour: colour.optional(), limit: z.number().int().min(1).max(30).optional() })
  }, a => run(() => ({ content: [{ type: 'text', text: tools.searchPlaces(a) }] })));
  return s;
}
const handler = createMcpHandler(server);
const okOrigin = o => !o || /^https:\/\/([a-z0-9-]+\.)*claude\.(ai|com)$/.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
const serve = req => okOrigin(req.headers.get('origin')) ? handler.fetch(req) : new Response('Origin not allowed', { status: 403 });
export { serve as POST, serve as GET, serve as DELETE };
