# Programme Planner

A monday board view on Holden project boards. Project managers use it to see the project programme as a grid
and Gantt, import or update the programme from an MS Project XML export, compare planned against actual
(Marked-up Programme), save named snapshots and push programme dates to Packages and Material Orders
("Sync packages").

| | |
|---|---|
| App ID | 11792918 |
| Hosted on | Project boards (Programme Planner view) |
| Used by | Project managers |

## Files

| File | What it holds |
|---|---|
| `index.html` | Page layout; loads the scripts below in order |
| `css/styles.css` | All styles |
| `js/monitoring.js` | Error monitoring: sends errors to the central Error Ingest workflow (loaded first) |
| `js/monday-integration.js` | monday SDK set-up and API version, API client, rate limiting, column mapping, modals, MS Project XML parsing, working calendars |
| `js/import-engine.js` | MS Project import: Projects-board stamp, batched writes, verification, reconciliation, import reports |
| `js/boot.js` | PDF library loader, app boot, board initialisation, secondary column loading |
| `js/programme-view.js` | Programme model, scheduling, grid table, pickers, date sync, Gantt rendering |
| `js/markup-view.js` | Marked-up programme: baseline/actual comparison, comments, chart, PDF export |
| `js/navigation.js` | Search, task panel, view switching, filters, sorting, pane sizing, zoom, Gantt drag; calls `boot()` |
| `js/ui-enhancements.js` | Toolbar layout and monday.com theme following (UI only) |

The load order in `index.html` matters. All files share one scope, so a new top-level name must not reuse one
from another file.

Project board columns are found by title and type, and the mapping is remembered per board in app storage.

## monday.com API version

All monday.com calls use API version **2026-07**, the same as the n8n workflows (handover document, Section 9.1).
It is set once with `monday.setApiVersion("2026-07")` straight after the SDK is created in
`js/monday-integration.js`. The monday SDK is loaded from jsDelivr, pinned to `monday-sdk-js@0.5.9`.

To move to a newer API version, change that line, test on a test board, and release.

## Deploying

Pushing to `main` deploys through `.github/workflows/deploy.yml`, which calls Holden's shared monday deploy
workflow (`Holden-Installations/shared-workflows`, `monday-deploy.yml`). Pull requests to `main` run it too, and
it can be started by hand from the Actions tab. It needs the `MONDAY_API_TOKEN` repository secret.

Release steps (handover document, Section 8.7.5):
1. Make the change on a branch and open a pull request.
2. Test it against a test project board.
3. Merge; the pipeline deploys it to monday code as a new app version.
4. Tag the release and record it in the app version register (handover document, Section 9.3).
