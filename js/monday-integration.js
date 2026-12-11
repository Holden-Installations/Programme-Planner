/* Programme Planner — monday-integration.js
 * monday SDK setup, API client, rate limiting, column mapping, modals,
 * MS Project XML parsing and working calendars.
 */
const APP_VERSION =
    "v125.10 — 2026-11-29, stamps Projects board Last Import column after each import",
  STATUS_BOARD_KEY = "importStatusBoardId";
let statusBoardIdCache;
async function getStatusBoardId(e) {
  if (void 0 !== statusBoardIdCache && !e) return statusBoardIdCache;
  let t = null;
  try {
    if (monday.storage && monday.storage.getItem) {
      const e = await monday.storage.getItem(STATUS_BOARD_KEY),
        a = e && e.data && e.data.value;
      a &&
        (t = String("string" == typeof a ? a.replace(/^"|"$/g, "") : a));
    }
  } catch (e) {
    console.warn("[Import settings] couldn't read account setting:", e);
  }
  return ((statusBoardIdCache = t || null), statusBoardIdCache);
}
async function setStatusBoardId(e) {
  (await monday.storage.setItem(STATUS_BOARD_KEY, e ? String(e) : ""),
    (statusBoardIdCache = e ? String(e) : null));
}
const monday = window.mondaySdk ? mondaySdk() : null;
// Pin the monday.com API version so it matches the n8n workflows (handover doc Section 9.1).
if (monday) monday.setApiVersion("2026-07");
// Error monitoring lives in js/monitoring.js (loaded first in the page head).
// If that file ever fails to load, these do-nothing stand-ins keep the app working.
const AM = window.AppMonitoring || {
  attach() {},
  reportLoadFailure() {},
  report() {},
};
AM.attach(monday);
// The app stops an import by itself when monday keeps refusing requests: that is an
// API limit problem worth knowing about. (A user pressing Stop is not.)
function reportApiHardStop() {
  if (apiHardStop && apiHardStop !== "Stopped by you")
    AM.report("API limit", "critical", String(apiHardStop));
}
let DAY_PX = 22;
const ZOOM_LEVELS = { day: 22, week: 8, month: 2.2, quarter: 0.75 },
  GROUP_COLORS = [
    "#fdf6d8",
    "#dbe9f7",
    "#deedd3",
    "#f6dfe8",
    "#e9e0f7",
    "#fde3d0",
  ],
  REQUIRED_FIELDS = ["start", "finish", "duration", "msProjectId"],
  DESIGN_PACKAGES_PLANNED_START_COL = "date_mm5ae2rc",
  DESIGN_PACKAGES_PLANNED_FINISH_COL = "date_mm5a1vpz",
  DESIGN_PACKAGES_SITE_INSTALL_COL = "date_mm5af4y1",
  PROCUREMENT_SITE_INSTALL_COL = "date_mm5bnvxb";
