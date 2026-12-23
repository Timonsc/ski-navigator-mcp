// MCP server for Claude: read-only, no sign-in, keeps nothing between requests.
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import tools from '../tools.js';
import live from '../live.js';

const colour = z.enum(['green', 'blue', 'red', 'black']), readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const spot = 'a village, district, summit, pass, mountain restaurant, lift or run name (also a lift number such as VT26); loose spelling is fine; "top of X" or "bottom of X" for a lift or run; or GPS "45.3290,6.5790"', name = z.string().min(1).max(100), time = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/), num = (a, b) => z.number().min(a).max(b), int = (a, b) => z.number().int().min(a).max(b);
const resort = z.enum(Object.keys(tools.AREA)), facing = z.array(z.enum(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']));
const filter = {
  colours: z.array(colour).optional(), resorts: z.array(resort).optional().describe('courchevel includes La Tania; les-menuires includes Saint-Martin'), min_length_m: num(0, 10000).optional(), max_length_m: num(0, 10000).optional(),
  min_steepness: num(0, 150).optional().describe('Percent, on the steepest 100 m. Rough guide: green under 25, blue 25 to 35, red 35 to 45, black 45 and more'), max_steepness: num(0, 150).optional(),
  min_altitude_m: num(0, 3500).optional().describe('Lowest point of the run, for better snow'), facing: facing.optional().describe('Compass direction the run faces. In winter N, NE and NW keep cold snow; E gets morning sun, S midday sun, W afternoon sun'), groomed_only: z.boolean().optional()
};
const status = z.enum(['open', 'forecast', 'closed', 'unknown']), answer = z.enum(['ok', 'needs_start']);
const planning = {
  date: z.string().regex(/^\d{4}-\d\d-\d\d$/).optional().describe('Day of the plan, YYYY-MM-DD. If left out: today, or tomorrow once leave_at has passed.'),
  closed_policy: z.enum(['avoid', 'warn', 'ignore']).optional().describe('Runs and lifts the resort lists as closed. avoid: never use them, and say what blocks the way. warn: use them, but say so in the first line. ignore: use them without a headline warning. Default: avoid for plans up to the day after the status was read, warn for later days.')
};
const limits = {
  max_colour: colour.optional().describe('Hardest colour allowed anywhere, connections included. Set it whenever the person names a limit or a skill level. If left out, the colours asked for set the limit, or red.'),
  max_steepness_anywhere: num(10, 150).optional().describe('No run on the way may be steeper than this percentage'), avoid: z.array(name).max(40).optional().describe('Named runs or lifts to avoid, such as closed or crowded ones'),
  avoid_lift_types: z.array(z.enum(Object.keys(tools.LIFTS))).optional(), only_resorts: z.array(resort).optional().describe('Stay inside these resorts, also for connections'), prefer: z.enum(['fastest', 'easiest', 'lifts']).optional().describe('How to connect stops; lifts means fewest lifts')
};
const run = async f => { await live.refresh(tools.R.net); try { const { text, data } = f(); return { content: [{ type: 'text', text }], structuredContent: data }; } catch (e) { const known = e instanceof tools.ToolError; if (!known) console.error(e); return { content: [{ type: 'text', text: known ? e.message : 'The planner failed on this request.' }], isError: true }; } };

function server() {
  const s = new McpServer({ name: 'ski-navigator', title: '3 Vallées ski navigator', version: '3.2.0' }, {
    instructions: `Plans skiing in Les 3 Vallées (Courchevel, La Tania, Méribel, Les Menuires, Saint-Martin, Val Thorens, Orelle).
The tools are building blocks. Translate any request, however unusual, into them, and combine several calls when one is not enough:
- Fixed parts go in plan_route stops, in order, with action, stay and times. Wishes go in min_runs, min_ski_km, maximise and run_filter. Hard limits go in max_colour, max_lifts, time and the avoid options.
- For wishes that no option covers, use search to pick runs yourself, then pass them to plan_route as stops with action "ski".
- Groups: use travel_times with several starts to find where to meet, then plan one route each. Mixed levels: plan each person with their own max_colour to the same meeting stop and time.
- Options for the same trip: set alternatives to 2 or 3. Several days: call plan_route once for each date, and put runs already skied in avoid for variety.
- If a call says something is not possible, loosen the least important wish, try again, and tell the person what you changed.
- No start named means: start where the person is now. Do not ask and do not assume a village. Get their current location with your own location tool (exact if you can choose) and pass it as from, "latitude,longitude". The connector cannot read the phone itself. Ask for a start only if you have no location tool, it is refused, or they are not near the slopes. This also holds in the evening: if lifts are closed now, plan for the next opening (set date) and use the current location if it is near the slopes. For later days, ask if no start is given.
- Closed runs and lifts are avoided by default. If that blocks the way, tell the person what blocks it and offer the nearest reachable village. Use closed_policy "warn" only if they want the route anyway.
Never make up runs, lifts or times. Pass the current local time as leave_at if they leave now. Weather and snow are not in the data. About 55 mountain restaurants and huts are (list them with search kind "place" and near), but not their opening hours, prices or quality, and not the restaurants in the villages: say so, and advise to check that a lunch stop is open.
In the answer, give the map link, the latest departure and when the status was read. Put warnings about closed runs, tight lifts and off-piste itineraries first. Summarise long routes instead of listing every step.`
  });
  s.registerTool('plan_route', {
    title: 'Plan a ski route or tour', annotations: readOnly,
    description: 'Plans a timed route on skis from any mix of start, end, ordered stops, goals and limits, and returns every lift and run with a map link. Without goals it is the best way there; with goals it adds runs that fit.',
    inputSchema: z.object({
      from: name.optional().describe(`Start: ${spot}. If the person names no start, get their current location with your location tool and pass it as GPS. Leave out only if you cannot.`), to: name.describe('End, same forms. May equal from. For a round trip back to the current location, "here".'),
      stops: z.array(z.object({ at: name.describe('Place, lift, run or GPS point'), action: z.enum(['pass', 'ski', 'ride']).optional().describe('ski: do the whole run; ride: take the lift from the bottom; pass (default): just get there'), stay_minutes: int(1, 480).optional().describe('Pause here, for example for lunch or a lesson'), not_before: time.optional().describe('Wait here until this time'), arrive_by: time.optional() })).max(15).optional().describe('Fixed stops, in order'),
      min_runs: z.object({ green: int(0, 20), blue: int(0, 20), red: int(0, 20), black: int(0, 20), total: int(0, 40) }).partial().optional().describe('At least this many different runs, per colour or in total, that match run_filter'),
      min_ski_km: num(0, 100).optional().describe('At least this much skiing on matching runs'), min_descent_m: num(0, 20000).optional().describe('At least this much descent on matching runs'), target_ski_km: num(1, 100).optional().describe('About this much skiing, not much more'),
      maximise: z.enum(['distance', 'vertical', 'variety', 'steepness']).optional().describe('Fill the available time with matching runs. Use with a time or lift limit. "Many blue runs" is variety or distance with run_filter colours ["blue"].'),
      run_filter: z.object(filter).optional().describe('Which runs count for the goals. Does not limit connecting runs.'), allow_repeats: z.boolean().optional().describe('Default false: no run counts twice, and lifts or connecting runs are repeated only where a tour needs them (the notes name them). true: laps are welcome.'), include_off_piste: z.boolean().optional().describe('Also count ungroomed off-piste itineraries. Only if the person asks for them.'),
      ...limits, ...planning, max_lifts: int(0, 60).optional(), leave_at: time.optional().describe('Local start time, default 09:30. A start that misses the last lift is refused, with the latest possible departure.'), arrive_by: time.optional().describe('Latest arrival at the end'), time_limit_minutes: int(5, 720).optional().describe('Longest total time, pauses included'),
      buffer_minutes: int(0, 120).optional().describe('Time to keep spare before the limit when maximise or target_ski_km fills the time. Default: 8% of the limit, at most 15 minutes. Fixed stops and min_ goals may use it.'),
      alternatives: int(1, 3).optional().describe('Number of clearly different routes to return, default 1. Use 2 or 3 when the person wants options.'), detail: z.enum(['summary', 'full']).optional().describe('summary leaves out the steps. Default: full for one route, summary for several.')
    }),
    outputSchema: z.object({
      status: answer, message: z.string().optional(), date: z.string().optional(), closed_policy: z.string().optional(), status_read_at: z.string().optional().describe('When the resort status was read, UTC'),
      routes: z.array(z.object({
        from: z.string(), to: z.string(), leave_at: z.string(), arrive_at: z.string(), minutes: z.number(), lifts: z.number(), ski_km: z.number(), descent_m: z.number(), hardest: z.string().nullable(), runs_by_colour: z.record(z.string(), z.array(z.string())), closed_items: z.array(z.string()),
        latest_departure: z.string().optional().describe('Latest start that still catches every lift, with 10 minutes in hand'), latest_departure_set_by: z.string().optional(), app_link: z.string(), notes: z.array(z.string()),
        steps: z.array(z.object({ kind: z.enum(['lift', 'run', 'walk', 'stop']), id: z.string().optional(), name: z.string(), towards: z.string().optional(), type: z.string().optional(), colour: z.string().optional(), resort: z.string().optional(), start: z.string(), minutes: z.number(), length_m: z.number().optional(), height_change_m: z.number().optional(), status: status.optional(), opens: z.string().optional(), closes: z.string().optional() })).optional()
      })).optional()
    })
  }, a => run(() => tools.tools.plan_route(a)));
  s.registerTool('search', {
    title: 'Find runs, lifts and places', annotations: readOnly,
    description: 'Find and rank runs, lifts, villages and summits by name or by filter: colour, resort, length, steepness, altitude, direction, grooming, nearness. For questions about the area, for what is open, and for picking runs. Each run and lift has a status from the resort: open ("Opened" now), forecast ("Forecast": planned to open, normal in the evening and early morning), closed ("Closed" or "Closed (off season)": not planned to open as far as the resort shows) or unknown (the resort lists none).',
    inputSchema: z.object({ query: name.optional().describe('Name to look for. Leave out to list everything that matches the filters.'), kind: z.enum(['place', 'lift', 'run']).optional(), ...filter, near: name.optional().describe(`Sort by distance from ${spot}`), sort: z.enum(['length', 'steepness', 'altitude', 'drop']).optional(), ascending: z.boolean().optional(), limit: int(1, 60).optional() }),
    outputSchema: z.object({ status: answer, message: z.string().optional(), found: z.number().optional(), status_read_at: z.string().optional(), items: z.array(z.object({ kind: z.string(), id: z.string().optional(), name: z.string(), resort: z.string().optional(), length_m: z.number().optional(), drop_m: z.number().optional(), top_m: z.number(), status: status.optional(), colour: z.string().optional(), steepness: z.number().optional(), opens: z.string().optional(), closes: z.string().optional() })).optional() })
  }, a => run(() => tools.tools.search(a)));
  s.registerTool('travel_times', {
    title: 'Compare travel times', annotations: readOnly,
    description: 'Time on skis and lifts from one or more starts to many destinations. For "what can I reach in an hour", "which is closest" and "where should we meet".',
    inputSchema: z.object({ from: z.array(name).min(1).max(6).optional().describe('One start for each person or option. If no start is named, pass the current location from your location tool as GPS.'), to: z.array(name).max(40).optional().describe('Destinations. Leave out for all villages and summits.'), kind: z.enum(['village', 'summit', 'place']).optional(), within_minutes: int(1, 720).optional(), leave_at: time.optional().describe('Local start time, default 09:30. Places that need a lift after it closes are not reachable.'), ...planning, ...limits, limit: int(1, 60).optional() }),
    outputSchema: z.object({ status: answer, message: z.string().optional(), date: z.string().optional(), leave_at: z.string().optional(), closed_policy: z.string().optional(), status_read_at: z.string().optional(), from: z.array(z.string()).optional(), places: z.array(z.object({ name: z.string(), minutes: z.array(z.number().nullable()) })).optional() })
  }, a => run(() => tools.tools.travel_times(a)));
  return s;
}
const handler = createMcpHandler(server);
const okOrigin = o => !o || /^https:\/\/([a-z0-9-]+\.)*claude\.(ai|com)$/.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
const serve = req => okOrigin(req.headers.get('origin')) ? handler.fetch(req) : new Response('Origin not allowed', { status: 403 });
export { serve as POST, serve as GET, serve as DELETE };
