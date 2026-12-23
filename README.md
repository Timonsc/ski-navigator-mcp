# 3 Vallées ski navigator

Route planner for Les 3 Vallées. Type or say where you are and where you want to go, and get lifts and runs step by step on a terrain map. GPS works on phones, and the app keeps working offline after the first visit (except the street map).

Command line: `node route.js "from Val Thorens to Courchevel 1850, no black runs"`

## Claude connector (MCP)

`api/mcp.mjs` gives Claude three building blocks to combine for any request: `plan_route` (ordered and timed stops, goals, limits), `search` (filter runs and lifts) and `travel_times` (what is in reach, where to meet). It reads opening status and hours from the public pages of les3vallees.com when a request comes in (at most every five minutes) and falls back to the stored copy, always saying when the status was read. Closed runs and lifts are avoided unless `closed_policy` says otherwise. If no start is named, Claude is told to use its own location tool, because a server cannot see where a phone is. It is read-only and needs no sign-in, so anyone with the address can use it.

1. In [Vercel](https://vercel.com/new), import this repository and deploy it with the default settings.
2. In Claude, open [Customize > Connectors](https://claude.ai/customize/connectors), add a custom connector with the address `https://YOUR-PROJECT.vercel.app/mcp`, and choose no sign-in.

The same planner works from the command line: `node tools.js plan_route '{"from":"Les Menuires","to":"Méribel Village","min_runs":{"black":3}}'`. Run the tests with `npm install` and `npm test`.

## Changing the app

After changing any file, raise the version `V` in `sw.js`, or phones keep the old copy.

## Data

- Slopes and lifts © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [ODbL](https://opendatacommons.org/licenses/odbl/), through [OpenSkiMap](https://openskimap.org), export of 22 December 2026.
- Opening hours and status: les3vallees.com, 22 December 2026.
- Names of peaks, passes, districts and mountain restaurants, and lift numbers: the official piste maps on les3vallees.com, winter 2026-27. Mountain restaurants also from OpenStreetMap, 23 December 2026.
- Terrain: Mapzen terrain tiles.

Times are estimates. The app shows the stored status only; the connector reads the live one. Always follow the signs on the mountain. This is an unofficial app.