let state = {
  boardId: null,
  boardName: null,
  columns: [],
  columnMap: null,
  byId: {},
  tasks: [],
  rows: [],
  minDate: null,
  maxDate: null,
  collapsed: new Set(),
  selected: null,
  users: [],
  statusColumns: [],
  dependencyMeta: {},
  columnWidths: {},
  columnOrder: [],
  allGroupTitles: [],
  selectedGroups: new Set(),
  groupPref: null,
  hiddenColumns: new Set(),
  pendingWrites: {},
  pendingNameWrites: {},
  revisions: [],
  viewingRevision: null,
  liveSnapshot: null,
  zoomLevel: "day",
  taskFilter: {
    showCompleted: !0,
    showIncomplete: !0,
    dateFrom: null,
    dateTo: null,
    scopeRoots: null, // null = all scopes
    departments: null, // null = all departments
  },

  activeView: "markup",

  sortMode: "area",
  markupCols: null,
  markupMeasure: "latest",
  markupSource: "live",
  mkHistory: null,
  mkCommentHistory: {},
  mkCommentTaskId: null,
  mkCalendar: null,
};
function isReadOnly() {
  return null != state.viewingRevision;
}
function isColVisible(e) {
  return !state.hiddenColumns.has(e);
}
const BASE_TOGGLEABLE_COLUMNS = [
  { key: "duration", label: "Duration" },
  { key: "start", label: "Start" },
  { key: "finish", label: "Finish" },
  { key: "predecessors", label: "Predecessors" },
  { key: "successors", label: "Successors" },
  { key: "resource", label: "Resource" },
  { key: "percent", label: "% Complete" },
  { key: "msid", label: "MS Project ID" },
  { key: "updates", label: "Updates" },
];
function toggleableColumnList() {
  return BASE_TOGGLEABLE_COLUMNS.concat(
    state.statusColumns.map((e) => ({ key: e.id, label: e.title })),
  );
}
const apiStats = {
  reimportDiffs: {},
  calls: 0,
  apiMs: 0,
  slowestMs: 0,
  slowestWhat: "",
  retries: 0,
  waitMs: 0,
  inFlight: 0,
  maxInFlight: 0,
  errorSamples: [],
  pacedMs: 0,
  pauses: 0,
  minBudget: null,
  costs: {},
  readback: {},
};
function apiWhat(e) {
  const t = /\b(\w+)\s*\(/.exec(
    String(e).replace(/^\s*(query|mutation)[^{]*\{\s*(a\d+:\s*)?/, ""),
  );
  return t ? t[1] : "request";
}
function sdkErrorToResponse(e) {
  const t = e && e.data;
  if (
    t &&
    "object" == typeof t &&
    (t.errors || t.data || t.error_message)
  ) {
    const a =
      Array.isArray(t.errors) && t.errors.length
        ? t.errors
        : [
            {
              message:
                t.error_message || (e && e.message) || "unknown error",
              extensions: t.error_code ? { code: t.error_code } : void 0,
            },
          ];
    return { data: t.data || null, errors: a };
  }
  return {
    data: null,
    errors: [{ message: (e && e.message) || String(e) }],
  };
}
function describeApiError(e) {
  if (!e) return "unknown error";
  const t = e.extensions || {},
    a = [e.message || "unknown error"];
  return (
    t.code && a.push(`code ${t.code}`),
    t.error_data &&
      Object.keys(t.error_data).length &&
      a.push(JSON.stringify(t.error_data).slice(0, 200)),
    t.column_type && a.push(`column type ${t.column_type}`),
    a.join(" — ")
  );
}
async function timedMondayApi(e, t) {
  const a = performance.now();
  (apiStats.calls++,
    apiStats.inFlight++,
    (apiStats.maxInFlight = Math.max(
      apiStats.maxInFlight,
      apiStats.inFlight,
    )));
  try {
    return await monday.api(e, t);
  } finally {
    const t = performance.now() - a;
    (apiStats.inFlight--,
      (apiStats.apiMs += t),
      t > apiStats.slowestMs &&
        ((apiStats.slowestMs = t),
        (apiStats.slowestWhat =
          apiWhat(e) +
          ((String(e).match(/\ba\d+:/g) || []).length > 1
            ? ` ×${String(e).match(/\ba\d+:/g).length}`
            : ""))));
  }
}
function startImportTiming() {
  const e = {
    started: performance.now(),
    phases: [],
    cur: null,
    phase: (t) => {
      const a = {
        at: performance.now(),
        calls: apiStats.calls,
        apiMs: apiStats.apiMs,
        retries: apiStats.retries,
        waitMs: apiStats.waitMs,
      };
      (e.cur &&
        e.phases.push({
          name: e.cur.name,
          ms: a.at - e.cur.s.at,
          calls: a.calls - e.cur.s.calls,
          apiMs: a.apiMs - e.cur.s.apiMs,
          retries: a.retries - e.cur.s.retries,
          waitMs: a.waitMs - e.cur.s.waitMs,
        }),
        (e.cur = t ? { name: t, s: a } : null));
    },
  };
  return (
    Object.assign(apiStats, {
      calls: 0,
      apiMs: 0,
      slowestMs: 0,
      slowestWhat: "",
      retries: 0,
      waitMs: 0,
      maxInFlight: 0,
      errorSamples: [],
      pacedMs: 0,
      pauses: 0,
      minBudget: null,
      costs: {},
      readback: {},
      recoveredCreates: 0,
      retriedCreates: 0,
      reimportDiffs: {},
    }),
    (e.report = (t, a) => {
      e.phase(null);
      const n = (e) => (e / 1e3).toFixed(1) + "s",
        s = performance.now() - e.started,
        o = [
          `Import timing report — ${new Date().toLocaleString()}  (${APP_VERSION.split(" — ")[0]})`,
          `Board ${state.boardId} | ${t} tasks | ${a} error(s)`,
          `TOTAL ${n(s)} | ${apiStats.calls} requests | avg monday response ${apiStats.calls ? n(apiStats.apiMs / apiStats.calls) : "-"} | slowest ${n(apiStats.slowestMs)} (${apiStats.slowestWhat})`,
          `Waited for monday / other users: ${apiStats.retries} time(s), ${n(apiStats.waitMs)} in total | max requests in flight: ${apiStats.maxInFlight}`,
          `Unconfirmed creates: ${apiStats.recoveredCreates || 0} found already on the board, ${apiStats.retriedCreates || 0} created again after checking | Pacing pauses: ${apiStats.pauses} (${n(apiStats.pacedMs)}) | lowest budget left: ${null == apiStats.minBudget ? "n/a" : apiStats.minBudget.toLocaleString()} | cost per operation: ${
                  Object.entries(apiStats.costs)
                    .map(([e, t]) => e + " " + t.toLocaleString())
                    .join(", ") || "n/a"
                }`,
          "",
          "STEP                                  TIME     REQUESTS  AVG RESPONSE  RETRIES  WAITING",
          ...e.phases.map(
            (e) =>
              e.name.padEnd(36).slice(0, 36) +
              "  " +
              n(e.ms).padStart(7) +
              "  " +
              String(e.calls).padStart(8) +
              "  " +
              (e.calls ? n(e.apiMs / e.calls) : "-").padStart(12) +
              "  " +
              String(e.retries).padStart(7) +
              "  " +
              n(e.waitMs).padStart(7),
          ),
        ],
        r = Object.entries(apiStats.readback);
      if (r.length) {
        const e = (e) =>
          ((state.columns || []).find((t) => t.id === e) || {}).title ||
          e;
        o.push(
          "",
          "Read-back check (values sent with the create — did monday keep them?):",
          ...r.map(
            ([t, a]) =>
              `- ${e(t)} [${t}]: ${a.missing ? `MISSING on ${a.missing} of ${a.checked}` : `kept on all ${a.checked}`} (lowest-level tasks: ${a.leafMissing} of ${a.leafChecked} missing; parent rows: ${a.missing - a.leafMissing} of ${a.checked - a.leafChecked} missing)` +
              (a.missing
                ? `\n    sent ${a.sent}\n    monday returned ${a.got}`
                : ""),
          ),
        );
      }
      const i = Object.entries(apiStats.reimportDiffs);
      if (i.length) {
        const e = (e) =>
          "name" === e
            ? "Name"
            : ((state.columns || []).find((t) => t.id === e) || {})
                .title || e;
        o.push(
          "",
          "Existing tasks that differed from the file (board value vs file value — these were written):",
          ...i.map(
            ([t, a]) =>
              `- ${e(t)}: ${a.count} task(s) (${a.parents} parent rows, ${a.count - a.parents} lowest-level)\n    e.g. ${a.examples.join("\n         ")}`,
          ),
        );
      }
      return (
        apiStats.errorSamples.length &&
          o.push(
            "",
            "Rate-limit / error messages seen (first few):",
            ...apiStats.errorSamples.map((e) => "- " + e),
          ),
        o.join("\n")
      );
    }),
    e
  );
}
async function mAPI(e, t) {
  if (
    (/^\s*query\b/.test(e) ||
      (apiStats.importWrites = (apiStats.importWrites || 0) + 1),
    /^\s*query\b/.test(e))
  ) {
    if (apiHardStop)
      throw new Error("Not sent — import stopped: " + apiHardStop);
    const a = t ? { variables: t } : void 0;
    for (let t = 0; ; t++) {
      let n;
      const s = readPauseUntil - Date.now();
      s > 0 && (await sleep(s));
      try {
        n = await timedMondayApi(e, a);
      } catch (e) {
        n = sdkErrorToResponse(e);
      }
      const o = isRateLimitError(n) || isOverloadError(n);
      if (
        (o || (n.errors && n.errors.length) || noteApiSuccess(),
        o && noteApiRejection())
      )
        { reportApiHardStop(); throw new Error("Not sent — " + apiHardStop); }
      if (t < MAX_API_RETRIES && o) {
        const e = retryWaitMs(n, t, !isRateLimitError(n));
        ((readPauseUntil = Math.max(readPauseUntil, Date.now() + e)),
          apiStats.retries++,
          (apiStats.waitMs += e),
          apiBusyNotice
            ? apiBusyNotice(
                `monday.com is busy — waiting ${Math.round(e / 1e3)}s, then retrying…`,
              )
            : setStatus(
                "pending",
                `monday.com is busy — retrying in ${Math.round(e / 1e3)}s…`,
              ),
          await sleep(e));
        continue;
      }
      if (n.errors && n.errors.length)
        throw new Error(n.errors.map(describeApiError).join("; "));
      return n.data;
    }
  }
  let a;
  try {
    a = await timedMondayApi(e, t ? { variables: t } : void 0);
  } catch (e) {
    a = sdkErrorToResponse(e);
  }
  if (a.errors && a.errors.length)
    throw new Error(a.errors.map(describeApiError).join("; "));
  return a.data;
}
async function fetchBoardMeta(e) {
  return (
    await mAPI(
      "query ($ids: [ID!]) { boards(ids: $ids, hierarchy_types: [classic, multi_level]) { id name description columns { id title type settings capabilities { calculated { function } } } } }",
      { ids: [e] },
    )
  ).boards[0];
}
const ITEM_FIELDS =
  "\n  id name updated_at\n  group { title }\n  parent_item { id }\n  subitems { id subitems { id } }\n  column_values(ids: $cols, capabilities: [CALCULATED]) {\n    id text value type is_leaf\n    ... on TimelineValue { from to visualization_type }\n    ... on DependencyValue { linked_item_ids }\n    ... on TextValue { text value }\n  }";
function boardReadColumnIds() {
  const e = state.columnMap || {},
    t = [
      e.start,
      e.finish,
      e.duration,
      e.indexCol,
      e.predecessors,
      e.resource,
      e.percent,
      e.msProjectId,
      e.groupDropdown,
      e.baselineOrig,
      e.baselineLatest,
    ]
      .concat(
        (state.statusColumns || [])
          .filter((e) => isColVisible(e.id))
          .map((e) => e.id),
      )
      .concat(
        state.markupCols
          ? [
              state.markupCols.actual,
              state.markupCols.snapshot,
              state.markupCols.baseline,
              state.markupCols.baselineOrig,
              state.markupCols.comments,
            ]
          : [],
      )
      .filter(Boolean);
  return [...new Set(t)];
}
async function fetchAllItemsFlat(e) {
  try {
    return await fetchAllItemsFlatWith(e, ITEM_FIELDS);
  } catch (t) {
    if (!/subitems/i.test(t.message || "")) throw t;
    console.warn(
      "[Board read] monday rejected nested subitems — retrying with one level.",
      t,
    );
    try {
      return await fetchAllItemsFlatWith(
        e,
        ITEM_FIELDS.replace(
          "subitems { id subitems { id } }",
          "subitems { id }",
        ),
      );
    } catch (t) {
      if (!/subitems/i.test(t.message || "")) throw t;
      return (
        console.warn(
          "[Board read] monday rejected the subitems field — reading without it (completeness check uses parents only).",
          t,
        ),
        await fetchAllItemsFlatWith(
          e,
          ITEM_FIELDS.replace("subitems { id subitems { id } }", ""),
        )
      );
    }
  }
}
const READ_WORKERS = 16,
  // Controlled comparison: default 50, override in Console with
  // sessionStorage.setItem('planner_detail_batch', '100'); location.reload();
  DETAIL_BATCH_SIZE = (() => {
    try {
      const requested = Number(
        sessionStorage.getItem("planner_detail_batch"),
      );
      return [50, 75, 100].includes(requested) ? requested : 50;
    } catch (_) {
      return 50;
    }
  })();
let readPauseUntil = 0;
// IDs only (never task values). Validate against live board item count
// every time; retry with a fresh ID enumeration on a stale ID mismatch.
const ID_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
function invalidateProgrammeIdCache(boardId) {
  const key = `planner_ids_${boardId}`;
  for (const storage of ["sessionStorage", "localStorage"]) {
    try {
      window[storage].removeItem(key);
    } catch (_) {}
  }
}
async function readProgrammeIdCache(boardId) {
  const key = `planner_ids_${boardId}`;
  let cached = null,
    source = null;
  for (const storage of ["sessionStorage", "localStorage"]) {
    try {
      const raw = window[storage].getItem(key);
      if (!raw) continue;
      const value = JSON.parse(raw);
      if (
        !Array.isArray(value.ids) ||
        !value.ids.length ||
        Date.now() - value.savedAt > ID_CACHE_TTL_MS ||
        Date.now() < value.savedAt ||
        new Set(value.ids.map(String)).size !== value.ids.length
      )
        continue;
      cached = value.ids.map(String);
      source = storage === "sessionStorage" ? "session" : "persistent";
      break;
    } catch (err) {
      console.warn("[ID cache] read:", err);
    }
  }
  if (!cached) return null;
  const count = await getLiveItemCount();
  if (count == null || count !== cached.length) {
    invalidateProgrammeIdCache(boardId);
    return null;
  }
  if (source === "persistent") {
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({ ids: cached, savedAt: Date.now() }),
      );
    } catch (_) {}
  }
  console.info("[ID cache] validated", { source, count });
  return cached;
}
function writeProgrammeIdCache(boardId, ids) {
  const key = `planner_ids_${boardId}`;
  const value = JSON.stringify({
    ids: ids.map(String),
    savedAt: Date.now(),
  });
  for (const storage of ["sessionStorage", "localStorage"]) {
    try {
      window[storage].setItem(key, value);
    } catch (err) {
      console.warn(`[ID cache] ${storage} unavailable:`, err);
    }
  }
}
async function fetchAllItemsFlatWith(e, t, a = !1) {
  const n = performance.now(),
    loadEpoch = quickLoad.epoch,
    s = boardReadColumnIds().filter(
      (e) =>
        !(state.statusColumns || []).some((t) => t.id === e) &&
        e !== state.markupCols?.comments,
    );
  s.length ||
    (t = t.replace("column_values(ids: $cols, ", "column_values("));
  const o = t
      .replace("subitems { id subitems { id } }", "")
      .replace("subitems { id }", ""),
    r = new Map(),
    i = new Map(),
    l = [],
    d = [];
  let c = 0,
    u = null,
    m = !1,
    p = 0,
    h = 0,
    g = 0,
    f = [],
    y = !1,
    k = null,
    cachedIdsUsed = false,
    detailTimings = [];
  const b = (e) => {
      let t = 0;
      for (
        (e || []).forEach((e) => {
          const a = String(e.id);
          r.has(a) || (r.set(a, e), d.push(a), t++);
        });
        d.length >= DETAIL_BATCH_SIZE;
      )
        l.push(d.splice(0, DETAIL_BATCH_SIZE));
      return t;
    },
    v = Array.from({ length: READ_WORKERS }, async () => {
      for (; !k; ) {
        if (l.length) {
          const e = l.shift();
          const detailStarted = performance.now();
          try {
            (
              (
                await mAPI(
                  `query ($ids: [ID!]${s.length ? ", $cols: [String!]" : ""}) { items(ids: $ids, limit: 100) { ${o} } }`,
                  { ids: e, ...(s.length ? { cols: s } : {}) },
                )
              ).items || []
            ).forEach((e) => {
              i.has(String(e.id)) || i.set(String(e.id), e);
            });
            detailTimings.push(performance.now() - detailStarted);
            quickLoadProgress(
              i.size,
              r.size,
              "Reading task dates and progress…",
              loadEpoch,
            );
          } catch (e) {
            k = e;
          }
          continue;
        }
        if (y) return;
        await sleep(50);
      }
    }),
    w = async (e) => {
      const t = [];
      for (let a = 0; a < e.length; a += 100) {
        const n = await mAPI(
          "query ($ids: [ID!]) { items(ids: $ids, limit: 100) { id } }",
          { ids: e.slice(a, a + 100) },
        );
        ((n.items || []).forEach((e) => {
          r.has(String(e.id)) || t.push(String(e.id));
        }),
          (h += b(n.items)));
      }
      return t;
    },
    S = () => {
      const e = new Set();
      return (
        r.forEach((t) => {
          const a = t.parent_item && t.parent_item.id;
          a && !r.has(String(a)) && e.add(String(a));
        }),
        [...e]
      );
    };
  try {
    const t = a ? null : await readProgrammeIdCache(e);
    if (t) {
      cachedIdsUsed = true;
      b(t.map((e) => ({ id: e })));
      console.info("[ID cache] HIT", { records: t.length });
    } else {
      console.info("[ID cache] MISS — reading hierarchy");
      let t = (
        await mAPI(
          'query ($ids: [ID!]) {\n                  boards(ids: $ids, hierarchy_types: [classic, multi_level]) {\n                    items_page(limit: 500, hierarchy_scope_config: "allItems") {\n                      cursor\n                      items { id parent_item { id } }\n                    }\n                  }\n                }',
          { ids: [e] },
        )
      ).boards[0].items_page;
      for (c++, b(t.items), u = t.cursor; u && c < 200 && !k; ) {
        ((t = (
          await mAPI(
            "query ($cursor: String!) {\n                    next_items_page(limit: 500, cursor: $cursor) {\n                      cursor\n                      items { id parent_item { id } }\n                    }\n                  }",
            { cursor: u },
          )
        ).next_items_page),
          c++);
        const e = b(t.items);
        if (((u = t.cursor), !e)) {
          m = !!u;
          break;
        }
      }
      u || m || k || writeProgrammeIdCache(e, [...r.keys()]);
    }
    for (
      p = r.size,
        quickLoadProgress(
          i.size,
          r.size,
          "Reading task dates and progress…",
          loadEpoch,
        ),
        console.info(
          "[Load timing] row ids listed:",
          Math.round(performance.now()),
          "ms —",
          r.size,
          "rows in",
          c,
          "page(s)",
        );
      (f = S()).length && g < 10;
    )
      (g++, await w(f));
    if (m) {
      let e = [...r.keys()];
      for (; e.length && g < 20; ) {
        g++;
        const t = new Set();
        for (let a = 0; a < e.length; a += 100)
          (
            (
              await mAPI(
                "query ($ids: [ID!]) { items(ids: $ids, limit: 100) { id subitems { id } } }",
                { ids: e.slice(a, a + 100) },
              )
            ).items || []
          ).forEach((e) =>
            (e.subitems || []).forEach((e) => {
              e && e.id && !r.has(String(e.id)) && t.add(String(e.id));
            }),
          );
        e = t.size ? await w([...t]) : [];
      }
    }
    f = S();
  } finally {
    (d.length && l.push(d.splice(0)), (y = !0));
  }
  await Promise.all(v);
  quickLoadProgress(
    i.size,
    r.size,
    "Verifying complete programme…",
    loadEpoch,
  );
  if (k) throw k;
  // A successful GraphQL response can still omit an item. Retry those
  // IDs before allowing the viewer (or an import) to trust this board.
  let missingDetailIds = [...r.keys()].filter((id) => !i.has(id));
  for (
    let attempt = 0;
    attempt < 2 && missingDetailIds.length;
    attempt++
  ) {
    for (
      let start = 0;
      start < missingDetailIds.length;
      start += DETAIL_BATCH_SIZE
    ) {
      const ids = missingDetailIds.slice(
        start,
        start + DETAIL_BATCH_SIZE,
      );
      const response = await mAPI(
        `query ($ids: [ID!]${s.length ? ", $cols: [String!]" : ""}) { items(ids: $ids, limit: 100) { ${o} } }`,
        { ids, ...(s.length ? { cols: s } : {}) },
      );
      (response.items || []).forEach((item) =>
        i.set(String(item.id), item),
      );
    }
    missingDetailIds = [...r.keys()].filter((id) => !i.has(id));
  }
  if (missingDetailIds.length) {
    invalidateProgrammeIdCache(e);
    if (cachedIdsUsed && !a) {
      console.warn(
        "[ID cache] stale item IDs — enumerating board afresh",
      );
      return fetchAllItemsFlatWith(e, t, true);
    }
    throw new Error(
      `Incomplete programme read: ${missingDetailIds.length} item(s) not returned after retry. ` +
        `Examples: ${missingDetailIds.slice(0, 5).join(", ")}. Refresh to retry; no changes were made.`,
    );
  }
  quickLoadProgress(
    i.size,
    r.size,
    "Verifying board count and hierarchy…",
    loadEpoch,
  );
  const liveItemCount = await getLiveItemCount();
  if (liveItemCount != null && liveItemCount !== i.size) {
    invalidateProgrammeIdCache(e);
    if (cachedIdsUsed && !a) {
      console.warn("[ID cache] count changed — enumerating board afresh");
      return fetchAllItemsFlatWith(e, t, true);
    }
    throw new Error(
      `Incomplete programme read: board reports ${liveItemCount} items but ${i.size} were loaded. ` +
        "Refresh to read a fresh item list; no changes were made.",
    );
  }
  const $ = new Set();
  if (
    (i.forEach((e) => {
      const t = e.parent_item?.id;
      t && !i.has(String(t)) && $.add(String(t));
    }),
    $.size > 0)
  ) {
    invalidateProgrammeIdCache(e);
    if (cachedIdsUsed && !a) {
      console.warn(
        "[ID cache] incomplete hierarchy — enumerating board afresh",
      );
      return fetchAllItemsFlatWith(e, t, true);
    }
    throw new Error(
      "Incomplete programme hierarchy: " +
        $.size +
        " parent items missing. Examples: " +
        [...$].slice(0, 10).join(", "),
    );
  }
  console.info(
    "[Load timing] full rows read:",
    Math.round(performance.now()),
    "ms —",
    s.length,
    "columns per row",
  );
  const I = {};
  i.forEach((e) => {
    const t = ((e) => {
      let t = 1,
        a = e.parent_item && e.parent_item.id;
      const n = new Set();
      for (; a && i.has(String(a)) && !n.has(a); ) {
        (n.add(a), t++);
        const e = i.get(String(a));
        a = e.parent_item && e.parent_item.id;
      }
      return t;
    })(e);
    I[t] = (I[t] || 0) + 1;
  });
  const C = r.size - i.size;
  return (
    (state.lastBoardRead = {
      columnsRead: s.length || "all",
      stoppedEarly: m,
      rounds: g,
      items: i.size,
      pages: c,
      viaPaging: p,
      recovered: h,
      stillMissing: f.length,
      notReturned: Math.max(0, C),
      levels: I,
      seconds: (performance.now() - n) / 1e3,
      detailBatchSize: DETAIL_BATCH_SIZE,
      detailWorkers: READ_WORKERS,
      detailRequests: detailTimings.length,
      detailP50Ms: detailTimings.length
        ? Math.round(
            [...detailTimings].sort((a, b) => a - b)[
              Math.floor((detailTimings.length - 1) * 0.5)
            ],
          )
        : 0,
      detailP95Ms: detailTimings.length
        ? Math.round(
            [...detailTimings].sort((a, b) => a - b)[
              Math.floor((detailTimings.length - 1) * 0.95)
            ],
          )
        : 0,
      detailMaxMs: detailTimings.length
        ? Math.round(Math.max(...detailTimings))
        : 0,
    }),
    console.info("[Board read]", JSON.stringify(state.lastBoardRead)),
    [...i.values()]
  );
}
function boardReadSummary() {
  const e = state.lastBoardRead;
  if (!e) return "";
  const t = Object.keys(e.levels)
    .sort()
    .map((t) => `L${t}: ${e.levels[t]}`)
    .join(", ");
  return `${e.items} items read in ${e.pages} page(s)${e.stoppedEarly ? " (paging stopped: monday's pages stopped returning new items)" : ""}${e.recovered ? `, ${e.recovered} recovered by the completeness check` : ""}${e.stillMissing ? `, ${e.stillMissing} STILL MISSING` : ""} — ${t}`;
}
async function fetchItemsBySourceIds(e, t, a, n) {
  const s = {},
    o = [...new Set(a.map(String))];
  for (let a = 0; a < o.length; a += 100) {
    const r = o.slice(a, a + 100),
      i = [t].concat(n);
    let l = await mAPI(
        `query ($ids: [ID!], $val: CompareValue!, $cols: [String!]) { boards(ids: $ids) { items_page(limit: 500, query_params: { rules: [{ column_id: ${gql(t)}, compare_value: $val, operator: any_of }] }) { cursor items { id column_values(ids: $cols) { id text value } } } } }`,
        { ids: [String(e)], val: r, cols: i },
      ),
      d = l.boards[0] && l.boards[0].items_page;
    const c = (e) =>
      (e || []).forEach((e) => {
        const a = (t) => (e.column_values || []).find((e) => e.id === t),
          o = a(t),
          r = o && String(o.text || "").trim();
        if (!r || s[r]) return;
        const i = {};
        (n.forEach((e) => {
          const t = a(e);
          let n = "";
          try {
            n = (t && t.value && JSON.parse(t.value).date) || "";
          } catch (e) {}
          i[e] = n || ((t && t.text) || "").slice(0, 10);
        }),
          (s[r] = { id: String(e.id), values: i }));
      });
    for (c(d && d.items); d && d.cursor; )
      ((l = await mAPI(
        "query ($c: String!, $cols: [String!]) { next_items_page(limit: 500, cursor: $c) { cursor items { id column_values(ids: $cols) { id text value } } } }",
        { c: d.cursor, cols: i },
      )),
        (d = l.next_items_page),
        c(d && d.items));
  }
  return s;
}
function stageWrite(e, t, a) {
  ((state.pendingWrites[e] = state.pendingWrites[e] || {}),
    (state.pendingWrites[e][t] = a),
    updateSaveButtonState());
}
function pendingChangeCount() {
  return (
    Object.keys(state.pendingWrites).length +
    Object.keys(state.pendingNameWrites).length
  );
}
function updateSaveButtonState() {
  const e = document.getElementById("saveBtn"),
    t = document.getElementById("saveGroupLabel");
  if (!e) return;
  const a = pendingChangeCount();
  ((e.disabled = 0 === a),
    (e.querySelector(".lbl").textContent =
      a > 0 ? `Save (${a})` : "Save"),
    t && (t.textContent = a > 0 ? `${a} unsaved` : "Save"));
}
async function performSave() {
  const e = Object.keys(state.pendingWrites),
    t = Object.keys(state.pendingNameWrites),
    a = e.length + t.length;
  if (!a) return void toast("Nothing to save.");
  const n = progressModal(`Saving ${a} change(s) to monday.com`);
  let s = 0,
    o = null;
  const r = (e, t) => {
    if (t === "ok" && !state.pendingWrites[e] && !state.pendingNameWrites[e]) state.uxGanttCascadeIds?.delete(String(e));
    (state.byId[e] && (state.byId[e]._sync = t), markSyncDot(e, t));
  };
  try {
    for (const t of e)
      (n.update(`Saving… ${++s}/${a}`),
        markSyncDot(t, "pending"),
        (o = t),
        await setColumnValuesImmediate(t, state.pendingWrites[t]),
        delete state.pendingWrites[t],
        r(t, "ok"));
    for (const e of t)
      ((o = e),
        n.update(`Saving… ${++s}/${a}`),
        markSyncDot(e, "pending"),
        await mAPI(
          'mutation($boardId: ID!, $itemId: ID!, $val: String!){ change_simple_column_value(board_id:$boardId, item_id:$itemId, column_id:"name", value:$val){ id } }',
          {
            boardId: state.boardId,
            itemId: e,
            val: state.pendingNameWrites[e],
          },
        ),
        delete state.pendingNameWrites[e],
        r(e, "ok"));
    (updateSaveButtonState(),
      n.close(),
      invalidateTaskCache(),
      toast(`Saved ${a} change(s) to monday.com.`));
  } catch (e) {
    (o && r(o, "error"),
      updateSaveButtonState(),
      n.close(),
      toast(
        "Save failed partway through: " +
          e.message +
          " — anything not yet saved is still staged, ready to retry.",
        !0,
      ));
  }
}
async function updateColumnValue(e, t, a) {
  stageWrite(e, t, a);
}
async function setSimpleColumn(e, t, a) {
  if ("name" === t)
    return (
      (state.pendingNameWrites[e] = String(a)),
      void updateSaveButtonState()
    );
  stageWrite(e, t, a);
}
async function fetchGroups() {
  return (
    await mAPI(
      "query($ids:[ID!]){ boards(ids:$ids, hierarchy_types:[classic, multi_level]){ groups { id title } } }",
      { ids: [state.boardId] },
    )
  ).boards[0].groups;
}
async function fetchUsers() {
  try {
    const e = await mAPI("query { users(kind: non_guests) { id name } }");
    state.users = e.users || [];
  } catch (e) {
    (console.error("Couldn't fetch users for resource picker:", e),
      (state.users = []));
  }
}
async function fetchUpdates(e) {
  const t = await mAPI(
    "query($ids:[ID!]){ items(ids:$ids){ updates(limit:25){ id text_body created_at creator{ name }\n      assets { public_url name file_extension } } } }",
    { ids: [e] },
  );
  return (t.items[0] && t.items[0].updates) || [];
}
async function postUpdate(e, t) {
  return (
    await mAPI(
      "mutation($itemId: ID!, $body: String!){ create_update(item_id:$itemId, body:$body){ id } }",
      { itemId: e, body: t },
    )
  ).create_update;
}
async function attachFileToColumn(e, t) {
  if (!state.columnMap.filesColumn)
    throw new Error('No "Files" column mapped');
  const a = await monday.api(
    "mutation($itemId: ID!, $columnId: String!, $file: File!) { add_file_to_column(item_id:$itemId, column_id:$columnId, file:$file) { id } }",
    {
      variables: {
        itemId: e.id,
        columnId: state.columnMap.filesColumn,
        file: t,
      },
    },
  );
  if (a.errors && a.errors.length)
    throw new Error(a.errors.map((e) => e.message).join("; "));
  return a.data;
}
async function createGroup(e) {
  return (
    await mAPI(
      "mutation($boardId: ID!, $title: String!){ create_group(board_id:$boardId, group_name:$title){ id } }",
      { boardId: state.boardId, title: e },
    )
  ).create_group.id;
}
async function setColumnValues(e, t) {
  t &&
    0 !== Object.keys(t).length &&
    Object.entries(t).forEach(([t, a]) => stageWrite(e, t, a));
}
async function setColumnValuesImmediate(e, t) {
  if (t && 0 !== Object.keys(t).length)
    return mAPI(
      "mutation($boardId: ID!, $itemId: ID!, $vals: JSON!){\n      change_multiple_column_values(board_id:$boardId, item_id:$itemId, column_values:$vals){ id }\n    }",
      { boardId: state.boardId, itemId: e, vals: JSON.stringify(t) },
    );
}
function detectColumns(e) {
  const t = (e) => (e || "").toLowerCase(),
    a = new Set([
      "battery",
      "formula",
      "auto_number",
      "creation_log",
      "last_updated",
      "item_id",
      "button",
      "mirror",
      "board_relation",
      "subtasks",
      "doc",
    ]),
    n = e.filter((e) => !a.has(e.type)),
    s = (e) => (n.find(e) || {}).id || null,
    o = n.find(
      (e) => "timeline" === e.type && !/baseline/.test(t(e.title)),
    ),
    r = {
      duration: s((e) => /duration/.test(t(e.title))),
      indexCol: s(
        (e) =>
          "numbers" === e.type &&
          /^index$|sort.?order|display.?order/.test(t(e.title)),
      ),
      predecessors: s((e) => "dependency" === e.type),
      resource:
        s(
          (e) =>
            ("people" === e.type || "text" === e.type) &&
            /(resource|assignee|owner|crew)/.test(t(e.title)),
        ) || s((e) => "people" === e.type),
      percent: s(
        (e) =>
          "progress" === e.type ||
          /(%|percent|progress|complete)/.test(t(e.title)),
      ),
      filesColumn: s((e) => "file" === e.type),
      msProjectId: s(
        (e) => "text" === e.type && /ms.?project.?id/.test(t(e.title)),
      ),
      groupDropdown: s(
        (e) =>
          ("status" === e.type || "dropdown" === e.type) &&
          /^group$/.test(t(e.title)),
      ),
    },
    i = e.find((e) => e.id === r.resource);
  return (
    (r.resourceType = i ? i.type : null),
    o
      ? ((r.dateMode = "timeline"), (r.start = o.id), (r.finish = o.id))
      : ((r.dateMode = "separate"),
        (r.start = s(
          (e) =>
            "date" === e.type &&
            /start/.test(t(e.title)) &&
            !/baseline/.test(t(e.title)),
        )),
        (r.finish = s(
          (e) =>
            "date" === e.type &&
            /(finish|end|due)/.test(t(e.title)) &&
            !/baseline/.test(t(e.title)),
        ))),
    Object.assign(r, detectBaselineColumns(e)),
    r
  );
}
function detectBaselineColumns(e) {
  const t = (t) =>
    (
      e.find((e) => {
        return (
          "timeline" === e.type &&
          ((a = e.title),
          String(a || "")
            .toLowerCase()
            .replace(/\s+/g, " ")
            .trim() === t)
        );
        var a;
      }) || {}
    ).id || null;
  return {
    baselineOrig: t("original baseline"),
    baselineLatest: t("latest baseline"),
  };
}
function upgradeBaselineMapping(e, t) {
  (delete e.baselineStart,
    delete e.baselineFinish,
    delete e.baselineDateMode);
  const a = detectBaselineColumns(t);
  return (
    ["baselineOrig", "baselineLatest"].forEach((n) => {
      (e[n] && t.some((t) => t.id === e[n] && "timeline" === t.type)) ||
        (e[n] = a[n]);
    }),
    e
  );
}
function applyBaselineColsToMarkup() {
  state.markupCols &&
    ((state.markupCols.baseline =
      (state.columnMap && state.columnMap.baselineLatest) || null),
    (state.markupCols.baselineOrig =
      (state.columnMap && state.columnMap.baselineOrig) || null));
}
function finalizeColumnMap(e) {
  const t = (e) => {
    const t = state.columns.find((t) => t.id === e);
    return t ? t.type : null;
  };
  return (
    e.start && "timeline" === t(e.start)
      ? ((e.dateMode = "timeline"), (e.finish = e.start))
      : e.start && (e.dateMode = "separate"),
    ["baselineOrig", "baselineLatest"].forEach((a) => {
      e[a] && "timeline" !== t(e[a]) && (e[a] = null);
    }),
    (e.resourceType = e.resource ? t(e.resource) : null),
    e
  );
}
function mappingIsUsable(e) {
  return REQUIRED_FIELDS.every((t) => e[t]);
}
function parseStatusOptions(e) {
  let t = {};
  try {
    t =
      "string" == typeof e.settings
        ? JSON.parse(e.settings)
        : e.settings || {};
  } catch (e) {
    t = {};
  }
  const a = (e) =>
    null == e
      ? ""
      : "string" == typeof e
        ? e
        : e.name || e.label || e.text || e.value || JSON.stringify(e);
  if ("status" === e.type) {
    const e = t.labels || {},
      n = t.labels_colors || {};
    return Object.keys(e).map((t) => ({
      value: a(e[t]),
      color: (n[t] && n[t].color) || "#c4c4c4",
    }));
  }
  const n = t.labels || [];
  return (Array.isArray(n) ? n : Object.values(n)).map((e) => ({
    value: e && e.name ? e.name : a(e),
    color: "#579bfc",
  }));
}
function detectStatusColumns(e, t) {
  const a = new Set(
    [
      t.start,
      t.finish,
      t.duration,
      t.predecessors,
      t.resource,
      t.percent,
      t.baselineOrig,
      t.baselineLatest,
      t.groupDropdown,
    ].filter(Boolean),
  );
  return e
    .filter(
      (e) =>
        ("status" === e.type || "dropdown" === e.type) && !a.has(e.id),
    )
    .map((e) => ({
      id: e.id,
      title: e.title,
      type: e.type,
      options: parseStatusOptions(e),
    }));
}
function setStatus(e, t) {
  ((document.getElementById("statusDot").className = "dot " + e),
    (document.getElementById("statusText").textContent = t));
}
function toast(e, t = !1) {
  let host = document.getElementById("toastHost");
  if (!host) {
    host = document.createElement("div");
    host.id = "toastHost";
    host.className = "toast-host";
    document.body.appendChild(host);
  }
  const a = document.createElement("div");
  a.className = "toast" + (t ? " error" : "");
  a.setAttribute("role", t ? "alert" : "status");
  const msg = document.createElement("span");
  msg.textContent = e;
  a.appendChild(msg);
  if (t) {
    const x = document.createElement("button");
    x.type = "button";
    x.className = "toast-close";
    x.setAttribute("aria-label", "Dismiss message");
    x.textContent = "×";
    x.addEventListener("click", () => a.remove());
    a.appendChild(x);
  } else {
    setTimeout(
      () => a.remove(),
      Math.min(8000, 2500 + String(e).length * 35),
    );
  }
  host.appendChild(a);
  while (host.children.length > 4) host.firstElementChild.remove();
}
function confirmModal(e, t, a) {
  return new Promise((n) => {
    const s = document.createElement("div");
    ((s.className = "modal-backdrop"),
      (s.innerHTML = `<div class="modal"><h3>${escapeHtml(e)}</h3><p>${t}</p>\n      <div class="modal-actions"><button class="btn" id="cmCancel">Cancel</button>\n      <button class="btn" id="cmOk" style="background:var(--office-blue);color:#fff;border-color:var(--office-blue)">${escapeHtml(a)}</button></div></div>`),
      document.body.appendChild(s),
      (s.querySelector("#cmCancel").onclick = () => {
        (s.remove(), n(!1));
      }),
      (s.querySelector("#cmOk").onclick = () => {
        (s.remove(), n(!0));
      }));
  });
}
function showMappingModal() {
  const e = document.createElement("div");
  e.className = "modal-backdrop";
  const t = new Set([
      "battery",
      "formula",
      "auto_number",
      "creation_log",
      "last_updated",
      "item_id",
      "button",
      "mirror",
      "board_relation",
      "subtasks",
      "doc",
    ]),
    a = {
      start: "Start date",
      finish: "Finish date",
      duration: "Duration (days)",
      indexCol: "Index (ordering)",
      predecessors: "Predecessors",
      resource: "Resource",
      percent: "% Complete",
      msProjectId: "MS Project ID",
      groupDropdown:
        "Group (dropdown) — optional, only used by Sync Packages",
      filesColumn: "Files column",
      baselineOrig: "Original Baseline (Timeline column)",
      baselineLatest: "Latest Baseline (Timeline column)",
    };
  ((e.innerHTML = `<div class="modal"><h3>Board setup needed — ask your admin</h3>\n    <p>Pick which column holds each item below. This is saved for the board, so it only needs doing once.</p>\n    ${Object.keys(
          a,
        )
          .map((e) => {
            return `<div class="maprow"><label>${a[e]}</label>\n      <select data-field="${e}">${
              ((n = state.columnMap[e]),
              (s = e),
              '<option value="">— none —</option>' +
                state.columns
                  .filter(
                    (e) =>
                      !(
                        t.has(e.type) ||
                        (/^baseline(Orig|Latest)$/.test(s) &&
                          "timeline" !== e.type)
                      ),
                  )
                  .map(
                    (e) =>
                      `<option value="${e.id}" ${e.id === n ? "selected" : ""}>${escapeHtml(e.title)} (${e.type})</option>`,
                  )
                  .join(""))
            }</select></div>`;
            var n, s;
          })
          .join(
            "",
          )}\n    <div class="modal-actions"><button class="btn" id="mapCancel">Cancel</button>\n      <button class="btn" id="mapSave" style="background:var(--office-blue);color:#fff;border-color:var(--office-blue)">Save mapping</button></div></div>`),
    document.body.appendChild(e),
    (e.querySelector("#mapCancel").onclick = () => e.remove()),
    (e.querySelector("#mapSave").onclick = async () => {
      (e.querySelectorAll("select[data-field]").forEach((e) => {
        state.columnMap[e.dataset.field] = e.value || null;
      }),
        finalizeColumnMap(state.columnMap),
        applyBaselineColsToMarkup(),
        (state.statusColumns = detectStatusColumns(
          state.columns,
          state.columnMap,
        )),
        await monday.storage.instance.setItem(
          `colmap_${state.boardId}`,
          JSON.stringify(state.columnMap),
        ),
        e.remove(),
        loadTasks());
    }));
}
function progressModal(e) {
  const t = document.createElement("div");
  return (
    (t.className = "modal-backdrop"),
    (t.innerHTML = `<div class="modal"><h3>${escapeHtml(e)}</h3><p id="pgText">Starting…</p></div>`),
    document.body.appendChild(t),
    {
      update: (e) => {
        const a = t.querySelector("#pgText");
        a && (a.textContent = e);
      },
      close: () => t.remove(),
    }
  );
}
function importProgressModal(e) {
  const t = progressModal("Importing programme"),
    a = document.querySelector(".modal-backdrop:last-of-type .modal"),
    n = document.createElement("div");
  ((n.style.cssText =
    "height:8px;background:#e6e9ef;border-radius:4px;overflow:hidden;margin:6px 0 2px;"),
    (n.innerHTML =
      '<div id="pgBar" style="height:100%;width:0%;background:var(--office-blue);transition:width .4s;"></div>'),
    a && a.insertBefore(n, a.querySelector("#pgText").nextSibling));
  let s = 0,
    o = "Starting…";
  const r = (e) => t.update(e);
  return (
    r(o),
    {
      close: t.close,
      update(t) {
        t = String(t || "");
        const a = /(\d+)\s*\/\s*(\d+) tasks/.exec(t);
        if (/busy/i.test(t))
          return r("monday.com is busy — waiting, nothing is lost");
        if (/^Pacing/i.test(t)) return r(o + " (pausing briefly)");
        if (a) {
          s = Math.max(s, Number(a[1]));
          const t = Math.min(100, Math.round((s / Math.max(1, e)) * 100)),
            n = document.getElementById("pgBar");
          return (
            n && (n.style.width = t + "%"),
            (o = `Importing… ${s.toLocaleString()} of ${e.toLocaleString()} tasks`),
            r(o)
          );
        }
        return /Linking dependencies/i.test(t)
          ? ((o = "Linking tasks…"), r(o))
          : /note/i.test(t)
            ? ((o = "Adding notes…"), r(o))
            : void 0;
      },
    }
  );
}
function showSyncReportModal(e, t) {
  const a = document.createElement("div");
  ((a.className = "modal-backdrop"),
    (a.innerHTML = `<div class="modal" style="width:640px;max-width:90vw;">\n    <h3>${escapeHtml(e)}</h3>\n    <p>Copy this and share it if you need help debugging — it includes the exact GraphQL error(s), which item and board they're for, and what was attempted.</p>\n    <textarea id="syncReportText" readonly style="width:100%;height:280px;font-family:monospace;font-size:11px;\n      padding:8px;border:1px solid #ababab;border-radius:2px;box-sizing:border-box;white-space:pre;resize:vertical;"></textarea>\n    <div class="modal-actions">\n      <button class="btn" id="syncReportClose">Close</button>\n      <button class="btn" id="syncReportCopy" style="background:var(--office-blue);color:#fff;border-color:var(--office-blue)">Copy to Clipboard</button>\n    </div>\n  </div>`),
    document.body.appendChild(a));
  const n = a.querySelector("#syncReportText");
  ((n.value = t),
    a
      .querySelector("#syncReportClose")
      .addEventListener("click", () => a.remove()),
    a
      .querySelector("#syncReportCopy")
      .addEventListener("click", async () => {
        try {
          (await navigator.clipboard.writeText(n.value),
            toast("Copied to clipboard."));
        } catch (e) {
          (n.focus(), n.select());
          try {
            (document.execCommand("copy"), toast("Copied to clipboard."));
          } catch (e) {
            toast(
              "Couldn't copy automatically — select the text above and copy manually.",
              !0,
            );
          }
        }
      }));
}
function taskName(e) {
  const t = e.querySelector("Name") || e.querySelector("n");
  return (t && t.textContent.trim()) || "(untitled)";
}
function resolveCustomFieldId(e, t) {
  const a = e.querySelectorAll("ExtendedAttributes > ExtendedAttribute");
  for (const e of a) {
    const a = e.querySelector("Alias"),
      n = e.querySelector("FieldName"),
      s = e.querySelector("FieldID");
    if (s) {
      if (a && t.test(a.textContent.trim())) return s.textContent.trim();
      if (n && t.test(n.textContent.trim())) return s.textContent.trim();
    }
  }
  return null;
}
function taskCustomFieldValue(e, t) {
  if (!t) return null;
  for (const a of e.querySelectorAll("ExtendedAttribute")) {
    const e = a.querySelector("FieldID");
    if (e && e.textContent.trim() === t) {
      const e = a.querySelector("Value");
      return e ? e.textContent.trim() : null;
    }
  }
  return null;
}
window.addEventListener("beforeunload", (e) => {
  (pendingChangeCount() > 0 || state.importRunning) &&
    (e.preventDefault(), (e.returnValue = ""));
});
const CAL_DAY = 864e5,
  CAL_MON = [
    "jan",
    "feb",
    "mar",
    "apr",
    "may",
    "jun",
    "jul",
    "aug",
    "sep",
    "oct",
    "nov",
    "dec",
  ],
  CAL_WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function calDayNum(e, t, a) {
  return Math.round(Date.UTC(e, t, a) / CAL_DAY);
}
function calWeekday(e) {
  return ((e % 7) + 7 + 4) % 7;
}
function calParseDate(e) {
  let t = (e = String(e || "").trim()).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (t) return calDayNum(+t[1], +t[2] - 1, +t[3]);
  if (
    ((t = e.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+'?(\d{2,4})$/)),
    !t)
  )
    return null;
  const a = CAL_MON.indexOf(t[2].toLowerCase());
  if (a < 0) return null;
  let n = +t[3];
  return (n < 100 && (n += 2e3), calDayNum(n, a, +t[1]));
}
function calParseRanges(e) {
  const t = [];
  return (
    String(e || "")
      .split(/[;,]/)
      .forEach((e) => {
        const a = e.trim().split(/\s+(?:[–—-]|to)\s+/i),
          n = calParseDate(a[0]),
          s = a.length > 1 ? calParseDate(a[1]) : n;
        null != n &&
          null != s &&
          t.push([Math.min(n, s), Math.max(n, s)]);
      }),
    t
  );
}
function makeWorkingCalendar(e, t, a) {
  const n = calDayNum(2015, 0, 1),
    s = calDayNum(2045, 11, 31),
    o = new Uint8Array(s - n + 1);
  for (let t = n; t <= s; t++) o[t - n] = e[calWeekday(t)] ? 1 : 0;
  const r = (e, t) =>
    e.forEach(([e, a]) => {
      for (let r = Math.max(e, n); r <= Math.min(a, s); r++) o[r - n] = t;
    });
  (r(t, 0), r(a, 1));
  const i = new Int32Array(o.length + 1);
  for (let e = 0; e < o.length; e++) i[e + 1] = i[e] + o[e];
  const l = (t) => (t < n || t > s ? !!e[calWeekday(t)] : 1 === o[t - n]);
  return {
    days: e,
    off: t,
    on: a,
    isWork: l,
    count(e, t) {
      if (t < e) return 0;
      if (e >= n && t <= s) return i[t - n + 1] - i[e - n];
      let a = 0;
      for (let n = e; n <= t; n++) l(n) && a++;
      return a;
    },
  };
}
function parseWorkingCalendar(e) {
  const t = String(e || "").split(/\r?\n/),
    a = t.findIndex((e) =>
      /working calendar\s*\(from ms project\)\s*:/i.test(e),
    );
  if (a < 0) return null;
  let n = t[a].replace(
    /^.*?working calendar\s*\(from ms project\)\s*:\s*/i,
    "",
  );
  for (let e = a + 1; e < t.length; e++) {
    const a = t[e].trim();
    if (!a) break;
    if (
      !/[-–—·•|;,]\s*$/.test(n) &&
      !/^(non|working|\d|[·•|;,])/i.test(a)
    )
      break;
    n += " " + a;
  }
  const s = n.split(/\s*[·•|]\s*/),
    o = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 },
    r = [!1, !1, !1, !1, !1, !1, !1],
    i = (s.shift() || "").toLowerCase(),
    l = i.match(
      /^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s*[–—-]\s*(sun|mon|tue|wed|thu|fri|sat)/,
    );
  if (l)
    for (
      let e = o[l[1]], t = 0;
      t < 7 && ((r[e] = !0), e !== o[l[2]]);
      e = (e + 1) % 7, t++
    );
  else
    (i.match(/sun|mon|tue|wed|thu|fri|sat/g) || []).forEach((e) => {
      r[o[e]] = !0;
    });
  if (!r.some(Boolean)) return null;
  const d = [],
    c = [];
  return (
    s.forEach((e) => {
      const t = e.match(/^(non[\s-]*working|working)\s+(.*)$/i);
      t && (/^non/i.test(t[1]) ? d : c).push(...calParseRanges(t[2]));
    }),
    makeWorkingCalendar(r, d, c)
  );
}
function calFmtDate(e) {
  const t = new Date(e * CAL_DAY);
  return (
    t.getUTCDate() +
    " " +
    CAL_MON[t.getUTCMonth()][0].toUpperCase() +
    CAL_MON[t.getUTCMonth()].slice(1) +
    " " +
    t.getUTCFullYear()
  );
}
function formatWorkingCalendar(e, t, a) {
  const n = [1, 2, 3, 4, 5, 6, 0],
    s = n.filter((t) => e[t]),
    o = n.indexOf(s[0]),
    r = n.indexOf(s[s.length - 1]),
    i =
      s.length > 1 && r - o + 1 === s.length
        ? `${CAL_WD[s[0]]}–${CAL_WD[s[s.length - 1]]}`
        : s.map((e) => CAL_WD[e]).join(", "),
    l = (e) =>
      ((e) =>
        e
          .slice()
          .sort((e, t) => e[0] - t[0])
          .reduce((e, t) => {
            const a = e[e.length - 1];
            return (
              a && t[0] <= a[1] + 1
                ? (a[1] = Math.max(a[1], t[1]))
                : e.push(t.slice()),
              e
            );
          }, []))(e)
        .map(([e, t]) =>
          e === t ? calFmtDate(e) : `${calFmtDate(e)} – ${calFmtDate(t)}`,
        )
        .join("; ");
  let d = `Working calendar (from MS Project): ${i}`;
  return (
    t.length && (d += ` · non-working ${l(t)}`),
    a.length && (d += ` · working ${l(a)}`),
    d
  );
}
function readProjectCalendar(e) {
  const t = (e, t) => {
      for (const a of e.children) if (a.localName === t) return a;
      return null;
    },
    a = (e, t) => [...e.children].filter((e) => e.localName === t),
    n = (e, a) => {
      const n = e && t(e, a);
      return n ? n.textContent.trim() : null;
    },
    s = e.documentElement,
    o = n(s, "CalendarUID"),
    r = t(s, "Calendars");
  if (!o || !r) return null;
  const i = {};
  a(r, "Calendar").forEach((e) => {
    i[n(e, "UID")] = e;
  });
  const l = [],
    d = (e) => (e ? calParseDate(String(e).slice(0, 10)) : null),
    c = (e, s) => {
      const o = i[e];
      if (!o || s > 5) return null;
      const r = n(o, "BaseCalendarUID"),
        u = r && "-1" !== r && r !== e ? c(r, s + 1) : null,
        m = u ? u.days.slice() : [!1, !0, !0, !0, !0, !0, !1],
        p = u ? u.off.slice() : [],
        h = u ? u.on.slice() : [],
        g = t(o, "WeekDays");
      g &&
        a(g, "WeekDay").forEach((e) => {
          const a = +n(e, "DayType"),
            s = "1" === n(e, "DayWorking");
          if (a >= 1 && a <= 7) m[a - 1] = s;
          else if (0 === a) {
            const a = t(e, "TimePeriod"),
              o = d(n(a, "FromDate")),
              r = d(n(a, "ToDate"));
            null != o && null != r && (s ? h : p).push([o, r]);
          }
        });
      const f = t(o, "Exceptions");
      return (
        f &&
          a(f, "Exception").forEach((e) => {
            const a = t(e, "TimePeriod"),
              s = d(n(a, "FromDate")),
              o = d(n(a, "ToDate"));
            if (null == s || null == o) return;
            const r = "1" === n(e, "DayWorking"),
              i = n(e, "Type"),
              c = +(n(e, "Occurrences") || 0),
              u = n(e, "Month"),
              m = n(e, "MonthDay"),
              g = r ? h : p;
            if (!i || "1" === i || c <= 1) g.push([s, o]);
            else if (null != u && null != m) {
              const e = new Date(s * CAL_DAY).getUTCFullYear(),
                t = new Date(o * CAL_DAY).getUTCFullYear();
              for (let a = e; a <= t; a++) {
                const e = calDayNum(a, +u - 1, +m);
                e >= s && e <= o && g.push([e, e]);
              }
            } else
              o - s <= 31
                ? g.push([s, o])
                : l.push(
                    `"${n(e, "Name") || "exception"}" repeats in a way that couldn't be read`,
                  );
          }),
        { days: m, off: p, on: h }
      );
    },
    u = c(o, 0);
  return u && u.days.some(Boolean)
    ? { ...u, name: n(i[o], "Name"), notes: l }
    : null;
}
async function saveProgrammeCalendar(e) {
  try {
    if (!e)
      return void appendImportReport(
        "\nCALENDAR: no working calendar found in the file — Monday–Friday is used.",
      );
    const t = formatWorkingCalendar(e.days, e.off, e.on),
      a = await mAPI(
        "query ($ids: [ID!]) { boards(ids: $ids) { description } }",
        { ids: [state.boardId] },
      ),
      n = (a && a.boards && a.boards[0] && a.boards[0].description) || "",
      s = [],
      o = n.split(/\r?\n/);
    for (let e = 0; e < o.length; e++) {
      if (!/working calendar\s*\(from ms project\)\s*:/i.test(o[e])) {
        s.push(o[e]);
        continue;
      }
      let t = o[e];
      for (
        ;
        e + 1 < o.length &&
        o[e + 1].trim() &&
        (/[-–—·•|;,]\s*$/.test(t) ||
          /^(non|working|\d|[·•|;,])/i.test(o[e + 1].trim()));
      )
        (e++, (t += " " + o[e].trim()));
    }
    for (; s.length && !s[s.length - 1].trim(); ) s.pop();
    const r = (s.length ? s.join("\n") + "\n" : "") + t;
    (r !== n &&
      (await mAPI(
        "mutation ($b: ID!, $v: String!) { update_board(board_id: $b, board_attribute: description, new_value: $v) }",
        { b: String(state.boardId), v: r },
      )),
      (state.mkCalendar = parseWorkingCalendar(t)),
      appendImportReport(
        `\nCALENDAR: ${t}${r === n ? " (unchanged)" : " — saved to the board description"}${e.notes && e.notes.length ? ". Note: " + e.notes.join("; ") : ""}`,
      ));
  } catch (e) {
    appendImportReport(
      `\nCALENDAR: couldn't save the working calendar to the board description (${e.message || e}).`,
    );
  }
}
function parseProjectXML(e) {
  const t = new DOMParser().parseFromString(e, "text/xml");
  if (t.querySelector("parsererror"))
    throw new Error("This doesn't look like a valid Project XML file.");
  const a = (e, t) => {
      const a = e.querySelector(t);
      return a ? a.textContent : null;
    },
    n = resolveCustomFieldId(t, /^group$/i);
  let s = 0;
  const o = [];
  let r = 0;
  if (
    (t.querySelectorAll("Tasks > Task").forEach((e) => {
      const t = a(e, "UID"),
        i = Number(a(e, "OutlineLevel") || "1");
      if ("0" === t || 0 === i) return;
      const l = [];
      e.querySelectorAll("PredecessorLink").forEach((e) => {
        const t = a(e, "PredecessorUID");
        t && l.push(t);
      });
      const d = taskCustomFieldValue(e, n);
      d && r++;
      const c = ((e) => {
        for (const t of Array.from(e.children)) {
          if ("Baseline" !== t.localName) continue;
          if (0 !== Number(a(t, "Number") || "0")) continue;
          const e = a(t, "Start"),
            n = a(t, "Finish");
          if (e || n) return { start: e || null, finish: n || null };
        }
        return null;
      })(e);
      (c && s++,
        o.push({
          uid: t,
          outlineLevel: i,
          name: taskName(e),
          start: a(e, "Start"),
          finish: a(e, "Finish"),
          msProjectId: t,
          xmlDurationDays: (() => {
            const duration = a(e, "Duration");
            const match =
              duration &&
              /^P(?:(\d+)D)?T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(
                duration,
              );
            if (!match) return null;
            return Number(
              (
                (Number(match[1] || 0) * 24 +
                  Number(match[2] || 0) +
                  Number(match[3] || 0) / 60 +
                  Number(match[4] || 0) / 3600) /
                8
              ).toFixed(5),
            );
          })(),
          xmlPercentComplete:
            a(e, "PercentComplete") === null
              ? null
              : Number(a(e, "PercentComplete")),
          predecessorUids: l,
          notes: (a(e, "Notes") || "").trim(),
          groupFieldValue: d,
          baseline: c,
          children: [],
        }));
    }),
    0 === o.length)
  )
    throw new Error("No tasks found in this file.");
  const i = [],
    l = [];
  o.forEach((e) => {
    for (; i.length && i[i.length - 1].outlineLevel >= e.outlineLevel; )
      i.pop();
    (i.length
      ? ((e.parent = i[i.length - 1]), i[i.length - 1].children.push(e))
      : l.push(e),
      i.push(e));
  });
  let d = null;
  try {
    d = readProjectCalendar(t);
  } catch (e) {
    d = null;
  }
  return {
    roots: l,
    taskCount: o.length,
    groupFieldFound: !!n,
    groupFieldTaggedCount: r,
    calendar: d,
    baselineCount: s,
  };
}
async function findOrCreateGroupByName(e, t) {
  t &&
    !t.__loaded &&
    ((await fetchGroups()).forEach((e) => {
      e.title in t || (t[e.title] = e.id);
    }),
    (t.__loaded = !0));
  const a = t
    ? t[e]
    : (await fetchGroups()).find((t) => t.title === e)?.id;
  if (a) return a;
  const n = await createGroup(e || "Imported phase");
  return (t && (t[e] = n), n);
}
const IMPORT_BATCH_SIZE = 15,
  API_CONCURRENCY = 3,
  RAMP_UP_AFTER_MS = 18e4;
let lastRefusalAt = 0;
function currentConcurrencyCap() {
  return (
    apiConcurrencyCap < API_CONCURRENCY &&
      lastRefusalAt &&
      Date.now() - lastRefusalAt > RAMP_UP_AFTER_MS &&
      (apiConcurrencyCap = API_CONCURRENCY),
    apiConcurrencyCap
  );
}
let apiConcurrencyCap = API_CONCURRENCY;
const MAX_API_RETRIES = 40,
  API_STOP_AFTER_MS = 9e5;
let apiRejectStreakStart = null,
  apiHardStop = null,
  apiHardStopArmed = !1;
function noteApiRejection() {
  const e = Date.now();
  return (
    apiRejectStreakStart || (apiRejectStreakStart = e),
    apiHardStopArmed &&
      !apiHardStop &&
      e - apiRejectStreakStart > API_STOP_AFTER_MS &&
      (apiHardStop =
        "monday.com kept refusing requests (HTTP 429 — too many requests / board busy) for over " +
        Math.max(1, Math.floor(API_STOP_AFTER_MS / 6e4)) +
        " minute(s) without a single success — usually other workflows or users working heavily on this board — so the import was paused here."),
    !!apiHardStop
  );
}
function noteApiSuccess() {
  apiRejectStreakStart = null;
}
let apiBusyNotice = null;
function gql(e) {
  return JSON.stringify(String(e));
}
const sleep = (e) => new Promise((t) => setTimeout(t, e)),
  COMPLEXITY_FIELD =
    "complexity { before after query reset_in_x_seconds }",
  budget = { mutation: null, query: null },
  reserved = { mutation: 0, query: 0 },
  costPerAlias = {},
  BUDGET_SAFETY = 5e4,
  // Reserve 10% for other users/workflows; the old 25% reserve
  // together with double-counted batch costs caused long avoidable waits.
  BUDGET_SHARE = 0.1;
let budgetSizeSeen = 0;
function noteComplexity(e, t, a, n) {
  t &&
    ((budget[e] = {
      after: Number(t.after),
      resetAt: Date.now() + 1e3 * (Number(t.reset_in_x_seconds) || 60),
    }),
    (budgetSizeSeen = Math.max(
      budgetSizeSeen,
      Number(t.before) || 0,
      Number(t.after) || 0,
    )),
    a &&
      n &&
      Number(t.query) > 0 &&
      (costPerAlias[a] = Math.ceil(Number(t.query) / n)),
    (apiStats.minBudget = Math.min(
      null == apiStats.minBudget ? 1 / 0 : apiStats.minBudget,
      Number(t.after),
    )),
    a &&
      Number(t.query) > 0 &&
      (apiStats.costs[a] = Math.ceil(Number(t.query) / (n || 1))));
}
// Share one reset wait between workers instead of independently sleeping
// for the same complexity-window boundary (which inflated pacing time).
const budgetResetWaits = { mutation: null, query: null };
async function paceFor(e, t) {
  if (apiHardStop) return;
  // If another worker is already waiting for a reset, join that wait.
  // Its promise clears the stale budget after the reset has elapsed.
  if (budgetResetWaits[e]) await budgetResetWaits[e];
  const a = budget[e];
  if (!a) return;
  const now = Date.now();
  if (now >= a.resetAt) {
    budget[e] = null;
    return;
  }
  const safety = Math.max(
    BUDGET_SAFETY,
    Math.round(BUDGET_SHARE * budgetSizeSeen),
  );
  // A request's own estimated cost is already reserved on submission;
  // count it only once. Other in-flight reservations remain protected.
  if (t + reserved[e] + safety <= a.after) return;
  if (!budgetResetWaits[e]) {
    const waitMs = Math.max(0, a.resetAt - now + 1000);
    apiStats.pauses++;
    apiStats.pacedMs += waitMs;
    apiBusyNotice &&
      apiBusyNotice(
        `Waiting for monday.com API complexity to reset (about ${Math.ceil(waitMs / 1000)}s)…`,
      );
    const wait = sleep(waitMs).then(() => {
      // Only discard a budget from this same/older reset window.
      if (budget[e] && budget[e].resetAt <= a.resetAt) budget[e] = null;
    });
    budgetResetWaits[e] = wait;
    // Avoid deleting another wait created after this one resolves.
    wait.finally(() => {
      if (budgetResetWaits[e] === wait) budgetResetWaits[e] = null;
    });
  }
  await budgetResetWaits[e];
}
// Read-only live diagnostics; safe to call from the app iframe console.
window.getImportPerformance = () => ({
  running: !!state.importRunning,
  timestamp: new Date().toISOString(),
  requests: apiStats.calls,
  averageResponseSeconds: Number(
    (apiStats.apiMs / Math.max(1, apiStats.calls) / 1000).toFixed(2),
  ),
  slowestSeconds: Number((apiStats.slowestMs / 1000).toFixed(2)),
  slowestOperation: apiStats.slowestWhat,
  inFlight: apiStats.inFlight,
  maxInFlight: apiStats.maxInFlight,
  retries: apiStats.retries,
  pacingEvents: apiStats.pauses,
  pacingSeconds: Number((apiStats.pacedMs / 1000).toFixed(1)),
  budget: budget.mutation && { ...budget.mutation },
  reservedMutation: reserved.mutation,
  estimatedCosts: { ...costPerAlias },
  concurrencyCap: apiConcurrencyCap,
});
const errText = (e) =>
  ((e && e.errors) || [])
    .map(
      (e) => (e.message || "") + " " + JSON.stringify(e.extensions || {}),
    )
    .join(" ");
function isRateLimitError(e) {
  return (
    !(e && e.data && Object.keys(e.data).length) &&
    /complexity|budget|rate.?limit|too many requests|429|ComplexityException|RATE_LIMIT|maxConcurrency/i.test(
      errText(e),
    )
  );
}
function isOverloadError(e) {
  return (
    !(e && e.data && Object.keys(e.data).length) &&
    /invalid content-type|bad gateway|gateway|service unavailable|internal server error|\b50[234]\b|network|failed to fetch|timed? ?out|currently locked|resource.{0,20}locked/i.test(
      errText(e),
    )
  );
}
function retryWaitMs(e, t, a) {
  const n = errText(e),
    s =
      /retry_in_seconds"?\s*[:=]\s*(\d+)/i.exec(n) ||
      /reset in (\d+) seconds?/i.exec(n) ||
      /retry.?in.?(\d+)/i.exec(n);
  return s
    ? 1e3 * (Number(s[1]) + 1)
    : a
      ? [1e4, 2e4, 4e4, 6e4][Math.min(t, 3)]
      : Math.min(1e4 * Math.pow(2, t), 6e4);
}
async function mAPIBatchRaw(e, t = {}) {
  if (apiHardStop)
    return {
      data: null,
      errors: [{ message: "Not sent — import stopped: " + apiHardStop }],
    };
  for (let a = 0; ; a++) {
    let n;
    const s = performance.now();
    try {
      n = await timedMondayApi(e);
    } catch (e) {
      n = sdkErrorToResponse(e);
    }
    const o = performance.now() - s;
    n &&
      n.errors &&
      n.errors.length &&
      apiStats.errorSamples.length < 5 &&
      apiStats.errorSamples.push(
        n.errors
          .map(
            (e) =>
              (e.path ? `[${e.path.join(".")}] ` : "") +
              describeApiError(e),
          )
          .join("; ")
          .slice(0, 400),
      );
    const r = isRateLimitError(n),
      i = !r && isOverloadError(n) && (t.safeToRetry || o < 2e3);
    if (
      (r ||
        i ||
        (n.errors && n.errors.length && !n.data) ||
        noteApiSuccess(),
      (r || i) && noteApiRejection())
    ) {
      reportApiHardStop();
      return n;
    }
    if (!t.noRetryOnUncertainWrites && a < MAX_API_RETRIES && (r || i)) {
      ((lastRefusalAt = Date.now()),
        apiConcurrencyCap > 1 && (apiConcurrencyCap = 1));
      const e = retryWaitMs(n, a, i);
      (apiStats.retries++,
        (apiStats.waitMs += e),
        apiBusyNotice &&
          apiBusyNotice(
            `monday.com is busy (other people or workflows may be using this board) — waiting ${Math.round(e / 1e3)}s, then continuing. Nothing is lost while waiting.`,
          ),
        await sleep(e));
      continue;
    }
    return n;
  }
}
async function runAliasedBatches(e, t, a, n = {}) {
  const s = n.size || IMPORT_BATCH_SIZE,
    o = Math.max(1, n.concurrency || API_CONCURRENCY),
    r = [];
  for (let t = 0; t < e.length; t += s) r.push(e.slice(t, t + s));
  let i = 0,
    l = 0;
  await Promise.all(
    Array.from({ length: Math.min(o, r.length) }, (s, o) =>
      (async function (s) {
        for (; i < r.length; ) {
          if (s >= currentConcurrencyCap()) {
            if (apiHardStop) return;
            await sleep(3e3);
            continue;
          }
          const o = r[i++],
            d = o.map((e, a) => `a${a}: ${t(e)}`),
            c = n.op || "mutation";
          "mutation" === c &&
            (apiStats.importWrites = (apiStats.importWrites || 0) + 1);
          const u =
              (/^(\w+)/.exec(d[0].replace(/^a\d+:\s*/, "")) || [])[1] ||
              "op",
            m = (costPerAlias[u] || 3e4) * o.length;
          let p;
          (await paceFor(c, m), (reserved[c] += m));
          try {
            p = await mAPIBatchRaw(
              `${c} { ${COMPLEXITY_FIELD} ${d.join(" ")} }`,
              {
                safeToRetry: !!n.safeToRetry,
                noRetryOnUncertainWrites: !!n.noRetryOnUncertainWrites,
              },
            );
          } finally {
            reserved[c] -= m;
          }
          (p &&
            p.data &&
            noteComplexity(c, p.data.complexity, u, o.length),
            o.forEach((e, t) =>
              a(e, p.data ? p.data[`a${t}`] : null, p, `a${t}`),
            ),
            (l += o.length),
            n.onProgress && n.onProgress(l, e.length));
        }
      })(o),
    ),
  );
}
const batchErrorMessage = (e, t) => {
  const a = (e && e.errors) || [],
    n = t
      ? a.filter((e) => Array.isArray(e.path) && e.path[0] === t)
      : [],
    s = n.length
      ? n
      : a.filter(
          (e) =>
            !Array.isArray(e.path) ||
            !e.path.length ||
            !/^a\d+$/.test(e.path[0]),
        );
  return (
    (s.length ? s : a).map(describeApiError).join("; ") || "unknown error"
  );
};
// Creation mutations are not idempotent: a timeout does not prove that
// monday.com failed to create the item. Never blindly replay a create.
// The caller can rerun an import after resolving unconfirmed UIDs.
async function batchCreateItems(specs, options) {
  const results = {};
  const failed = [];
  const msIdColumn = state.columnMap.msProjectId;
  const makeMutation = (spec) => {
    const values =
      spec.columnValues && Object.keys(spec.columnValues).length
        ? `, column_values: ${gql(JSON.stringify(spec.columnValues))}, create_labels_if_missing: true`
        : "";
    return spec.kind === "subitem"
      ? `create_subitem(parent_item_id: ${spec.parentId}, item_name: ${gql(spec.name)}${values}) { id }`
      : `create_item(board_id: ${state.boardId}, group_id: ${gql(spec.groupId)}, item_name: ${gql(spec.name)}${values}) { id }`;
  };
  await runAliasedBatches(
    specs,
    makeMutation,
    (spec, value, response, alias) => {
      if (value && value.id) results[spec.key] = String(value.id);
      else
        failed.push({
          spec,
          message: batchErrorMessage(response, alias),
        });
    },
    { ...options, noRetryOnUncertainWrites: true },
  );
  if (!failed.length) return { results, warnings: [], errors: [] };
  // Even a GraphQL alias-specific error can accompany a committed write.
  // Re-read the board once to reconcile every unconfirmed creation by UID.
  // Do not retry an unresolved mutation in this same import session.
  let found = {};
  let reconciliationError = null;
  if (msIdColumn && !apiHardStop) {
    const eligible = failed
      .map(({ spec }) => spec)
      .filter(
        (spec) => spec.columnValues && spec.columnValues[msIdColumn],
      );
    if (eligible.length) {
      apiBusyNotice &&
        apiBusyNotice(
          `Checking ${eligible.length} unconfirmed creation(s) by MS Project ID…`,
        );
      try {
        found = await findExistingByMsId(eligible);
      } catch (error) {
        reconciliationError = error.message || String(error);
        console.warn("[Import] UID reconciliation failed:", error);
      }
    }
  }
  const errors = [];
  for (const { spec, message } of failed) {
    const uid = spec.columnValues && spec.columnValues[msIdColumn];
    const itemId = uid == null ? null : found[String(uid)];
    if (itemId) {
      results[spec.key] = String(itemId);
      apiStats.recoveredCreates = (apiStats.recoveredCreates || 0) + 1;
    } else {
      errors.push({
        name: spec.name,
        message: `Creation unconfirmed for MS Project ID ${uid ?? "unknown"}; NOT retried to prevent duplicate records. ${message}${reconciliationError ? `; reconciliation failed: ${reconciliationError}` : ""}. Refresh the board and rerun the import to recover missing tasks.`,
      });
    }
  }
  return { results, warnings: [], errors };
}
// A calculated parent cell cannot be written directly. Use the actual
// column capability, not the item's depth or a guessed column name.
function importIsCalculatedColumn(columnId) {
  const column = (state.columns || []).find((col) => col.id === columnId);
  const fn = column?.capabilities?.calculated?.function;
  return !!fn && fn !== "NONE";
}
function importIsTimelineRollup(columnId) {
  const column = (state.columns || []).find((col) => col.id === columnId);
  return (
    column?.type === "timeline" &&
    column?.capabilities?.calculated?.function === "MIN_MAX"
  );
}
function onlyChangedValues(e, t) {
  if (!t) return e;
  const a = state.columnMap,
    n = {};
  return (
    Object.entries(e).forEach(([e, s]) => {
      if (t.children?.length && importIsCalculatedColumn(e)) return;
      let o = !1;
      if (e === a.start && "timeline" === a.dateMode) {
        const e = getTimelineDates(t.rawColumnValues, a.start);
        o =
          (e.from ? localISO(e.from) : null) === (s.from || null) &&
          (e.to ? localISO(e.to) : null) === (s.to || null);
      } else if (e === a.start && s && s.date)
        o = t.start && localISO(t.start) === s.date;
      else if (e === a.finish && s && s.date)
        o = t.finish && localISO(t.finish) === s.date;
      else if (isBaselineCol(e)) {
        const a = getTimelineDates(t.rawColumnValues, e);
        o =
          (a.from ? localISO(a.from) : null) === (s.from || null) &&
          (a.to ? localISO(a.to) : null) === (s.to || null);
      } else if (e === a.groupDropdown) {
        const e = null != s.label ? s.label : (s.labels || []).join(", ");
        o =
          String(t.groupDropdownValue || "").trim() ===
          String(e || "").trim();
      }
      o ||
        ((n[e] = s),
        noteReimportDiff(
          e,
          t,
          boardValueText(e, t),
          fileValueText(e, s),
        ));
    }),
    n
  );
}
function boardValueText(e, t) {
  const a = state.columnMap;
  if (e === a.start && "timeline" === a.dateMode) {
    const e = getTimelineDates(t.rawColumnValues, a.start);
    return `${e.from ? localISO(e.from) : "—"} → ${e.to ? localISO(e.to) : "—"}`;
  }
  if (e === a.start) return t.start ? localISO(t.start) : "—";
  if (e === a.finish) return t.finish ? localISO(t.finish) : "—";
  if (isBaselineCol(e)) {
    const a = getTimelineDates(t.rawColumnValues, e);
    return `${a.from ? localISO(a.from) : "—"} → ${a.to ? localISO(a.to) : "—"}`;
  }
  return e === a.groupDropdown
    ? JSON.stringify(t.groupDropdownValue || "")
    : "?";
}
function fileValueText(e, t) {
  return t && (t.from || t.to)
    ? `${t.from || "—"} → ${t.to || "—"}`
    : t && t.date
      ? t.date
      : t && (null != t.label || t.labels)
        ? JSON.stringify(
            null != t.label ? t.label : (t.labels || []).join(", "),
          )
        : JSON.stringify(t);
}
function noteReimportDiff(e, t, a, n) {
  const s = (apiStats.reimportDiffs[e] = apiStats.reimportDiffs[e] || {
    count: 0,
    parents: 0,
    examples: [],
  });
  (s.count++,
    t && t.children && t.children.length && s.parents++,
    s.examples.length < 4 &&
      s.examples.push(
        `${t ? t.name : "?"}${t && t.children && t.children.length ? " (parent row)" : ""}: board ${a}  |  file ${n}`,
      ));
}
function sameIdSet(e, t) {
  const a = new Set((e || []).map(String)),
    n = new Set((t || []).map(String));
  return a.size === n.size && [...a].every((e) => n.has(e));
}
async function findImportSigns() {
  const e = await getStatusBoardId();
  return (
    (
      (
        await mAPI(
          'query ($b: ID!, $n: [String]!) { items_page_by_column_values(limit: 50, board_id: $b, columns: [{ column_id: "name", column_values: $n }]) { items { id name } } }',
          { b: String(e), n: [String(state.boardId)] },
        )
      ).items_page_by_column_values || {}
    ).items || []
  ).filter((e) => String(e.name) === String(state.boardId));
}
async function clearImportSigns() {
  if (!(await getStatusBoardId())) return { state: "off" };
  try {
    const e = await findImportSigns();
    for (const t of e)
      await mAPI(
        "mutation ($id: ID!) { delete_item(item_id: $id) { id } }",
        { id: String(t.id) },
      );
    return { state: "cleared", count: e.length };
  } catch (e) {
    return { state: "failed", message: e.message };
  }
}
async function setImportSign() {
  const e = await getStatusBoardId(!0);
  if (!e) return { state: "off" };
  try {
    const t = await clearImportSigns(),
      a = await mAPI(
        "mutation ($b: ID!, $n: String!) { create_item(board_id: $b, item_name: $n) { id } }",
        { b: String(e), n: String(state.boardId) },
      );
    return {
      state: "set",
      id: a && a.create_item && a.create_item.id,
      staleCleared: t.count || 0,
    };
  } catch (e) {
    return { state: "failed", message: e.message };
  }
}
