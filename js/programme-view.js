/* Programme Planner — programme-view.js
 * Programme model, scheduling, grid table, pickers, date sync and Gantt rendering.
 */
// A live structure index is shown as task metadata arrives. It is never
// used as source data for edits, scheduling, snapshots or synchronisation.
const quickLoad = {
  active: false,
  epoch: 0,
  boardId: null,
  items: new Map(),
  loaded: 0,
  total: 0,
  stage: "Connecting to monday.com…",
  selectedId: null,
  lastPaint: 0,
  pendingPaint: null,
  firstNamesAt: 0,
};
function quickLoadStart() {
  quickLoad.epoch++;
  quickLoad.active = true;
  quickLoad.boardId = String(state.boardId);
  quickLoad.items = new Map();
  quickLoad.loaded = 0;
  quickLoad.total = 0;
  quickLoad.stage = "Reading programme structure…";
  quickLoad.selectedId = null;
  quickLoad.lastPaint = 0;
  quickLoad.firstNamesAt = 0;
  if (quickLoad.pendingPaint) clearTimeout(quickLoad.pendingPaint);
  quickLoad.pendingPaint = null;
  document.body.classList.add("planner-loading");
  const ribbon = document.querySelector(".ribbon");
  if (ribbon) ribbon.inert = true;
  const workspace = document.getElementById("workspace");
  workspace.setAttribute("aria-busy", "true");
  workspace.innerHTML = `
          <section class="quick-loader" aria-label="Loading programme">
            <div class="quick-loader-inner">
              <p class="quick-loader-label">Loading programme…</p>
              <div class="quick-loader-track" role="progressbar" aria-label="Programme records retrieved" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="quickProgress">
                <div class="quick-loader-fill" id="quickFill"></div>
              </div>
            </div>
          </section>`;
  setStatus("pending", "Loading programme…");
  console.info(
    "[Load timing] preview shell:",
    Math.round(performance.now()),
    "ms",
  );
}
function quickLoadProgress(
  loaded,
  total,
  stage = "Reading task details…",
  epoch = quickLoad.epoch,
) {
  if (
    !quickLoad.active ||
    epoch !== quickLoad.epoch ||
    quickLoad.boardId !== String(state.boardId)
  )
    return;
  quickLoad.loaded = Math.max(0, loaded || 0);
  quickLoad.total = Math.max(0, total || 0);
  quickLoad.stage = stage;
  quickLoadSchedulePaint();
}
function quickLoadSchedulePaint() {
  if (!quickLoad.active || quickLoad.pendingPaint) return;
  const delay = Math.max(
    0,
    180 - (performance.now() - quickLoad.lastPaint),
  );
  quickLoad.pendingPaint = setTimeout(() => {
    quickLoad.pendingPaint = null;
    if (!quickLoad.active) return;
    quickLoad.lastPaint = performance.now();
    const bar = document.getElementById("quickProgress");
    const fill = document.getElementById("quickFill");
    const percent = quickLoad.total
      ? Math.floor((100 * quickLoad.loaded) / quickLoad.total)
      : 0;
    if (bar)
      bar.setAttribute("aria-valuenow", String(Math.min(percent, 99)));
    if (fill) fill.style.width = `${Math.max(2, Math.min(percent, 99))}%`;
  }, delay);
}
function quickLoadEnd() {
  const chosen = quickLoad.selectedId;
  quickLoad.active = false;
  if (quickLoad.pendingPaint) clearTimeout(quickLoad.pendingPaint);
  quickLoad.pendingPaint = null;
  document.body.classList.remove("planner-loading");
  document.getElementById("workspace")?.removeAttribute("aria-busy");
  const ribbon = document.querySelector(".ribbon");
  if (ribbon) ribbon.inert = false;
  return chosen;
}
function quickOpenSelected(itemId) {
  if (!itemId || !state.byId[itemId]) return;
  const node = state.byId[itemId];
  state.selectedGroups.add(node.resolvedGroup || "Ungrouped");
  let pointer = node,
    hops = 0;
  while (pointer && hops++ < 12) {
    state.collapsed.delete("node:" + pointer.id);
    pointer = pointer.parentId ? state.byId[pointer.parentId] : null;
  }
  state.collapsed.delete("group:" + (node.resolvedGroup || "Ungrouped"));
  buildScheduleAndRows(true);
  render();
  const key = (node.children?.length ? "node:" : "leaf:") + node.id;
  selectRow(key);
  const row = Array.from(
    document.querySelectorAll("#gridBody tr[data-rowkey]"),
  ).find((el) => el.dataset.rowkey === key);
  if (row) {
    const pane = document.getElementById("gridPaneEl");
    const gantt = document.getElementById("ganttPane");
    const desiredTop = Math.max(
      0,
      row.offsetTop - (pane?.clientHeight || 500) / 3,
    );
    if (pane) pane.scrollTop = desiredTop;
    if (gantt) gantt.scrollTop = desiredTop;
  }
  console.info(
    "[Load timing] queued scope opened:",
    Math.round(performance.now()),
    "ms",
  );
}
async function loadTasks(e, suppressIndexRepair = false) {
  quickLoadStart();
  setStatus("pending", e ? "Refreshing tasks…" : "Loading tasks…");
  try {
    const t = await fetchAllItemsFlat(state.boardId),
      a = Date.now();
    // The task cache is disabled; clear any copy left by older versions.
    invalidateTaskCache();
    ((state.lastFetchedAt = a),
      (state.byId = {}),
      t.forEach((e) => {
        state.byId[e.id] = normalizeNode(e, state.columnMap);
      }));
    let n = 0;
    if (
      (Object.values(state.byId).forEach((e) => {
        e.parentId && state.byId[e.parentId]
          ? state.byId[e.parentId].children.push(e)
          : e.parentId && n++;
      }),
      n &&
        (console.warn(
          `[Board read] ${n} item(s) have a parent that couldn't be loaded, so they can't be shown.`,
        ),
        toast(
          `${n} task(s) couldn't be shown because their parent row couldn't be loaded from monday.com — click Refresh to try again.`,
          !0,
        )),
      Object.values(state.byId).forEach((e) => {
        e.resolvedGroup = resolveGroup(e);
      }),
      Object.values(state.byId).forEach((e) => {
        e.children.length && sortByIndex(e.children);
      }),
      0 === Object.keys(state.byId).length)
    )
      return (
        quickLoadEnd(),
        (document.getElementById("workspace").innerHTML =
          '<div class="empty-state"><h2>No tasks yet</h2><div>This board has no items.</div></div>'),
        void setStatus("error", "No tasks on this board")
      );
    // First opening of a large programme: display scope-level rows first.
    // All items remain loaded and validated, and users can expand any row.
    if (
      t.length >= 800 &&
      state.initialCollapseBoardId !== state.boardId
    ) {
      let compacted = 0;
      for (const node of Object.values(state.byId)) {
        if (!node.parentId && node.children.length) {
          state.collapsed.add("node:" + node.id);
          compacted++;
        }
      }
      state.initialCollapseBoardId = state.boardId;
      console.info("[Initial view] collapsed root scopes:", compacted);
    }
    // Compute local index order now, but don't block the first render
    // while the backing board's missing index values are being repaired.
    if (state.columnMap.indexCol && !suppressIndexRepair)
      ensureIndexPopulated().catch((err) =>
        console.error("[Row order] background repair failed:", err),
      );
    const renderStartedAt = performance.now();
    const queuedScope = quickLoadEnd();
    buildScheduleAndRows();
    render();
    if (queuedScope) quickOpenSelected(queuedScope);
    console.info(
      "[Load timing] first render:",
      Math.round(performance.now() - renderStartedAt),
      "ms for",
      activeRows().length,
      "visible rows",
    );
    (updateGroupFilterLabel(),
      uxSyncNavigationLabel(),
      updateCacheAgeDisplay(),
      (state.lastOnScreenMs = performance.now()),
      console.info(
        "[Load timing] on screen:",
        Math.round(state.lastOnScreenMs),
        "ms",
      ),
      hydrateSecondaryColumns(state.boardId, state.byId));
    const s = state.tasks.filter(
      (e) => e.baselineStart && e.baselineFinish,
    ).length;
    setStatus(
      "ok",
      state.boardName +
        " — " +
        state.tasks.length +
        " tasks" +
        (state.columnMap.baselineLatest
          ? ` · ${s} with a baseline`
          : " · no Latest Baseline column mapped"),
    );
  } catch (e) {
    quickLoadEnd();
    (console.error(e),
      AM.reportLoadFailure(e, "Couldn't load tasks"),
      setStatus("error", "Couldn't load tasks — " + e.message),
      (document.getElementById("workspace").innerHTML =
        `<div class="empty-state"><h2>Programme not loaded</h2><div>${escapeHtml(e.message)}</div></div>`));
  }
}
async function getLiveItemCount() {
  try {
    const e = await mAPI(
        "query ($ids: [ID!]) { boards(ids: $ids, hierarchy_types: [classic, multi_level]) { items_count } }",
        { ids: [state.boardId] },
      ),
      t =
        e && e.boards && e.boards[0]
          ? Number(e.boards[0].items_count)
          : NaN;
    return Number.isFinite(t) ? t : null;
  } catch (e) {
    return null;
  }
}
async function invalidateTaskCache() {
  try {
    await monday.storage.instance.setItem(
      `taskcache_${state.boardId}`,
      JSON.stringify({ fetchedAt: 0, items: [] }),
    );
  } catch (e) {}
}
function updateCacheAgeDisplay() {
  const e = document.getElementById("cacheAgeText");
  if (!e || !state.lastFetchedAt) return;
  const t = Date.now() - state.lastFetchedAt,
    a = Math.floor(t / 36e5);
  e.textContent =
    a < 1 ? "Data: just refreshed" : `Data: ${a}h old — click Refresh`;
}
function sortByIndex(e) {
  e.sort((e, t) => (e.orderIndex ?? 1 / 0) - (t.orderIndex ?? 1 / 0));
}
async function ensureIndexPopulated() {
  const e = {};
  (Object.values(state.byId).forEach((t) => {
    if (t.parentId) return;
    const a = "g:" + (t.resolvedGroup || "Ungrouped");
    (e[a] = e[a] || []).push(t);
  }),
    Object.values(state.byId).forEach((t) => {
      t.children.length && (e["p:" + t.id] = t.children);
    }));
  const t = [];
  for (const a of Object.keys(e)) {
    const n = e[a];
    if (n.every((e) => null != e.orderIndex)) sortByIndex(n);
    else {
      sortByIndex(n);
      for (let e = 0; e < n.length; e++)
        ((n[e].orderIndex = 10 * (e + 1)),
          t.push({
            itemId: n[e].id,
            name: n[e].name,
            valuesObj: {
              [state.columnMap.indexCol]: String(10 * (e + 1)),
            },
          }));
    }
  }
  if (!t.length) return;
  setStatus("pending", `Fixing row order for ${t.length} task(s)…`);
  const { errors: a } = await batchSetColumnValues(t, {
    onProgress: (e, t) =>
      setStatus("pending", `Fixing row order… ${e}/${t}`),
  });
  a.length
    ? (console.error("Index write errors:", a),
      toast(
        `Couldn't save row order for ${a.length} task(s) — the plan still shows correctly; it'll retry next load.`,
        !0,
      ))
    : invalidateTaskCache();
}
function resolveGroup(e) {
  let t = e;
  const a = new Set();
  for (; t; ) {
    if (t.groupTitle) return t.groupTitle;
    if (!t.parentId || a.has(t.parentId)) break;
    (a.add(t.parentId), (t = state.byId[t.parentId]));
  }
  return "Ungrouped";
}
function getColText(e, t) {
  if (!t) return null;
  const a = e.find((e) => e.id === t);
  return a ? a.text : null;
}
function getColRaw(e, t) {
  if (!t) return null;
  const a = e.find((e) => e.id === t);
  if (!a || !a.value) return null;
  try {
    return JSON.parse(a.value);
  } catch (e) {
    return null;
  }
}
function getColField(e, t, a) {
  if (!t) return null;
  const n = e.find((e) => e.id === t);
  return n ? n[a] : null;
}
function getTimelineDates(e, t) {
  const a = getColRaw(e, t),
    n = a && (a.from || a.to) ? null : (e || []).find((e) => e.id === t),
    s = (e) =>
      e ? new Date(String(e).slice(0, 10) + "T00:00:00") : null;
  return {
    from: a && a.from ? s(a.from) : n ? s(n.from) : null,
    to: a && a.to ? s(a.to) : n ? s(n.to) : null,
  };
}
function normalizeNode(e, t) {
  const a = e.column_values;
  let n, s;
  if ("timeline" === t.dateMode) {
    const e = getTimelineDates(a, t.start);
    ((n = e.from), (s = e.to));
  } else {
    const e = getColText(a, t.start),
      o = getColText(a, t.finish);
    ((n = e ? new Date(e + "T00:00:00") : null),
      (s = o ? new Date(o + "T00:00:00") : null));
  }
  const o = t.baselineLatest
      ? getTimelineDates(a, t.baselineLatest)
      : { from: null, to: null },
    r = o.from,
    i = o.to,
    l = getColText(a, t.duration),
    d = getColText(a, t.percent),
    c = getColText(a, t.indexCol),
    u = getColText(a, t.resource);
  let m = null;
  if ("people" === t.resourceType) {
    const e = getColRaw(a, t.resource);
    e &&
      e.personsAndTeams &&
      e.personsAndTeams.length &&
      (m = String(e.personsAndTeams[0].id));
  }
  const p = (getColField(a, t.predecessors, "linked_item_ids") || []).map(
      String,
    ),
    h = {};
  state.statusColumns.forEach((e) => {
    h[e.id] = getColText(a, e.id) || "";
  });
  const g =
      "timeline" === t.dateMode &&
      "milestone" === getColField(a, t.start, "visualization_type"),
    f = getColText(a, t.msProjectId) || "",
    y = getColText(a, t.groupDropdown) || "";
  return {
    id: String(e.id),
    parentId: e.parent_item ? String(e.parent_item.id) : null,
    groupTitle: e.group ? e.group.title : null,
    name: e.name || "(untitled)",
    updatedAt: e.updated_at ? new Date(e.updated_at) : null,
    start: n,
    finish: s,
    duration: l ? Number(l) : null,
    orderIndex: null !== c && "" !== c ? Number(c) : null,
    predecessorIds: p,
    resource: u || "",
    resourcePersonId: m,
    percent: d ? Number(String(d).replace("%", "")) : 0,
    baselineStart: r,
    baselineFinish: i,
    rawColumnValues: a,
    children: [],
    _sync: "ok",
    statusValues: h,
    isMilestone: g,
    msProjectId: f,
    groupDropdownValue: y,
    ...markupValues(a),
  };
}
function markupValues(e) {
  const t = state.markupCols;
  if (!t) return {};
  let a = null,
    n = null,
    s = null;
  if (t.actual) {
    const n = getColText(e, t.actual),
      s =
        null == n || "" === n
          ? NaN
          : Number(String(n).replace("%", "").trim());
    a = isNaN(s) ? null : s;
  }
  if (t.baseline) {
    const a = getTimelineDates(e, t.baseline);
    ((n = a.from), (s = a.to));
  }
  let o = null;
  if (t.snapshot) {
    const a = getColText(e, t.snapshot),
      n =
        null == a || "" === a
          ? NaN
          : Number(String(a).replace("%", "").trim());
    o = isNaN(n) ? null : n;
  }
  let r = null,
    i = null;
  if (t.baselineOrig) {
    const a = getTimelineDates(e, t.baselineOrig);
    ((r = a.from), (i = a.to));
  }
  return {
    mkActual: a,
    mkSnap: o,
    mkBaseStart: n,
    mkBaseFinish: s,
    mkOrigStart: r,
    mkOrigFinish: i,
    mkComments: t.comments
      ? String(getColText(e, t.comments) || "").trim()
      : "",
  };
}
function localISO(e) {
  return (
    e.getFullYear() +
    "-" +
    String(e.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(e.getDate()).padStart(2, "0")
  );
}
function isNonWorking(e) {
  const t = e.getDay();
  return 0 === t || 6 === t;
}
function addBusinessDays(e, t) {
  const a = new Date(e);
  let n = 0;
  const s = t >= 0 ? 1 : -1;
  for (t = Math.abs(t); n < t; )
    (a.setDate(a.getDate() + s), isNonWorking(a) || n++);
  return a;
}
function businessDaysBetween(e, t) {
  let a = 0;
  const n = new Date(e),
    s = t >= e ? 1 : -1;
  for (; n.toDateString() !== t.toDateString(); )
    (n.setDate(n.getDate() + s), isNonWorking(n) || (a += s));
  return a;
}
function getDependencyMeta(e, t) {
  return state.dependencyMeta[e + "->" + t] || { type: "FS", lag: 0 };
}
function setDependencyMeta(e, t, a, n) {
  ((state.dependencyMeta[e + "->" + t] = { type: a, lag: n }),
    saveDependencyMeta());
}
async function saveDependencyMeta() {
  try {
    await monday.storage.instance.setItem(
      `depmeta_${state.boardId}`,
      JSON.stringify(state.dependencyMeta),
    );
  } catch (e) {}
}
function parseLag(e) {
  const t = /^([+-]?\d+)/.exec((e || "").trim());
  return t ? parseInt(t[1], 10) : 0;
}
function computeSchedule(e) {
  if (!e.length) return;
  const t = state.byId,
    a = topoOrder(e, t);
  a.forEach((e) => {
    if (e.start && !e.finish) {
      const t = null != e.duration ? e.duration : 1;
      e.finish = addBusinessDays(e.start, Math.max(t - 1, 0));
    } else if (!e.start && e.finish) {
      const t = null != e.duration ? e.duration : 1;
      e.start = addBusinessDays(e.finish, -Math.max(t - 1, 0));
    } else
      e.start ||
        e.finish ||
        ((e.start = new Date()),
        (e.finish = addBusinessDays(
          e.start,
          Math.max((null != e.duration ? e.duration : 1) - 1, 0),
        )));
    (null == e.duration &&
      (e.duration = businessDaysBetween(e.start, e.finish) + 1),
      (e.earlyStart = e.start),
      (e.earlyFinish = e.finish),
      0 === e.duration && (e.isMilestone = !0));
  });
  const n = e.reduce(
      (e, t) => (t.finish > e ? t.finish : e),
      e[0].finish,
    ),
    s = {};
  (e.forEach((e) =>
    e.predecessorIds.forEach((t) => {
      (s[t] = s[t] || []).push(e.id);
    }),
  ),
    [...a].reverse().forEach((e) => {
      const a = s[e.id] || [];
      let o = n;
      (a.length &&
        ((o = Math.min(
          ...a.map((e) => {
            const a = t[e];
            return a.lateStart
              ? addBusinessDays(a.lateStart, -1).getTime()
              : a.finish.getTime();
          }),
        )),
        (o = new Date(o))),
        // Terminal activities must use the shared project finish,
        // otherwise every terminal activity has zero float.
        (e.lateFinish = a.length ? o : n),
        (e.lateStart = addBusinessDays(e.lateFinish, -(e.duration - 1))),
        (e.float = businessDaysBetween(e.earlyStart, e.lateStart)),
        (e.critical = e.float <= 0));
    }));
}
function topoOrder(e, t) {
  const a = new Set(),
    n = [];
  return (
    e.forEach(function e(s) {
      a.has(s.id) ||
        (a.add(s.id),
        s.predecessorIds.forEach((a) => t[a] && e(t[a])),
        n.push(s));
    }),
    n
  );
}
// Reuse hierarchy traversal results within a structure/render cycle.
// A fresh cache is created whenever the programme model is rebuilt.
let viewLeavesCache = new WeakMap();
function collectLeaves(node) {
  const hit = viewLeavesCache.get(node);
  if (hit) return hit;
  const leaves = node.children.length
    ? node.children.flatMap(collectLeaves)
    : [node];
  viewLeavesCache.set(node, leaves);
  return leaves;
}
let viewMatchCache = new WeakMap();
function branchMatchesFilter(node) {
  if (viewMatchCache.has(node)) return viewMatchCache.get(node);
  const matching = node.children.length
    ? node.children.some(branchMatchesFilter)
    : taskMatchesFilter(node) && uxLeafMatchesSearch(node);
  viewMatchCache.set(node, matching);
  return matching;
}
function rollup(e) {
  const t = new Date(Math.min(...e.map((e) => e.start.getTime()))),
    a = new Date(Math.max(...e.map((e) => e.finish.getTime()))),
    n = e.reduce((e, t) => e + (t.duration || 1), 0),
    s =
      e.reduce((e, t) => e + (t.percent || 0) * (t.duration || 1), 0) /
      (n || 1),
    o = businessDaysBetween(t, a) + 1;
  return { start: t, finish: a, percent: Math.round(s), duration: o };
}
function buildScheduleAndRows(skipSchedule = false) {
  viewLeavesCache = new WeakMap();
  viewMatchCache = new WeakMap();
  const e = Object.values(state.byId).filter((e) => !e.parentId),
    t = skipSchedule ? state.tasks : e.flatMap(collectLeaves);

  if (!skipSchedule) {
    computeSchedule(t);
    state.tasks = t;
  }
  const a = {},
    n = [];
  (e.forEach((e) => {
    const t = e.resolvedGroup || "Ungrouped";
    (a[t] || ((a[t] = []), n.push(t)), a[t].push(e));
  }),
    n.forEach((e) => sortByIndex(a[e])));
  const s = n.filter((e) => !state.allGroupTitles.includes(e));
  if (s.length) {
    s.forEach((e) => state.allGroupTitles.push(e));
    const e = state.groupPref,
      t = state.allGroupTitles.find(
        (e) => e.trim().toLowerCase() === DEFAULT_GROUP_NAME,
      );
    (s.forEach((a) => {
      e && "all" === e.mode
        ? state.selectedGroups.add(a)
        : e && "some" === e.mode
          ? (e.groups || []).includes(a) && state.selectedGroups.add(a)
          : (t && a !== t) || state.selectedGroups.add(a);
    }),
      state.allGroupTitles.some((e) => state.selectedGroups.has(e)) ||
        state.allGroupTitles.forEach((e) => state.selectedGroups.add(e)));
  }
  // Always display the Plan group.
  state.selectedGroups = new Set(
    state.allGroupTitles.filter(
      (name) => name.trim().toLowerCase() === DEFAULT_GROUP_NAME,
    ),
  );

  const o = (e) => {
    state.rows = [];
    let t = 0;
    n.forEach((n) => {
      if ((t++, !state.selectedGroups.has(n))) return;
      const s = e ? sortProgrammeSiblings(a[n], state.sortMode) : a[n],
        o = s.flatMap(collectLeaves);
      if (
        !o.some(
          (leaf) => taskMatchesFilter(leaf) && uxLeafMatchesSearch(leaf),
        )
      )
        return;
      const r = rollup(o),
        i = GROUP_COLORS[(t - 1) % GROUP_COLORS.length],
        l = "group:" + n;
      (state.rows.push({
        type: "group",
        key: l,
        depth: 0,
        wbs: String(t),
        name: n,
        color: i,
        groupKey: l,
        ...r,
      }),
        state.collapsed.has(l) || assignRows(s, String(t), 1, l, i, e));
    });
  };
  o(!1);
  const r = t.flatMap((e) => [e.start, e.finish]);
  if (
    (state.rows.forEach((e, t) => {
      ((e.rowNum = t + 1),
        "leaf" === e.type
          ? (e.task.rowNum = e.rowNum)
          : "summary" === e.type &&
            (state.byId[e.nodeId].rowNum = e.rowNum));
    }),
    "programme" !== state.sortMode)
  ) {
    const e = {};
    (state.rows.forEach((t) => {
      e[t.key] = t.rowNum;
    }),
      o(!0),
      state.rows.forEach((t) => {
        t.rowNum = e[t.key];
      }));
  }
  ((state.fullMinDate = new Date(Math.min(...r.map((e) => e.getTime())))),
    (state.fullMaxDate = new Date(
      Math.max(...r.map((e) => e.getTime())),
    )));
  const i = document.getElementById("programmeRangeDisplay");
  i &&
    ((document.getElementById("programmeRangeText").textContent =
      `${fmtDate(state.fullMinDate)} – ${fmtDate(state.fullMaxDate)}`),
    (i.style.display = "flex"));
}
function activeRows() {
  return state.rows;
}
function activeMinDate() {
  return "markup" === state.activeView && state.markupMinDate
    ? state.markupMinDate
    : state.fullMinDate;
}
function activeMaxDate() {
  return "markup" === state.activeView && state.markupMaxDate
    ? state.markupMaxDate
    : state.fullMaxDate;
}
// Classify each leaf by its nearest department ancestor, not by the
// package title. This allows Area/Scope and Department to be combined.
function taskDepartment(node) {
  let cursor = node;
  const visited = new Set();
  while (cursor && !visited.has(String(cursor.id))) {
    visited.add(String(cursor.id));
    const name = String(cursor.name || "").trim();
    if (/^(?:design)(?:\s+department)?$/i.test(name)) return "design";
    if (/^(?:commercial|procurement)(?:\s+department)?$/i.test(name))
      return "commercial";
    if (
      /^(?:install|installation|installations|site installation|site install)(?:\s+department)?$/i.test(
        name,
      )
    )
      return "installation";
    cursor = cursor.parentId ? state.byId[cursor.parentId] : null;
  }
  return "other";
}
function taskMatchesFilter(e) {
  const t = state.taskFilter;

  if (
    (!t.showCompleted && e.percent >= 100) ||
    (!t.showIncomplete && e.percent < 100) ||
    (t.dateFrom && e.finish < t.dateFrom) ||
    (t.dateTo && e.start > t.dateTo)
  ) {
    return false;
  }

  // Shared Area/Scope selection: use leaf IDs from the real programme
  // hierarchy. This applies identically in Gantt and Marked-up views.
  return (
    (t.scopeRoots === null || t.scopeRoots.has(String(e.id))) &&
    (t.departments === null || t.departments.has(taskDepartment(e)))
  );
}
const DEFAULT_GROUP_NAME = "plan";
function areaOf(e) {
  const t = String(e || ""),
    a = t.search(/[-–—]/);
  return (a > 0 ? t.slice(0, a) : t).trim();
}
// Reuse one natural-order comparator across hierarchy sorting.
// Avoid constructing a new collator for every comparison on large plans.
const programmeSortCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
function sortRootsByArea(e) {
  return e
    .map((e, t) => ({ n: e, k: t, a: areaOf(e.name) }))
    .sort((e, t) => programmeSortCollator.compare(e.a, t.a) || e.k - t.k)
    .map((e) => e.n);
}
// Presentation-only ordering: never changes tree links or stored tasks.
function sortProgrammeSiblings(nodes, mode) {
  if (!mode || mode === "programme" || nodes.length < 2) return nodes;
  if (mode === "area") return sortRootsByArea(nodes);
  const keyFor = (node) => {
    if (mode === "name") return String(node.name || "");
    const leaves = collectLeaves(node);
    if (mode === "start" || mode === "finish") {
      let value = mode === "start" ? Infinity : -Infinity;
      for (const leaf of leaves) {
        const timestamp = leaf[mode]?.getTime();
        if (!Number.isFinite(timestamp)) continue;
        value =
          mode === "start"
            ? Math.min(value, timestamp)
            : Math.max(value, timestamp);
      }
      return Number.isFinite(value) ? value : Infinity;
    }
    if (mode === "progress") {
      let weight = 0,
        total = 0;
      for (const leaf of leaves) {
        const d = leaf.duration || 1;
        weight += d;
        total += (leaf.percent || 0) * d;
      }
      return total / (weight || 1);
    }
    if (mode === "delay") {
      let total = 0;
      for (const leaf of leaves) total += leaf.duration || 0;
      return total;
    }
    return 0;
  };
  return nodes
    .map((node, index) => ({ node, index, key: keyFor(node) }))
    .sort((a, b) => {
      const diff =
        mode === "name"
          ? programmeSortCollator.compare(a.key, b.key)
          : mode === "delay"
            ? b.key - a.key
            : a.key - b.key;
      return (Number.isNaN(diff) ? 0 : diff) || a.index - b.index;
    })
    .map(({ node }) => node);
}
function assignRows(e, t, a, n, s, o) {
  e.forEach((e, r) => {
    const i = o && e.wbs ? e.wbs : t + "." + (r + 1);
    ((e.wbs = i), (e.color = s), (e.groupKey = n));
    const l = collectLeaves(e);
    if (branchMatchesFilter(e))
      if (e.children.length) {
        const t = rollup(l),
          r = "node:" + e.id;
        (state.rows.push({
          type: "summary",
          key: r,
          depth: a,
          wbs: i,
          name: e.name,
          color: s,
          groupKey: n,
          nodeId: e.id,
          ...t,
        }),
          state.collapsed.has(r) ||
            assignRows(
              o
                ? sortProgrammeSiblings(e.children, state.sortMode)
                : e.children,
              i,
              a + 1,
              n,
              s,
              o,
            ));
      } else
        state.rows.push({
          type: "leaf",
          key: "leaf:" + e.id,
          depth: a,
          task: e,
          color: s,
          groupKey: n,
        });
  });
}
function fmtDate(e) {
  return e
    ? `${String(e.getDate()).padStart(2, "0")}/${String(e.getMonth() + 1).padStart(2, "0")}/${String(e.getFullYear()).slice(-2)}`
    : "";
}
function escapeHtml(e) {
  return String(e).replace(
    /[&<>"']/g,
    (e) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[e],
  );
}
function colWidth(e, t) {
  return state.columnWidths[e] || t;
}
function thTag(e, t, a, n) {
  return `<th data-colkey="${e}" draggable="true" class="col-header-draggable" style="width:${colWidth(e, t)}px;position:relative;cursor:grab;" ${n || ""}>${a}<span class="col-resize-handle" data-colkey="${e}" draggable="false"></span></th>`;
}
function computeColumnPermutation(e) {
  const t = [...e.children].map((e, t) => ({
      i: t,
      key: e.dataset.colkey || null,
    })),
    a = t.filter((e) => e.key);
  if (!a.length) return null;
  const n = new Set(a.map((e) => e.key));
  let s = state.columnOrder.filter((e) => n.has(e));
  a.forEach((e) => {
    s.includes(e.key) || s.push(e.key);
  });
  const o = {};
  a.forEach((e) => {
    o[e.key] = e.i;
  });
  let r = 0;
  return t.map((e) => (e.key ? o[s[r++]] : e.i));
}
function applyColumnOrder() {
  const e = document.getElementById("gridTable");
  if (!e) return;
  const t = e.querySelector("thead tr");
  if (!t) return;
  const a = computeColumnPermutation(t);
  // Most views use their natural column order: do not detach thousands
  // of table cells when no rearrangement is necessary.
  if (!a || a.every((sourceIndex, index) => sourceIndex === index))
    return;
  function n(e) {
    const t = [...e.children];
    if (t.length !== a.length) return;
    const n = document.createDocumentFragment();
    (a.forEach((e) => n.appendChild(t[e])), e.appendChild(n));
  }
  a && (n(t), document.querySelectorAll("#gridBody tr").forEach(n));
}
let colDragSourceKey = null;
// Window large task tables so filtering/sorting does not create thousands
// of off-screen DOM elements. Programme rows and SVG coordinates remain
// complete and the original scroll height is retained with spacers.
const UX_ROW_PX = 31;
const UX_WINDOW_LIMIT = 160;
const UX_WINDOW_PAD = 24;
let uxVirtualFrame = 0;
function uxWindowFor(rows, top = 0, viewportHeight = 680) {
  const count = rows.length;
  if (count <= UX_WINDOW_LIMIT)
    return { start: 0, end: count, count, virtual: false };
  const first = Math.max(0, Math.floor(top / UX_ROW_PX));
  return {
    start: Math.max(0, first - UX_WINDOW_PAD),
    end: Math.min(
      count,
      first + Math.ceil(viewportHeight / UX_ROW_PX) + UX_WINDOW_PAD,
    ),
    count,
    virtual: true,
  };
}
function uxSpacer(height, columns) {
  if (height <= 0) return "";
  return `<tr class="ux-virtual-spacer" aria-hidden="true" style="height:${height}px"><td colspan="${columns}" style="height:${height}px!important;padding:0!important;border:0!important;"></td></tr>`;
}
function uxVirtualRowsUpdate() {
  const grid = document.getElementById("gridPaneEl");
  if (!grid) return;
  const rows =
    state.activeView === "markup" ? state.markupRows : activeRows();
  if (!rows) return;
  const next = uxWindowFor(rows, grid.scrollTop, grid.clientHeight);
  const prev = state.uxWindow;
  if (
    prev &&
    next.start === prev.start &&
    next.end === prev.end &&
    next.count === prev.count
  )
    return;
  // Use the overscan buffer while scrolling instead of rebuilding
  // the table and SVG for every single row of movement.
  if (prev?.virtual && next.virtual && prev.count === next.count) {
    const firstVisible = Math.floor(grid.scrollTop / UX_ROW_PX);
    const lastVisible = Math.ceil(
      (grid.scrollTop + grid.clientHeight) / UX_ROW_PX,
    );
    const margin = 8;
    if (
      (prev.start === 0 || firstVisible >= prev.start + margin) &&
      (prev.end === prev.count || lastVisible <= prev.end - margin)
    )
      return;
  }
  state.uxWindow = next;
  if (state.activeView === "markup")
    renderMarkupGridRows(state.markupInfo || {});
  else {
    renderGrid();
    renderGanttBody();
  }
  uxSyncSelection();
}
function uxScheduleVirtualRows() {
  if (uxVirtualFrame) return;
  uxVirtualFrame = requestAnimationFrame(() => {
    uxVirtualFrame = 0;
    uxVirtualRowsUpdate();
  });
}
function render() {
  const behindFilterButton = document.getElementById("mkOnlyBehindBtn");
  if (behindFilterButton)
    behindFilterButton.style.display =
      state.activeView === "markup" ? "" : "none";
  syncHierarchyToggleButton();
  const e = document.getElementById("revisionBanner");
  if (e)
    if (isReadOnly()) {
      const t = state.revisions[state.viewingRevision];
      ((document.getElementById("revisionBannerText").textContent =
        `Viewing ${t.label} — captured ${new Date(t.timestamp).toLocaleString()}. Read-only.`),
        (e.style.display = "flex"));
    } else e.style.display = "none";
  if (
    (updateLegendForView(),
    "markup" !== state.activeView &&
      state.mkCommentTaskId &&
      mkCloseComments(),
    "markup" === state.activeView)
  )
    return (renderMarkup(), uxSyncSelection(), void updateRibbonState());
  const t = document.getElementById("workspace"),
    a = document.getElementById("gridPaneEl"),
    n = document.getElementById("ganttPane"),
    s = {
      gridTop: a ? a.scrollTop : 0,
      gridLeft: a ? a.scrollLeft : 0,
      ganttTop: n ? n.scrollTop : 0,
      ganttLeft: n ? n.scrollLeft : 0,
    };
  state.uxWindow = uxWindowFor(
    state.rows,
    s.gridTop,
    a?.clientHeight ||
      document.getElementById("workspace")?.clientHeight ||
      680,
  );
  ((t.innerHTML = `\n    <div class="grid-pane gantt-grid-pane" id="gridPaneEl" style="width:${state.gridPaneWidth || 520}px;">\n      <table class="grid" id="gridTable">\n        <thead><tr>\n          <th style="width:20px"></th>\n          ${thTag("id", 36, "ID")}${thTag("wbs", 58, "WBS")}${isColVisible("msid") ? thTag("msid", 80, "MS Project ID") : ""}\n          ${thTag("name", 290, "Task Name")}${isColVisible("duration") ? thTag("duration", 56, "Dur") : ""}\n          ${isColVisible("start") ? thTag("start", 82, "Start") : ""}${isColVisible("finish") ? thTag("finish", 82, "Finish") : ""}${isColVisible("predecessors") ? thTag("predecessors", 96, "Predecessors") : ""}\n          ${isColVisible("successors") ? thTag("successors", 96, "Successors") : ""}\n          ${isColVisible("resource") ? thTag("resource", 100, "Resource") : ""}${isColVisible("percent") ? thTag("percent", 56, "% Cmp") : ""}\n          ${state.statusColumns
          .filter((e) => isColVisible(e.id))
          .map((e) => thTag("status_" + e.id, 110, escapeHtml(e.title)))
          .join(
            "",
          )}\n          ${isColVisible("updates") ? '<th style="width:30px">💬</th>' : ""}<th style="width:18px"></th>\n        </tr></thead>\n        <tbody id="gridBody"></tbody>\n      </table>\n    </div>\n    ${'\n    <div class="pane-resizer" id="paneResizer" role="separator" tabindex="0" aria-label="Resize task grid and Gantt chart" aria-orientation="vertical" title="Drag or use Left/Right arrows to resize · double-click to reset"></div>\n    <div class="gantt-pane" id="ganttPane">\n      <div class="gantt-header" id="ganttHeader"></div>\n      <div class="gantt-body" id="ganttBody"></div>\n    </div>'}`),
    renderGrid(),
    measureRowOffsets(),
    renderGanttHeader(),
    syncHeaderHeights(),
    renderGanttBody());
  const gridPane = document.getElementById("gridPaneEl"),
    ganttPane = document.getElementById("ganttPane");
  let syncingScroll = !1;
  (gridPane.addEventListener("scroll", () => {
    syncingScroll ||
      ((syncingScroll = !0),
      (ganttPane.scrollTop = gridPane.scrollTop),
      (syncingScroll = !1));
    uxScheduleVirtualRows();
  }),
    ganttPane.addEventListener("scroll", () => {
      syncingScroll ||
        ((syncingScroll = !0),
        (gridPane.scrollTop = ganttPane.scrollTop),
        (syncingScroll = !1));
      uxScheduleVirtualRows();
    }),
    (gridPane.scrollTop = s.gridTop),
    (gridPane.scrollLeft = s.gridLeft),
    (ganttPane.scrollTop = gridPane.scrollTop),
    (ganttPane.scrollLeft = s.ganttLeft));
  uxSyncSelection();
  updateRibbonState();
}
function syncHeaderHeights() {
  const e = document.querySelector("#gridTable thead tr"),
    t = document.getElementById("ganttHeader");
  if (!e || !t) return;
  ((e.style.height = ""), (t.style.height = ""));
  // offsetHeight is in layout pixels; getBoundingClientRect() is zoom-scaled.
  const a = e.offsetHeight,
    n = t.offsetHeight,
    s = Math.max(a, n);
  ((e.style.height = s + "px"), (t.style.height = s + "px"));
}
function measureRowOffsets() {
  // Table rows have a uniform CSS height. Read it once instead of
  // touching layout for every activity (which can block on large boards).
  // Keep coordinates unscaled to match the Gantt SVG at any zoom.
  const count =
    state.activeView === "markup"
      ? (state.markupRows || []).length
      : activeRows().length;
  const rowHeight = UX_ROW_PX;
  state.rowOffsets = Array.from({ length: count }, (_, index) => ({
    top: index * rowHeight,
    height: rowHeight,
  }));
  state.totalRowsHeight = count * rowHeight;
}
function renderGrid() {
  const e = document.getElementById("gridBody");

  // Build successor lookup once per render
  const successorsById = new Map();

  for (const node of Object.values(state.byId)) {
    for (const predecessorId of node.predecessorIds || []) {
      const key = String(predecessorId);

      if (!successorsById.has(key)) {
        successorsById.set(key, []);
      }

      successorsById.get(key).push(node);
    }
  }
  const visibleStatusColumns = state.statusColumns.filter((column) =>
    isColVisible(column.id),
  );

  const rows = activeRows();
  const win = state.uxWindow || uxWindowFor(rows);
  const colCount = document.querySelectorAll(
    "#gridTable thead th",
  ).length;
  e.innerHTML =
    uxSpacer(win.start * UX_ROW_PX, colCount) +
    rows
      .slice(win.start, win.end)
      .map((e) => {
        const t = 14 * e.depth,
          a =
            state.selected && state.selected.key === e.key
              ? " selected"
              : "";
        if ("group" === e.type || "summary" === e.type) {
          const n = state.collapsed.has(e.key);
          return `<tr class="summary-row${a}" data-rowkey="${e.key}" style="background:${e.color}">\n        <td>${"summary" === e.type ? `<div class="cellwrap drag-handle" draggable="true" data-task-id="${e.nodeId}">⠿</div>` : ""}</td>\n        <td class="col-wbs"><div class="cellwrap">${e.rowNum || ""}</div></td>\n        <td class="col-wbs"><div class="cellwrap">${e.wbs}</div></td>\n        ${isColVisible("msid") ? `<td class="col-wbs"><div class="cellwrap">${escapeHtml(("summary" === e.type && (state.byId[e.nodeId] || {}).msProjectId) || "")}</div></td>` : ""}\n        <td><div class="cellwrap" style="padding-left:${t}px"><span class="triangle" data-toggle="${e.key}">${n ? "▸" : "▾"}</span>${escapeHtml(e.name)}</div></td>\n        ${isColVisible("duration") ? `<td class="col-dur"><div class="cellwrap">${e.duration}d</div></td>` : ""}\n        ${isColVisible("start") ? `<td><div class="cellwrap">${fmtDate(e.start)}</div></td>` : ""}\n        ${isColVisible("finish") ? `<td><div class="cellwrap">${fmtDate(e.finish)}</div></td>` : ""}\n        ${isColVisible("predecessors") ? '<td><div class="cellwrap"></div></td>' : ""}\n        ${isColVisible("successors") ? '<td><div class="cellwrap"></div></td>' : ""}\n        ${isColVisible("resource") ? '<td><div class="cellwrap"></div></td>' : ""}\n        ${isColVisible("percent") ? `<td class="col-pct"><div class="cellwrap">${e.percent}%</div></td>` : ""}\n        ${visibleStatusColumns
                  .map(() => "<td></td>")
                  .join(
                    "",
                  )}\n        ${isColVisible("updates") ? "<td></td>" : ""}<td></td>\n      </tr>`;
        }
        const n = e.task,
          s = n.predecessorIds
            .map((e) => {
              const t = state.byId[e],
                a = t ? t.rowNum : e,
                s = getDependencyMeta(e, n.id);
              return (
                a +
                (("FS" !== s.type ? s.type : "") +
                  (s.lag > 0
                    ? "+" + s.lag + "d"
                    : s.lag < 0
                      ? s.lag + "d"
                      : ""))
              );
            })
            .join(", "),
          o = (successorsById.get(String(n.id)) || [])
            .map((e) => e.rowNum)
            .join(", ");
        return `<tr class="task-row${a}" data-rowkey="${e.key}" data-id="${n.id}" style="background:${e.color}55">\n      <td><div class="cellwrap drag-handle" draggable="true" data-task-id="${n.id}">⠿</div></td>\n      <td class="col-wbs"><div class="cellwrap">${n.rowNum}</div></td>\n      <td class="col-wbs"><div class="cellwrap">${n.wbs}</div></td>\n      ${isColVisible("msid") ? `<td class="col-wbs"><div class="cellwrap">${escapeHtml(n.msProjectId || "")}</div></td>` : ""}\n      <td class="cell-editable" data-field="name"><div class="cellwrap" style="padding-left:${t}px" contenteditable="true">${escapeHtml(n.name)}</div></td>\n      ${isColVisible("duration") ? `<td class="col-dur cell-editable" data-field="duration"><div class="cellwrap" contenteditable="true">${n.duration}d</div></td>` : ""}\n      ${isColVisible("start") ? `<td class="date-cell" data-field="start"><div class="cellwrap"><span class="date-text" contenteditable="true">${fmtDate(n.start)}</span><span class="date-picker-icon" data-field="start" title="Open calendar">📅</span></div></td>` : ""}\n      ${isColVisible("finish") ? `<td class="date-cell" data-field="finish"><div class="cellwrap"><span class="date-text" contenteditable="true">${fmtDate(n.finish)}</span><span class="date-picker-icon" data-field="finish" title="Open calendar">📅</span></div></td>` : ""}\n      ${isColVisible("predecessors") ? `<td class="predecessor-cell" data-field="predecessors"><div class="cellwrap">${escapeHtml(s)}</div></td>` : ""}\n      ${isColVisible("successors") ? `<td><div class="cellwrap" style="color:var(--text-dim)">${escapeHtml(o)}</div></td>` : ""}\n      ${isColVisible("resource") ? `<td class="resource-cell" data-field="resource"><div class="cellwrap">${escapeHtml(n.resource)}</div></td>` : ""}\n      ${isColVisible("percent") ? `<td class="col-pct cell-editable" data-field="percent"><div class="cellwrap" contenteditable="true">${n.percent}%</div></td>` : ""}\n      ${visibleStatusColumns
                .map((e) => {
                  const t = n.statusValues[e.id] || "",
                    a = e.options.find((e) => e.value === t);
                  return `<td class="status-cell" data-colid="${e.id}"><div class="cellwrap"><span class="status-pill${t ? "" : " empty"}" style="background:${t ? (a ? a.color : "#c4c4c4") : ""}">${escapeHtml(t || "—")}</span></div></td>`;
                })
                .join(
                  "",
                )}\n      ${isColVisible("updates") ? '<td class="updates-cell" data-field="updates"><div class="cellwrap">💬</div></td>' : ""}\n      <td><div class="cellwrap"><span class="syncdot ${n._sync}"></span></div></td>\n    </tr>`;
      })
      .join("") +
    uxSpacer((rows.length - win.end) * UX_ROW_PX, colCount);
  // Event delegation replaces thousands of listeners on individual rows.
  if (!e.dataset.uxDelegated) {
    e.dataset.uxDelegated = "1";
    e.addEventListener("click", (event) => {
      const target = event.target;
      const triangle = target.closest(".triangle[data-toggle]");
      if (triangle) {
        event.stopPropagation();
        const key = triangle.dataset.toggle;
        state.collapsed.has(key)
          ? state.collapsed.delete(key)
          : state.collapsed.add(key);
        requestStructureRender();
        return;
      }
      const dateIcon = target.closest(".date-picker-icon");
      if (dateIcon) {
        event.stopPropagation();
        openDatePickerForCell(dateIcon.closest("td"));
        return;
      }
      const cell = target.closest("td");
      if (!cell) return;
      if (cell.matches("td.resource-cell")) {
        openResourcePickerForCell(cell);
        return;
      }
      if (cell.matches("td.predecessor-cell")) {
        openPredecessorPickerForCell(cell);
        return;
      }
      if (cell.matches("td.updates-cell")) {
        openUpdatesPickerForCell(cell);
        return;
      }
      if (cell.matches("td.status-cell")) {
        openStatusPickerForCell(cell);
        return;
      }
      if (cell.matches("td.date-cell") || target.isContentEditable)
        return;
      const row = target.closest("tr[data-rowkey]");
      if (row) selectRow(row.dataset.rowkey);
    });
    e.addEventListener("focusin", (event) => {
      const cell = event.target.closest("td.cell-editable, td.date-cell");
      if (cell && event.target.matches('[contenteditable="true"]')) {
        const row = cell.closest("tr[data-rowkey]");
        if (row) selectRow(row.dataset.rowkey, false);

        cell.classList.add("editing");
        event.target.dataset.orig = event.target.innerText;
      }
    });
    e.addEventListener("focusout", (event) => {
      const cell = event.target.closest("td.cell-editable, td.date-cell");
      if (cell && event.target.matches('[contenteditable="true"]')) {
        cell.classList.remove("editing");
        const orig = event.target.dataset.orig;
        delete event.target.dataset.orig;
        // Only commit real edits: focusing and leaving changes nothing.
        if (orig != null && orig.trim() === event.target.innerText.trim())
          return;
        commitCell(cell);
      }
    });
    e.addEventListener("keydown", (event) => {
      if (!event.target.matches('[contenteditable="true"]')) return;
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        event.target.blur();
      } else if (event.key === "Escape") {
        // Undo the edit in progress, then leave the cell.
        event.preventDefault();
        if (event.target.dataset.orig != null)
          event.target.innerText = event.target.dataset.orig;
        event.target.blur();
      }
    });
    e.addEventListener("mousedown", (event) => {
      const cell = event.target.closest("td.cell-editable");
      if (!cell) return;
      event.stopPropagation();
      const editable = cell.querySelector("[contenteditable]");
      if (editable && document.activeElement !== editable)
        editable.focus();
    });
  }
  applyColumnOrder();
  updateRibbonState();
}
function selectRow(e, openPanel = true) {
  const visibleRows =
    state.activeView === "markup"
      ? state.markupRows || state.rows
      : activeRows();
  const t = visibleRows.find((t) => t.key === e);
  if (!t) return;

  const a =
    t.type === "leaf"
      ? t.task.id
      : t.type === "summary"
        ? t.nodeId
        : null;

  state.selected = {
    key: e,
    nodeId: a,
    groupKey: t.groupKey,
    depth: t.depth,
  };

  document
    .querySelectorAll("#gridBody tr.selected")
    .forEach((row) => row.classList.remove("selected"));

  const selectedRow = Array.from(
    document.querySelectorAll("#gridBody tr[data-rowkey]"),
  ).find((row) => row.dataset.rowkey === e);

  if (selectedRow) {
    selectedRow.classList.add("selected");
  }

  uxSyncSelection();

  if (openPanel) {
    if (a && state.byId[a]) uxOpenTaskPanel(a);
    else uxCloseTaskPanel();
  } else {
    uxTaskPanelReturnFocus = null;
    uxCloseTaskPanel();
  }

  updateRibbonState();
}
function updateRibbonState() {
  const t = document.getElementById("importBtn");
  t && (t.disabled = isReadOnly());
  const a = document.getElementById("takeSnapshotBtn");
  a && (a.disabled = isReadOnly());
  const n = document.getElementById("saveBtn");
  n && (n.disabled = isReadOnly() || 0 === pendingChangeCount());
  const s = document.getElementById("refreshBtn");
  (s && (s.disabled = isReadOnly()),
    document
      .querySelectorAll('.viewrail .vitem[data-view="markup"]')
      .forEach((e) => e.classList.toggle("disabled", isReadOnly())));
}
function serializeRowForSnapshot(e) {
  if ("leaf" !== e.type)
    return {
      type: e.type,
      depth: e.depth,
      wbs: e.wbs,
      rowNum: e.rowNum,
      name: e.name,
      color: e.color,
      groupKey: e.groupKey,
      start: localISO(e.start),
      finish: localISO(e.finish),
      percent: e.percent,
      duration: e.duration,
    };
  const t = e.task;
  return {
    type: "leaf",
    depth: e.depth,
    color: e.color,
    groupKey: e.groupKey,
    task: {
      id: t.rowNum,
      wbs: t.wbs,
      rowNum: t.rowNum,
      name: t.name,
      start: t.start ? localISO(t.start) : null,
      finish: t.finish ? localISO(t.finish) : null,
      duration: t.duration,
      resource: t.resource,
      percent: t.percent,
      isMilestone: t.isMilestone,
      critical: t.critical,
      baselineStart: t.baselineStart ? localISO(t.baselineStart) : null,
      baselineFinish: t.baselineFinish
        ? localISO(t.baselineFinish)
        : null,
      predecessorRowNums: t.predecessorIds
        .map((e) => (state.byId[e] || {}).rowNum)
        .filter(Boolean),
    },
  };
}
async function takeSnapshot() {
  if (!state.boardId || 0 === Object.keys(state.byId).length)
    return void toast("Nothing to snapshot yet.", !0);
  const e = "Rev." + (state.revisions.length + 1),
    t = state.rows.map(serializeRowForSnapshot);
  state.revisions.push({
    label: e,
    timestamp: new Date().toISOString(),
    rows: t,
  });
  try {
    (await monday.storage.instance.setItem(
      `revisions_${state.boardId}`,
      JSON.stringify(state.revisions),
    ),
      populateRevisionSelect());
    const a = pendingChangeCount();
    (a > 0 && (await performSave()),
      toast(
        `Saved ${e} (${t.filter((e) => "leaf" === e.type).length} tasks)${a > 0 ? " and saved all pending changes." : "."}`,
      ));
  } catch (e) {
    (state.revisions.pop(),
      toast(
        "Couldn't save snapshot — storage limit likely reached. Consider this a heads-up to prune old revisions.",
        !0,
      ));
  }
}
function populateRevisionSelect() {
  const e = document.getElementById("revisionSelect");
  e &&
    ((e.innerHTML =
      '<option value="">Live</option>' +
      state.revisions
        .map(
          (e, t) =>
            `<option value="${t}">${escapeHtml(e.label)} — ${new Date(e.timestamp).toLocaleDateString()}</option>`,
        )
        .join("")),
    (e.value =
      null != state.viewingRevision
        ? String(state.viewingRevision)
        : ""));
}
function enterRevisionView(e) {
  state.liveSnapshot ||
    (state.liveSnapshot = {
      byId: state.byId,
      rows: state.rows,
      tasks: state.tasks,
      fullMinDate: state.fullMinDate,
      fullMaxDate: state.fullMaxDate,
    });
  const t = {};
  e.rows.forEach((e) => {
    if ("leaf" !== e.type) return;
    const a = e.task;
    t[String(a.id)] = {
      id: String(a.id),
      wbs: a.wbs,
      rowNum: a.rowNum,
      name: a.name,
      start: a.start ? new Date(a.start + "T00:00:00") : null,
      finish: a.finish ? new Date(a.finish + "T00:00:00") : null,
      duration: a.duration,
      resource: a.resource,
      percent: a.percent,
      isMilestone: a.isMilestone,
      critical: a.critical,
      baselineStart: a.baselineStart
        ? new Date(a.baselineStart + "T00:00:00")
        : null,
      baselineFinish: a.baselineFinish
        ? new Date(a.baselineFinish + "T00:00:00")
        : null,
      predecessorIds: (a.predecessorRowNums || []).map(String),
      statusValues: {},
      children: [],
      parentId: null,
    };
  });
  const a = e.rows.map((e) =>
      "leaf" === e.type
        ? {
            type: "leaf",
            key: "leaf:" + e.task.id,
            depth: e.depth,
            task: t[String(e.task.id)],
            color: e.color,
            groupKey: e.groupKey,
          }
        : {
            type: e.type,
            key:
              ("group" === e.type ? "group:" : "node:") +
              (e.rowNum || e.wbs),
            depth: e.depth,
            wbs: e.wbs,
            rowNum: e.rowNum,
            name: e.name,
            color: e.color,
            groupKey: e.groupKey,
            nodeId: null,
            start: e.start ? new Date(e.start + "T00:00:00") : new Date(),
            finish: e.finish
              ? new Date(e.finish + "T00:00:00")
              : new Date(),
            percent: e.percent,
            duration: e.duration,
          },
    ),
    n = Object.values(t),
    s = n.flatMap((e) => [e.start, e.finish]).filter(Boolean),
    o = s.length
      ? new Date(Math.min(...s.map((e) => e.getTime())))
      : new Date(),
    r = s.length
      ? new Date(Math.max(...s.map((e) => e.getTime())))
      : new Date();
  ((state.byId = t),
    (state.rows = a),
    (state.tasks = n),
    (state.fullMinDate = o),
    (state.fullMaxDate = r),
    (state.viewingRevision = state.revisions.indexOf(e)),
    (state.activeView = "gantt"),
    (state.selected = null),
    state.collapsed.clear(),
    render());
}
function exitRevisionView() {
  (state.liveSnapshot &&
    ((state.byId = state.liveSnapshot.byId),
    (state.rows = state.liveSnapshot.rows),
    (state.tasks = state.liveSnapshot.tasks),
    (state.fullMinDate = state.liveSnapshot.fullMinDate),
    (state.fullMaxDate = state.liveSnapshot.fullMaxDate),
    (state.liveSnapshot = null)),
    (state.viewingRevision = null),
    populateRevisionSelect(),
    render());
}
async function commitCell(e) {
  if (isReadOnly()) return;
  const t = e.closest("tr").dataset.id;
  if (!t) return;
  const a = e.dataset.field,
    raw = e.querySelector("[contenteditable]").innerText.trim(),
    // Unit suffixes (5d, 40%) apply to numeric fields only, never names.
    n = "name" === a ? raw : raw.replace(/[d%]$/i, "").trim(),
    s = state.byId[t];
  if (!s) return;
  if ("name" === a && !n) return void render();
  let o = !1;
  const u = snapshotDates();
  if ("name" === a && n !== s.name) ((s.name = n), (o = !0));
  if ("duration" === a) {
    const e = parseDurationInput(n);
    if (e == null || n.startsWith("-")) {
      toast("Enter a valid duration, for example 5d or 2w.", !0);
      return void render();
    }
    e !== s.duration && ((s.duration = e), (s.finish = null), (o = !0));
  }
  if ("percent" === a) {
    const e = Number(n);
    if (
      !/^\d+(?:\.\d+)?$/.test(n) ||
      !Number.isFinite(e) ||
      e < 0 ||
      e > 100
    ) {
      toast("Enter a valid percentage between 0 and 100.", !0);
      return void render();
    }
    e !== s.percent && ((s.percent = e), (o = !0));
  }
  if ("start" === a || "finish" === a) {
    const e = parseLooseDate(n);
    if (!e) {
      toast(
        `"${raw}" isn't a valid date. Use dd/mm/yy. Nothing was changed.`,
        !0,
      );
      return void render();
    }
    "start" === a
      ? ((s.start = e), (s.finish = null))
      : ((s.finish = e), (s.duration = null));
    o = !0;
  }
  o &&
    (buildScheduleAndRows(),
    render(),
    "name" !== a && "percent" !== a
      ? ("duration" === a && syncField(s, "duration", String(s.duration)),
        syncAllChangedDates(u))
      : syncField(s, a, n));
}
function parseLooseDate(e) {
  const t = (e || "").trim(),
    a = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(t);
  if (a) {
    let [, e, t, n] = a;
    ((e = parseInt(e, 10)),
      (t = parseInt(t, 10)),
      (n = 2 === n.length ? 2e3 + parseInt(n, 10) : parseInt(n, 10)));
    const s = new Date(n, t - 1, e);
    // Reject dates that roll over (31/02 → 3 Mar).
    return s.getFullYear() === n &&
      s.getMonth() === t - 1 &&
      s.getDate() === e
      ? s
      : null;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!iso) return null;
  const n = new Date(+iso[1], +iso[2] - 1, +iso[3]);
  return n.getMonth() === +iso[2] - 1 && n.getDate() === +iso[3]
    ? n
    : null;
}
function parseDurationInput(e) {
  const t = /^(-?\d+(?:\.\d+)?)\s*(d|w|m)?$/i.exec((e || "").trim());
  if (!t) return null;
  const a = parseFloat(t[1]),
    n = (t[2] || "d").toLowerCase();
  return Math.max(0, Math.round(a * { d: 1, w: 5, m: 20 }[n]));
}
(document
  .getElementById("workspace")
  .addEventListener("dragstart", (e) => {
    const t = e.target.closest("th.col-header-draggable");
    t &&
      ((colDragSourceKey = t.dataset.colkey),
      (e.dataTransfer.effectAllowed = "move"),
      e.dataTransfer.setData("text/plain", colDragSourceKey));
  }),
  document
    .getElementById("workspace")
    .addEventListener("dragover", (e) => {
      if (!colDragSourceKey) return;
      const t = e.target.closest("th.col-header-draggable");
      if (!t) return;
      (e.preventDefault(),
        document
          .querySelectorAll("th.col-drop-before, th.col-drop-after")
          .forEach((e) =>
            e.classList.remove("col-drop-before", "col-drop-after"),
          ));
      const a = t.getBoundingClientRect(),
        n = e.clientX - a.left < a.width / 2;
      t.classList.add(n ? "col-drop-before" : "col-drop-after");
    }),
  document
    .getElementById("workspace")
    .addEventListener("drop", async (e) => {
      const t = e.target.closest("th.col-header-draggable");
      if (
        (document
          .querySelectorAll("th.col-drop-before, th.col-drop-after")
          .forEach((e) =>
            e.classList.remove("col-drop-before", "col-drop-after"),
          ),
        !t || !colDragSourceKey)
      )
        return void (colDragSourceKey = null);
      const a = t.dataset.colkey;
      if (a === colDragSourceKey) return void (colDragSourceKey = null);
      (e.preventDefault(), e.stopPropagation());
      const n = t.getBoundingClientRect(),
        s = e.clientX - n.left < n.width / 2,
        o = [...document.querySelector("#gridTable thead tr").children]
          .map((e) => e.dataset.colkey)
          .filter(Boolean);
      let r = state.columnOrder.filter((e) => o.includes(e));
      (o.forEach((e) => {
        r.includes(e) || r.push(e);
      }),
        (r = r.filter((e) => e !== colDragSourceKey)));
      const i = r.indexOf(a);
      (r.splice(s ? i : i + 1, 0, colDragSourceKey),
        (state.columnOrder = r),
        (colDragSourceKey = null));
      try {
        await monday.storage.instance.setItem(
          `colorder_${state.boardId}`,
          JSON.stringify(state.columnOrder),
        );
      } catch (e) {}
      applyColumnOrder();
    }),
  document
    .getElementById("takeSnapshotBtn")
    .addEventListener("click", takeSnapshot),
  document
    .getElementById("revisionSelect")
    .addEventListener("change", (e) => {
      const t = e.target.value;
      "" !== t
        ? enterRevisionView(state.revisions[Number(t)])
        : exitRevisionView();
    }),
  document
    .getElementById("revisionBackToLiveBtn")
    .addEventListener("click", () => exitRevisionView()),
  document
    .getElementById("saveBtn")
    .addEventListener("click", performSave));
let colResizeState = null;
function onColResizeMove(e) {
  if (!colResizeState) return;
  const t = Math.max(
      24,
      Math.round(
        colResizeState.startWidth + (e.clientX - colResizeState.startX),
      ),
    ),
    a = document.querySelector(`th[data-colkey="${colResizeState.key}"]`);
  a && (a.style.width = t + "px");
}
async function onColResizeEnd(e) {
  if (
    (document.removeEventListener("mousemove", onColResizeMove),
    document.removeEventListener("mouseup", onColResizeEnd),
    document
      .querySelectorAll(".col-resize-handle.resizing")
      .forEach((e) => e.classList.remove("resizing")),
    !colResizeState)
  )
    return;
  const t = Math.max(
    24,
    Math.round(
      colResizeState.startWidth + (e.clientX - colResizeState.startX),
    ),
  );
  ((state.columnWidths[colResizeState.key] = t), (colResizeState = null));
  try {
    await monday.storage.instance.setItem(
      `colwidths_${state.boardId}`,
      JSON.stringify(state.columnWidths),
    );
  } catch (e) {}
  (measureRowOffsets(),
    renderGanttHeader(),
    renderGanttBody(),
    syncHeaderHeights());
}
document
  .getElementById("workspace")
  .addEventListener("mousedown", (e) => {
    const t = e.target.closest(".col-resize-handle");
    if (!t) return;
    e.preventDefault();
    const a = t.closest("th");
    ((colResizeState = {
      key: t.dataset.colkey,
      startX: e.clientX,
      startWidth: a.getBoundingClientRect().width,
    }),
      t.classList.add("resizing"),
      document.addEventListener("mousemove", onColResizeMove),
      document.addEventListener("mouseup", onColResizeEnd));
  });
let openPicker = null,
  pickerOnClose = null;
function closeDatePicker() {
  if (openPicker) {
    if (pickerOnClose) {
      const e = pickerOnClose;
      ((pickerOnClose = null), e());
    }
    (openPicker.remove(),
      (openPicker = null),
      document.removeEventListener("mousedown", onDocClickForPicker, !0));
  }
}
function onDocClickForPicker(e) {
  openPicker && !openPicker.contains(e.target) && closeDatePicker();
}
function openDatePickerForCell(e) {
  if (isReadOnly())
    return void toast("Read-only — viewing a past revision.", !0);
  const t = e.closest("tr").dataset.id,
    a = state.byId[t];
  if (!a) return;
  const n = e.dataset.field;
  openDatePicker(e, "start" === n ? a.start : a.finish, (e) => {
    const r = snapshotDates();
    ("start" === n
      ? ((a.start = e),
        (null != a.duration || (e && a.finish && e > a.finish)) &&
          (a.finish = null))
      : ((a.finish = e),
        (a.duration = null),
        e && a.start && e < a.start && (a.start = null)),
      buildScheduleAndRows(),
      render(),
      "finish" === n && syncField(a, "duration", String(a.duration)),
      syncAllChangedDates(r));
  });
}
function openDatePicker(e, t, a) {
  closeDatePicker();
  const n = e.getBoundingClientRect(),
    s = document.createElement("div");
  ((s.className = "datepicker-popup"),
    (s.style.top = n.bottom + 4 + "px"),
    (s.style.left = Math.min(n.left, window.innerWidth - 232) + "px"),
    document.body.appendChild(s),
    (openPicker = s));
  let o = t ? new Date(t) : new Date(state.fullMinDate || Date.now());
  (o.setDate(1),
    (function e() {
      const n = new Date();
      n.setHours(0, 0, 0, 0);
      const r = o.toLocaleDateString("en-GB", {
          month: "long",
          year: "numeric",
        }),
        i = new Date(o),
        l = (i.getDay() + 6) % 7,
        d = new Date(i);
      d.setDate(d.getDate() - l);
      let c = "";
      for (let e = 0; e < 42; e++) {
        const a = new Date(d);
        (a.setDate(a.getDate() + e),
          (c += `<div class="dp-day${a.getMonth() !== o.getMonth() ? " otherMonth" : ""}${t && a.toDateString() === new Date(t).toDateString() ? " selected" : ""}${a.toDateString() === n.toDateString() ? " today" : ""}" data-date="${a.toISOString().slice(0, 10)}">${a.getDate()}</div>`));
      }
      ((s.innerHTML = `\n      <div class="dp-header"><span class="dp-nav" id="dpPrev">‹</span><span>${r}</span><span class="dp-nav" id="dpNext">›</span></div>\n      <div class="dp-grid">${["M", "T", "W", "T", "F", "S", "S"].map((e) => `<div class="dp-daylabel">${e}</div>`).join("")}${c}</div>\n      <div class="dp-clear" id="dpClear">Clear date</div>`),
        (s.querySelector("#dpPrev").onclick = () => {
          (o.setMonth(o.getMonth() - 1), e());
        }),
        (s.querySelector("#dpNext").onclick = () => {
          (o.setMonth(o.getMonth() + 1), e());
        }),
        (s.querySelector("#dpClear").onclick = () => {
          (closeDatePicker(), a(null));
        }),
        s.querySelectorAll(".dp-day").forEach((e) => {
          e.addEventListener("click", () => {
            (closeDatePicker(),
              a(new Date(e.dataset.date + "T00:00:00")));
          });
        }));
    })(),
    setTimeout(
      () =>
        document.addEventListener("mousedown", onDocClickForPicker, !0),
      0,
    ));
}
function openResourcePickerForCell(e) {
  if (isReadOnly())
    return void toast("Read-only — viewing a past revision.", !0);
  const t = e.closest("tr").dataset.id,
    a = state.byId[t];
  a && openResourcePicker(e, a);
}
function openResourcePicker(e, t) {
  closeDatePicker();
  const a = e.getBoundingClientRect(),
    n = document.createElement("div");
  ((n.className = "datepicker-popup respicker-popup"),
    (n.style.top = a.bottom + 4 + "px"),
    (n.style.left = Math.min(a.left, window.innerWidth - 240) + "px"),
    document.body.appendChild(n),
    (openPicker = n));
  const s = "people" === state.columnMap.resourceType;
  (!(function e(a) {
    const o = (a || "").toLowerCase(),
      r = state.users
        .filter((e) => e.name.toLowerCase().includes(o))
        .slice(0, 30);
    n.innerHTML = `\n      <input type="text" class="rp-search" id="rpSearch" placeholder="Search people…" value="${escapeHtml(a || "")}">\n      <div class="rp-list" style="max-height:180px;overflow:auto;">\n        ${r.length ? r.map((e) => `<div class="rp-item" data-id="${e.id}" data-name="${escapeHtml(e.name)}">${escapeHtml(e.name)}</div>`).join("") : `<div class="rp-empty">${state.users.length ? "No matches" : "Couldn't load people — check the app has the users:read permission"}</div>`}\n      </div>\n      ${s ? "" : `<div class="dp-clear" id="rpCustom">Use "${escapeHtml(a || "")}" as typed</div>`}\n      <div class="dp-clear" id="rpClear">Clear resource</div>`;
    const i = n.querySelector("#rpSearch");
    (i.focus(),
      (i.selectionStart = i.selectionEnd = i.value.length),
      i.addEventListener("input", () => e(i.value)),
      i.addEventListener("keydown", (e) => {
        "Enter" !== e.key ||
          s ||
          (closeDatePicker(),
          selectResource(t, { name: i.value, id: null }));
      }),
      n.querySelectorAll(".rp-item").forEach((e) => {
        e.addEventListener("click", () => {
          (closeDatePicker(),
            selectResource(t, {
              id: e.dataset.id,
              name: e.dataset.name,
            }));
        });
      }));
    const l = n.querySelector("#rpCustom");
    (l &&
      (l.onclick = () => {
        (closeDatePicker(),
          selectResource(t, { name: i.value, id: null }));
      }),
      (n.querySelector("#rpClear").onclick = () => {
        (closeDatePicker(), selectResource(t, null));
      }));
  })(""),
    setTimeout(
      () =>
        document.addEventListener("mousedown", onDocClickForPicker, !0),
      0,
    ));
}
function selectResource(e, t) {
  ((e.resource = t ? t.name : ""),
    (e.resourcePersonId = t ? t.id : null),
    renderGrid(),
    syncResourceField(e));
}
function syncResourceField(e) {
  ((e._sync = "pending"),
    markSyncDot(e.id, "pending"),
    (syncQueue = syncQueue.then(async () => {
      try {
        const t = state.columnMap;
        if (!t.resource)
          return ((e._sync = "ok"), void markSyncDot(e.id, "ok"));
        if ("people" === t.resourceType) {
          const a = e.resourcePersonId
            ? {
                personsAndTeams: [
                  { id: Number(e.resourcePersonId), kind: "person" },
                ],
              }
            : { personsAndTeams: [] };
          await setColumnValues(e.id, { [t.resource]: a });
        } else await setSimpleColumn(e.id, t.resource, e.resource);
        ((e._sync = "staged"), markSyncDot(e.id, "staged"));
      } catch (t) {
        (console.error(t),
          (e._sync = "error"),
          markSyncDot(e.id, "error"),
          toast(
            `Couldn't update resource for "${e.name}": ${t.message}`,
            !0,
          ));
      }
    })));
}
function openPredecessorPickerForCell(e) {
  if (isReadOnly())
    return void toast("Read-only — viewing a past revision.", !0);
  const t = e.closest("tr").dataset.id,
    a = state.byId[t];
  a && openPredecessorPicker(e, a);
}
function openPredecessorPicker(e, t) {
  closeDatePicker();
  const a = e.getBoundingClientRect(),
    n = document.createElement("div");
  ((n.className = "datepicker-popup"),
    (n.style.top = a.bottom + 4 + "px"),
    (n.style.left = Math.min(a.left, window.innerWidth - 270) + "px"),
    (n.style.width = "300px"),
    document.body.appendChild(n),
    (openPicker = n));
  let s = [...t.predecessorIds];
  ((pickerOnClose = () => {
    if (
      s.length === t.predecessorIds.length &&
      !s.some((e, a) => e !== t.predecessorIds[a])
    )
      return;
    ((t.predecessorIds = s),
      buildScheduleAndRows(),
      render(),
      syncField(t, "predecessors", ""));
  }),
    (function e(a) {
      const o = (a || "").toLowerCase(),
        r = new Set(s),
        i = s
          .map((e) => state.byId[e])
          .filter(Boolean)
          .map((e) => {
            const a = getDependencyMeta(e.id, t.id);
            return `<div style="display:flex;align-items:center;gap:4px;padding:3px 0;font-size:11.5px;">\n        <span style="flex:1;">#${e.rowNum} ${escapeHtml(e.name)}</span>\n        <select class="pred-type" data-pred-id="${e.id}" style="font-size:11px;padding:2px;">\n          ${["FS", "SS", "FF", "SF"].map((e) => `<option value="${e}" ${a.type === e ? "selected" : ""}>${e}</option>`).join("")}\n        </select>\n        <input type="text" class="pred-lag" data-pred-id="${e.id}" value="${a.lag > 0 ? "+" + a.lag + "d" : a.lag < 0 ? a.lag + "d" : ""}"\n          placeholder="+0d" style="width:44px;font-size:11px;padding:2px;">\n        <span class="pred-x" data-id="${e.id}" style="cursor:pointer;color:var(--text-dim);font-weight:700;">×</span>\n      </div>`;
          })
          .join(""),
        l = Object.values(state.byId)
          .filter(
            (e) =>
              e.id !== t.id &&
              !r.has(e.id) &&
              e.rowNum &&
              (String(e.rowNum) === o.trim() ||
                e.name.toLowerCase().includes(o)),
          )
          .slice(0, 30);
      n.innerHTML = `\n      <div class="pred-chips">${i || '<span style="color:var(--text-dim);font-size:11px;">No predecessors yet</span>'}</div>\n      <input type="text" class="rp-search" id="predSearch" placeholder="Search by row # or name…" value="${escapeHtml(a || "")}">\n      <div class="rp-list" style="max-height:160px;overflow:auto;">\n        ${l.length ? l.map((e) => `<div class="rp-item" data-id="${e.id}"><b>#${e.rowNum}</b>&nbsp; ${escapeHtml(e.name)}</div>`).join("") : '<div class="rp-empty">No matches</div>'}\n      </div>\n      <div class="dp-clear" id="predDone">Done</div>`;
      const d = n.querySelector("#predSearch");
      (d.focus(),
        (d.selectionStart = d.selectionEnd = d.value.length),
        d.addEventListener("input", () => e(d.value)),
        d.addEventListener("keydown", (e) => {
          "Escape" === e.key && closeDatePicker();
        }),
        n.querySelectorAll(".pred-type").forEach((e) => {
          e.addEventListener("change", () => {
            const a = getDependencyMeta(e.dataset.predId, t.id);
            (setDependencyMeta(e.dataset.predId, t.id, e.value, a.lag),
              buildScheduleAndRows(),
              render());
          });
        }),
        n.querySelectorAll(".pred-lag").forEach((e) => {
          e.addEventListener("change", () => {
            const a = getDependencyMeta(e.dataset.predId, t.id);
            (setDependencyMeta(
              e.dataset.predId,
              t.id,
              a.type,
              parseLag(e.value),
            ),
              buildScheduleAndRows(),
              render());
          });
        }),
        n.querySelectorAll(".rp-item").forEach((t) => {
          t.addEventListener("click", () => {
            (s.push(t.dataset.id), e(d.value));
          });
        }),
        n.querySelectorAll(".pred-x").forEach((t) => {
          t.addEventListener("click", (a) => {
            (a.stopPropagation(),
              (s = s.filter((e) => e !== t.dataset.id)),
              e(d.value));
          });
        }),
        (n.querySelector("#predDone").onclick = () => closeDatePicker()));
    })(""),
    setTimeout(
      () =>
        document.addEventListener("mousedown", onDocClickForPicker, !0),
      0,
    ));
}
function openUpdatesPickerForCell(e) {
  if (isReadOnly())
    return void toast("Read-only — viewing a past revision.", !0);
  const t = e.closest("tr").dataset.id,
    a = state.byId[t];
  a && openUpdatesPopup(e, a);
}
async function openUpdatesPopup(e, t) {
  closeDatePicker();
  const a = e.getBoundingClientRect(),
    n = document.createElement("div");
  ((n.className = "datepicker-popup updates-popup"),
    (n.style.top = a.bottom + 4 + "px"),
    (n.style.left = Math.min(a.left, window.innerWidth - 320) + "px"),
    document.body.appendChild(n),
    (openPicker = n),
    (n.innerHTML = `<div class="upd-title">Updates — ${escapeHtml(t.name)}</div><div style="font-size:12px;color:var(--text-dim);">Loading…</div>`),
    setTimeout(
      () =>
        document.addEventListener("mousedown", onDocClickForPicker, !0),
      0,
    ));
  try {
    const e = await fetchUpdates(t.id);
    if (openPicker !== n) return;
    renderUpdates(n, t, e);
  } catch (e) {
    if (openPicker !== n) return;
    n.innerHTML = `<div class="upd-title">Updates — ${escapeHtml(t.name)}</div>\n      <div style="font-size:12px;color:var(--error);">Couldn't load updates: ${escapeHtml(e.message)}\n      (check the app has the updates:read / updates:write permission)</div>`;
  }
}
function renderUpdates(e, t, a) {
  const n = ["jpg", "jpeg", "png", "gif", "webp"],
    s = (e) =>
      n.includes((e.file_extension || "").toLowerCase())
        ? `<a href="${e.public_url}" target="_blank"><img src="${e.public_url}" alt="${escapeHtml(e.name)}" style="max-width:100%;max-height:120px;border-radius:3px;margin-top:4px;display:block;"></a>`
        : `<a href="${e.public_url}" target="_blank" style="display:inline-block;margin-top:4px;font-size:11px;">📎 ${escapeHtml(e.name)}</a>`;
  ((e.innerHTML = `\n    <div class="upd-title">Updates — ${escapeHtml(t.name)}</div>\n    <div class="upd-list">${a.length ? a.map((e) => `\n      <div class="upd-item">\n        <div class="upd-meta">${escapeHtml(e.creator ? e.creator.name : "Someone")} · ${new Date(e.created_at).toLocaleString()}</div>\n        <div>${escapeHtml(e.text_body || "")}</div>\n        ${(e.assets || []).map(s).join("")}\n      </div>`).join("") : '<div class="upd-empty">No updates yet.</div>'}</div>\n    <textarea class="upd-textarea" id="updText" placeholder="Add an update…"></textarea>\n    ${state.columnMap.filesColumn ? '\n      <div style="display:flex;align-items:center;gap:6px;margin-top:6px;">\n        <input type="file" id="updFileInput" style="font-size:11px;flex:1;">\n        <button class="btn" id="updFileAttach" style="font-size:11px;padding:4px 8px;">📎 Attach to Files</button>\n      </div>' : '\n      <div style="font-size:10.5px;color:var(--text-dim);margin-top:2px;">Map a "Files" column via "Fix column mapping" to attach files here.</div>'}\n    <div class="upd-postrow"><button class="btn" id="updPost" style="background:var(--office-blue);color:#fff;border-color:var(--office-blue)">Post</button></div>`),
    e.querySelector("#updText").focus());
  const o = e.querySelector("#updFileAttach");
  (o &&
    (o.onclick = async () => {
      const a = e.querySelector("#updFileInput"),
        n = a.files[0];
      if (n) {
        ((o.disabled = !0), (o.textContent = "Uploading…"));
        try {
          (await attachFileToColumn(t, n),
            toast(`Attached "${n.name}" to Files.`),
            (a.value = ""));
        } catch (e) {
          toast(
            "Couldn't attach file: " +
              e.message +
              " — this upload path isn't fully confirmed against monday's SDK, so may need adjusting.",
            !0,
          );
        }
        ((o.disabled = !1), (o.textContent = "📎 Attach to Files"));
      } else toast("Choose a file first.", !0);
    }),
    (e.querySelector("#updPost").onclick = async () => {
      const a = e.querySelector("#updText").value.trim();
      if (!a) return;
      const n = e.querySelector("#updPost");
      ((n.disabled = !0), (n.textContent = "Posting…"));
      try {
        await postUpdate(t.id, a);
        const n = await fetchUpdates(t.id);
        if (openPicker !== e) return;
        renderUpdates(e, t, n);
      } catch (e) {
        (toast("Couldn't post update: " + e.message, !0),
          (n.disabled = !1),
          (n.textContent = "Post"));
      }
    }));
}
function openStatusPickerForCell(e) {
  if (isReadOnly())
    return void toast("Read-only — viewing a past revision.", !0);
  const t = e.closest("tr").dataset.id,
    a = state.byId[t];
  if (!a) return;
  const n = e.dataset.colid,
    s = state.statusColumns.find((e) => e.id === n);
  s && openStatusPicker(e, a, s);
}
function openStatusPicker(e, t, a) {
  closeDatePicker();
  const n = e.getBoundingClientRect(),
    s = document.createElement("div");
  ((s.className = "datepicker-popup"),
    (s.style.top = n.bottom + 4 + "px"),
    (s.style.left = Math.min(n.left, window.innerWidth - 220) + "px"),
    document.body.appendChild(s),
    (openPicker = s),
    (s.innerHTML = `\n    <div class="upd-title">${escapeHtml(a.title)}</div>\n    <div class="status-picker-list">\n      ${a.options.map((e) => `<div class="status-option" data-value="${escapeHtml(e.value)}" style="background:${e.color}">${escapeHtml(e.value)}</div>`).join("")}\n    </div>\n    <div class="dp-clear" id="statusClear">Clear</div>`),
    s.querySelectorAll(".status-option").forEach((e) => {
      e.addEventListener("click", () => {
        (closeDatePicker(), selectStatus(t, a.id, e.dataset.value));
      });
    }),
    (s.querySelector("#statusClear").onclick = () => {
      (closeDatePicker(), selectStatus(t, a.id, ""));
    }),
    setTimeout(
      () =>
        document.addEventListener("mousedown", onDocClickForPicker, !0),
      0,
    ));
}
function selectStatus(e, t, a) {
  e.statusValues[t] = a;

  const row = document.querySelector(`#gridBody tr[data-id="${e.id}"]`);

  const pill = row?.querySelector(
    `td.status-cell[data-colid="${t}"] .status-pill`,
  );

  if (pill) {
    const column = state.statusColumns.find((c) => c.id === t);
    const option = column?.options.find((o) => o.value === a);

    pill.textContent = a || "—";
    pill.classList.toggle("empty", !a);
    pill.style.background = a ? option?.color || "#c4c4c4" : "";
  }

  syncStatusField(e, t, a);
}
function syncStatusField(e, t, a) {
  ((e._sync = "pending"),
    markSyncDot(e.id, "pending"),
    (syncQueue = syncQueue.then(async () => {
      try {
        (await setSimpleColumn(e.id, t, a),
          (e._sync = "staged"),
          markSyncDot(e.id, "staged"));
      } catch (t) {
        (console.error(t),
          (e._sync = "error"),
          markSyncDot(e.id, "error"),
          toast(`Couldn't update "${e.name}": ${t.message}`, !0));
      }
    })));
}
let syncQueue = Promise.resolve();
function syncField(e, t, a) {
  ((e._sync = "pending"),
    markSyncDot(e.id, "pending"),
    (syncQueue = syncQueue.then(async () => {
      try {
        const n = state.columnMap;
        ("name" === t
          ? await setSimpleColumn(e.id, "name", a)
          : "duration" === t && n.duration
            ? await setSimpleColumn(e.id, n.duration, a)
            : "percent" === t && n.percent
              ? await updateColumnValue(e.id, n.percent, Number(a))
              : "predecessors" === t &&
                n.predecessors &&
                (await setColumnValues(e.id, {
                  [n.predecessors]: { item_ids: e.predecessorIds },
                })),
          (e._sync = "staged"),
          markSyncDot(e.id, "staged"));
      } catch (t) {
        (console.error(t),
          (e._sync = "error"),
          markSyncDot(e.id, "error"),
          toast(`Couldn't update "${e.name}": ${t.message}`, !0));
      }
    })));
}
function isoFromDate(e) {
  return e ? localISO(e) : null;
}
function snapshotDates() {
  const e = {};
  return (
    (state.tasks || []).forEach((t) => {
      e[t.id] = {
        start: t.start ? localISO(t.start) : null,
        finish: t.finish ? localISO(t.finish) : null,
        duration: t.duration,
      };
    }),
    e
  );
}
function syncAllChangedDates(e) {
  if (isReadOnly() || !e) return 0;
  let t = 0;
  return (
    (state.tasks || []).forEach((a) => {
      const n = e[a.id],
        s = a.start ? localISO(a.start) : null,
        o = a.finish ? localISO(a.finish) : null;
      (n &&
        n.start === s &&
        n.finish === o &&
        n.duration === a.duration) ||
        (t++,
        (n && n.start === s && n.finish === o) || syncDateField(a),
        (n && n.duration === a.duration) ||
          !state.columnMap.duration ||
          null == a.duration ||
          syncField(a, "duration", String(a.duration)));
    }),
    t > 1 &&
      toast(
        `${t} tasks rescheduled — click Save to write them to monday.com.`,
      ),
    t
  );
}
function syncDateField(e) {
  ((e._sync = "pending"),
    markSyncDot(e.id, "pending"),
    (syncQueue = syncQueue.then(async () => {
      try {
        const t = state.columnMap;
        ("timeline" === t.dateMode
          ? await setColumnValues(e.id, {
              [t.start]: {
                from: isoFromDate(e.start),
                to: isoFromDate(e.finish),
              },
            })
          : (t.start &&
              (await updateColumnValue(e.id, t.start, {
                date: isoFromDate(e.start),
              })),
            t.finish &&
              (await updateColumnValue(e.id, t.finish, {
                date: isoFromDate(e.finish),
              }))),
          (e._sync = "staged"),
          markSyncDot(e.id, "staged"));
      } catch (t) {
        (console.error(t),
          (e._sync = "error"),
          markSyncDot(e.id, "error"),
          toast(`Couldn't update "${e.name}": ${t.message}`, !0));
      }
    })));
}
function markSyncDot(e, t) {
  const a = document.querySelector(`tr[data-id="${e}"]`);
  if (a) {
    const e = a.querySelector(".syncdot");
    e && (e.className = "syncdot " + t);
  }

  uxSyncGanttEditState();
}
function rawTimelineOf(e) {
  return getTimelineDates(e.rawColumnValues, state.columnMap.start);
}
async function syncTimelineChangesToday() {
  if (!state.boardId) return;
  if (!state.columnMap.start || "timeline" !== state.columnMap.dateMode)
    return void toast(
      'No Timeline column mapped yet — set it via "Fix column mapping" first.',
      !0,
    );
  const e = progressModal(
    "Checking packages against Design & Procurement",
  );
  let t = null;
  try {
    (e.update("Refreshing board data…"), await loadTasks(!0));
    const a = Object.values(state.byId),
      n = [],
      s = (e) =>
        "plan" ===
        String(e.resolvedGroup || e.groupTitle || "")
          .trim()
          .toLowerCase();
    if (
      (a
        .filter(
          (e) =>
            (!e.parentId && s(e)) ||
            "Plan - Scope" === e.groupDropdownValue,
        )
        .forEach((e) => {
          const t = a.filter((t) => t.parentId === e.id),
            s = (e) => t.find((t) => packageRole(t) === e),
            o = {
              scope: e,
              design: s("design"),
              install: s("install"),
              procurement: s("procurement"),
            };
          (o.design || o.install) && n.push(o);
        }),
      0 === n.length)
    )
      return (
        e.close(),
        void toast(
          "Nothing to sync: no packages with Design or Install rows were found in the Plan group.",
          !0,
        )
      );
    e.update(
      `Reading Design Packages and Procurement (${n.length} packages)…`,
    );
    const o = ["date_mm5ae2rc", "date_mm5a1vpz", "date_mm5af4y1"],
      r = await fetchItemsBySourceIds(
        "5100466592",
        "text_mm5a172",
        n.map((e) => String(e.scope.id)),
        o,
      ),
      i = await fetchItemsBySourceIds(
        "5100466517",
        "text_mm5adgj6",
        n
          .filter((e) => e.procurement)
          .map((e) => String(e.procurement.id)),
        ["date_mm5bnvxb"],
      ),
      l = [],
      d = [],
      c = [];
    let u = 0;
    const m = (e, t) => {
      const a = {};
      return (
        Object.entries(e).forEach(([e, n]) => {
          (t[e] || "") !== n.date && (a[e] = n);
        }),
        a
      );
    };
    for (const { scope: e, design: t, install: a, procurement: s } of n) {
      const n = {};
      if (t) {
        const e = rawTimelineOf(t);
        (e.from && (n.date_mm5ae2rc = { date: localISO(e.from) }),
          e.to && (n.date_mm5a1vpz = { date: localISO(e.to) }));
      }
      let o = null;
      if (a) {
        const e = rawTimelineOf(a);
        o = e.from || e.to;
      }
      if (
        (o && (n.date_mm5af4y1 = { date: localISO(o) }),
        Object.keys(n).length)
      ) {
        const t = r[String(e.id)];
        if (t) {
          const a = m(n, t.values);
          Object.keys(a).length
            ? l.push({ itemId: t.id, name: e.name, valuesObj: a })
            : u++;
        } else
          c.push(
            `"${e.name}" — not on the Design Packages board yet (needs a row with Source Plan Item ID ${e.id})`,
          );
      } else
        c.push(
          `"${e.name}" — no Design or Install row with dates under it`,
        );
      if (s && o) {
        const t = i[String(s.id)];
        if (t) {
          const a = m(
            { [PROCUREMENT_SITE_INSTALL_COL]: { date: localISO(o) } },
            t.values,
          );
          Object.keys(a).length
            ? d.push({
                itemId: t.id,
                name: `${e.name} › ${s.name}`,
                valuesObj: a,
              })
            : u++;
        } else
          c.push(
            `"${e.name} › ${s.name}" — not on the Procurement board yet (needs a row with Source Plan Item ID ${s.id})`,
          );
      } else
        s &&
          !o &&
          c.push(
            `"${e.name} › ${s.name}" — no Install date to set Site Install Date from`,
          );
    }
    if (0 === l.length && 0 === d.length && 0 === c.length)
      return (
        e.close(),
        void toast(
          "Design Packages and Procurement already match the programme — nothing to sync.",
        )
      );
    if ((e.close(), l.length || d.length)) {
      const e = {
          [DESIGN_PACKAGES_PLANNED_START_COL]: "Planned Start",
          [DESIGN_PACKAGES_PLANNED_FINISH_COL]: "Planned Finish",
          [DESIGN_PACKAGES_SITE_INSTALL_COL]: "Site Install Date",
          [PROCUREMENT_SITE_INSTALL_COL]: "Site Install Date",
        },
        t = (t) =>
          Object.keys(t.valuesObj)
            .map((a) => `${e[a] || a} → ${t.valuesObj[a].date}`)
            .join(", ");
      let a =
        '<div style="margin-bottom:10px;color:var(--text);">These dates on the shared Design Packages and Commercial Procurement boards differ from the programme and will be <strong>overwritten</strong>. This can\'t be undone from here.</div>';
      if (
        (l.length &&
          ((a += `<div style="margin:0 0 4px;color:var(--text);"><strong>Design | Packages (${l.length})</strong></div><ul style="margin:0 0 10px;padding-left:18px;font-size:12px;color:var(--text-dim);">`),
          (a += l
            .map(
              (e) =>
                `<li>${escapeHtml(e.name)}<br><span style="color:var(--text);">${escapeHtml(t(e))}</span></li>`,
            )
            .join("")),
          (a += "</ul>")),
        d.length &&
          ((a += `<div style="margin:0 0 4px;color:var(--text);"><strong>Commercial | Procurement (${d.length})</strong></div><ul style="margin:0 0 10px;padding-left:18px;font-size:12px;color:var(--text-dim);">`),
          (a += d
            .map(
              (e) =>
                `<li>${escapeHtml(e.name)}<br><span style="color:var(--text);">${escapeHtml(t(e))}</span></li>`,
            )
            .join("")),
          (a += "</ul>")),
        c.length &&
          (a += `<div style="margin:0;color:var(--text-dim);">${c.length} item(s) will be skipped — details shown afterwards.</div>`),
        !(await confirmModal(
          "Update Design & Procurement?",
          a,
          "Update",
        )))
      )
        return void toast("Sync cancelled — nothing was written.");
    } else if (c.length)
      return void showSyncReportModal(
        "Sync Packages — Nothing to Write",
        `Sync report — ${new Date().toISOString()}\nProject board: ${state.boardId}\n\nNothing could be written.\n\nSKIPPED (${c.length}):\n` +
          c.map((e) => `- ${e}`).join("\n"),
      );
    ((t = progressModal("Syncing packages")),
      t.update(`Writing ${l.length + d.length} update(s)…`));
    const p = l.length
        ? await batchSetColumnValuesOnBoard("5100466592", l)
        : { errors: [] },
      h = d.length
        ? await batchSetColumnValuesOnBoard("5100466517", d)
        : { errors: [] };
    (t.close(), (t = null));
    const g = [
      ...p.errors.map((e) => ({
        ...e,
        board: "Design Packages",
        boardId: "5100466592",
      })),
      ...h.errors.map((e) => ({
        ...e,
        board: "Commercial Procurement",
        boardId: "5100466517",
      })),
    ];
    let f = `Updated ${l.length + d.length - g.length} row(s): ${l.length} in Design Packages, ${d.length} in Procurement.`;
    if (
      (c.length && (f += ` ${c.length} skipped.`),
      toast(f, g.length > 0),
      g.length || c.length)
    ) {
      const e = [
        `Timeline sync report — ${new Date().toISOString()}`,
        `Project board: ${state.boardId}`,
        "",
      ];
      (g.length &&
        (e.push(`WRITE ERRORS (${g.length}):`),
        g.forEach((t) => {
          (e.push(
            `- "${t.name}" -> ${t.board} (board ${t.boardId}), item ${t.itemId}`,
          ),
            e.push(`  attempted: ${JSON.stringify(t.valuesObj)}`),
            e.push(`  error: ${t.message}`));
        }),
        e.push("")),
        c.length &&
          (e.push(`SKIPPED (${c.length}):`),
          c.forEach((t) => e.push(`- ${t}`))),
        showSyncReportModal(
          g.length
            ? "Timeline Sync — Errors & Skipped Items"
            : "Timeline Sync — Skipped Items",
          e.join("\n"),
        ));
    }
  } catch (a) {
    (e.close(),
      t && t.close(),
      console.error(a),
      toast(`Timeline sync failed: ${a.message}`, !0));
    const n = Object.keys(a).filter(
        (e) => "message" !== e && "stack" !== e,
      ),
      s = n.length
        ? n.map((e) => `${e}: ${JSON.stringify(a[e])}`).join("\n")
        : "(none)";
    showSyncReportModal(
      "Timeline Sync — Failed",
      `Timeline sync report — ${new Date().toISOString()}\nProject board: ${state.boardId}\n\nFAILED: ${a.message}\n\nOther error properties:\n${s}\n\nStack:\n${a.stack || "(none)"}`,
    );
  }
}
function dateToX(e) {
  return Math.round((e - activeMinDate()) / 864e5) * DAY_PX;
}
function dateEndX(e) {
  return dateToX(e) + DAY_PX;
}
function displayEndDate() {
  const e = new Date(activeMaxDate());
  e.setDate(e.getDate() + 2);
  const t = document.getElementById("ganttPane"),
    a = t ? t.clientWidth : 0;
  if (a > 0 && DAY_PX > 0) {
    const t = new Date(activeMinDate());
    if ((t.setDate(t.getDate() + Math.ceil(a / DAY_PX)), t > e)) return t;
  }
  return e;
}
function totalWidth() {
  return (
    (Math.round((displayEndDate() - activeMinDate()) / 864e5) + 1) *
    DAY_PX
  );
}
function ganttTodayMarker(height) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const first = new Date(activeMinDate());
  first.setHours(0, 0, 0, 0);
  const last = new Date(displayEndDate());
  last.setHours(0, 0, 0, 0);
  if (today < first || today > last) return "";
  const x = Math.round((today - first) / 864e5) * DAY_PX + DAY_PX / 2;
  return `<div class="gantt-today-marker" title="Today: ${today.toLocaleDateString("en-GB")}" style="left:${x}px;height:${height};"></div>`;
}
function renderGanttHeader() {
  const e = document.getElementById("ganttHeader"),
    t = totalWidth();
  ((e.style.width = t + "px"),
    (e.innerHTML =
      ("month" === state.zoomLevel || "quarter" === state.zoomLevel
        ? renderCoarseHeader()
        : renderFineHeader()) +
      (state.activeView === "gantt" ? ganttTodayMarker("100%") : "")));
}
function renderFineHeader() {
  let e = [],
    t = [],
    a = new Date(activeMinDate());
  const n = displayEndDate();
  let s = null,
    o = 0;
  for (; a <= n; ) {
    const n = a.getFullYear() + "-" + a.getMonth();
    (n !== s &&
      (null !== s && e.push({ label: monthLabel(s), w: o * DAY_PX }),
      (s = n),
      (o = 0)),
      o++);
    const r = 0 === a.getDay() || 6 === a.getDay(),
      i = "day" === state.zoomLevel || 1 === a.getDay();
    (t.push(
      `<div style="width:${DAY_PX}px;${r ? "background:var(--weekend)" : ""}">${i ? a.getDate() : ""}</div>`,
    ),
      a.setDate(a.getDate() + 1));
  }
  return (
    e.push({ label: monthLabel(s), w: o * DAY_PX }),
    `<div class="months">${e.map((t, a) => `<div style="width:${t.w}px;z-index:${e.length - a}">${t.label}</div>`).join("")}</div><div class="days">${t.join("")}</div>`
  );
}
function renderCoarseHeader() {
  const e = displayEndDate();
  let t = new Date(activeMinDate());
  const a = [];
  if ("month" === state.zoomLevel)
    for (; t <= e; ) {
      const n = new Date(t.getFullYear(), t.getMonth() + 1, 0),
        s = n < e ? n : e,
        o = Math.round((s - t) / 864e5) + 1;
      (a.push({
        label: monthLabel(t.getFullYear() + "-" + t.getMonth()),
        w: Math.max(o * DAY_PX, 1),
      }),
        (t = new Date(t.getFullYear(), t.getMonth() + 1, 1)));
    }
  else
    for (; t <= e; ) {
      const n = 3 * Math.floor(t.getMonth() / 3),
        s = new Date(t.getFullYear(), n + 3, 0),
        o = s < e ? s : e,
        r = Math.round((o - t) / 864e5) + 1;
      (a.push({
        label: `Q${n / 3 + 1} ${t.getFullYear()}`,
        w: Math.max(r * DAY_PX, 1),
      }),
        (t = new Date(t.getFullYear(), n + 3, 1)));
    }
  return `<div class="months">${a.map((e, t) => `<div style="width:${e.w}px;z-index:${a.length - t}">${e.label}</div>`).join("")}</div>`;
}
function monthLabel(e) {
  const [t, a] = e.split("-").map(Number);
  return new Date(t, a, 1).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
  });
}
function weekendColumnsHtml(e, t) {
  let a = "",
    n = new Date(activeMinDate());
  const s = displayEndDate();
  let o = 0;
  for (; n <= s; )
    ((0 !== n.getDay() && 6 !== n.getDay()) ||
      (a += `<div style="position:absolute;left:${o}px;top:0;width:${DAY_PX}px;height:${t}px;background:var(--weekend);"></div>`),
      (o += DAY_PX),
      n.setDate(n.getDate() + 1));
  return a;
}
function renderGanttBody() {
  const e = document.getElementById("ganttBody"),
    t = totalWidth(),
    a = activeRows(),
    n =
      state.rowOffsets && state.rowOffsets.length === a.length
        ? state.rowOffsets
        : a.map((e, t) => ({ top: 24 * t, height: 24 })),
    s = n.length ? n[n.length - 1].top + n[n.length - 1].height : 0;
  ((e.style.width = t + "px"), (e.style.height = s + "px"));
  let o = weekendColumnsHtml(t, s),
    r = "",
    i = "";
  const l = {};
  const win = state.uxWindow || uxWindowFor(a);
  // Maintain positions for all tasks, including those off screen.
  a.forEach((row, index) => {
    if (row.type === "leaf") {
      const pos = n[index];
      l[row.task.id] = {
        y: pos.top,
        h: pos.height,
        midY: pos.top + pos.height / 2,
      };
    }
  });
  const drawnIds = new Set(
    a
      .slice(win.start, win.end)
      .filter((row) => row.type === "leaf")
      .map((row) => String(row.task.id)),
  );
  (a.slice(win.start, win.end).forEach((e, visibleIndex) => {
    const a = win.start + visibleIndex;
    const s = n[a].top,
      i = n[a].height,
      d = s + i * (4 / 24),
      c = i * (13 / 24),
      u = s + i / 2,
      m = "leaf" === e.type ? e.task.id : "";
    if (
      ((o += `<div class="gantt-row" data-task-id="${m}" style="top:${s}px;height:${i}px;width:${t}px;background:${e.color}22"></div>`),
      "group" === e.type || "summary" === e.type)
    ) {
      const t = dateToX(e.start),
        a = dateEndX(e.finish);
      r += summaryBarSvg(t, a, s, i);
    } else {
      const t = e.task;
      if (
        ((l[t.id] = { y: s, h: i, midY: u }),
        t.baselineStart && t.baselineFinish)
      ) {
        const e = dateToX(t.baselineStart),
          a = dateEndX(t.baselineFinish),
          n = d + c + 4;
        r += `<line x1="${e}" y1="${n}" x2="${a}" y2="${n}" stroke="#8c8c8c" stroke-width="2" pointer-events="none"/>\n          <line x1="${e}" y1="${n - 3}" x2="${e}" y2="${n + 3}" stroke="#8c8c8c" stroke-width="2" pointer-events="none"/>\n          <line x1="${a}" y1="${n - 3}" x2="${a}" y2="${n + 3}" stroke="#8c8c8c" stroke-width="2" pointer-events="none"/>`;
      }
      const a = t.critical ? "var(--bar-critical)" : "var(--bar-normal)",
        n = t.critical
          ? "var(--bar-critical-dark)"
          : "var(--bar-normal-dark)";
      if (t.isMilestone) {
        const e = dateToX(t.start);
        r += `<g data-task-id="${t.id}" data-drag="move" style="cursor:grab;">${milestoneDiamondSvg(e, u, a, n)}</g>\n          <circle cx="${e + 10}" cy="${u}" r="4" fill="#6699cc" data-drag="link" data-task-id="${t.id}" style="cursor:crosshair;"/>\n          <text x="${e + 20}" y="${u + 3.5}" font-size="10" fill="var(--text-dim)" pointer-events="none">${escapeHtml(t.resource || "")}</text>`;
      } else {
        const e = dateToX(t.start),
          s = dateEndX(t.finish),
          o = Math.max(s - e, 4),
          i = o * (t.percent / 100);
        r += `\n          <g data-task-id="${t.id}" data-drag="move" style="cursor:grab;">\n            <rect x="${e}" y="${d}" width="${o}" height="${c}" rx="2" fill="${a}" opacity="0.4"/>\n            <rect x="${e}" y="${d}" width="${i}" height="${c}" rx="2" fill="${a}"/>\n            <rect x="${e}" y="${d}" width="${o}" height="${c}" rx="2" fill="none" stroke="${n}" stroke-width="1"/>\n          </g>\n          <rect x="${e - 2}" y="${d}" width="6" height="${c}" fill="transparent" data-drag="resize-left" data-task-id="${t.id}" style="cursor:ew-resize;"/>\n          <rect x="${s - 4}" y="${d}" width="6" height="${c}" fill="transparent" data-drag="resize-right" data-task-id="${t.id}" style="cursor:ew-resize;"/>\n          <circle cx="${s + 4}" cy="${u}" r="4" fill="#6699cc" data-drag="link" data-task-id="${t.id}" style="cursor:crosshair;"/>\n          <text x="${s + 12}" y="${u + 3.5}" font-size="10" fill="var(--text-dim)" pointer-events="none">${escapeHtml(t.resource || "")}</text>`;
      }
    }
  }),
    (state.rowY = l),
    state.tasks.forEach((e) => {
      void 0 !== l[e.id] &&
        e.predecessorIds.forEach((t) => {
          const a = state.byId[t];
          if (
            !a ||
            void 0 === l[a.id] ||
            (!drawnIds.has(String(e.id)) && !drawnIds.has(String(a.id)))
          )
            return;
          const n = a.isMilestone ? dateToX(a.start) : dateEndX(a.finish),
            s = l[a.id].midY,
            o = dateToX(e.start),
            r = l[e.id].midY,
            d = n + 10;
          i += `<path d="M ${n} ${s} L ${d} ${s} L ${d} ${r} L ${o} ${r}" fill="none" stroke="#6699cc" stroke-width="1.2" marker-end="url(#arrow)" pointer-events="none"/>`;
        });
    }),
    (e.innerHTML =
      o +
      `\n    <svg id="ganttSvg" width="${t}" height="${s}" style="position:absolute;top:0;left:0;">\n      <defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#6699cc"/></marker></defs>\n      ${i}${r}\n    </svg>` +
      (state.activeView === "gantt" ? ganttTodayMarker(s + "px") : "")));

  uxSyncGanttEditState();
}
function summaryBarSvg(e, t, a, n) {
  const s = Math.max(t - e, 6),
    o = a + (n || 24) / 2;
  return `<rect x="${e}" y="${o - 4}" width="${s}" height="6" fill="var(--bar-summary)"/>\n    <path d="M ${e} ${o + 2} L ${e - 4} ${o + 8} L ${e + 4} ${o + 8} Z" fill="var(--bar-summary)"/>\n    <path d="M ${e + s} ${o + 2} L ${e + s - 4} ${o + 8} L ${e + s + 4} ${o + 8} Z" fill="var(--bar-summary)"/>`;
}
function milestoneDiamondSvg(e, t, a, n) {
  return `<polygon points="${e},${t - 7} ${e + 7},${t} ${e},${t + 7} ${e - 7},${t}" fill="${a}" stroke="${n}" stroke-width="1"/>`;
}
(document
  .getElementById("syncTimelineBtn")
  .addEventListener("click", syncTimelineChangesToday),
  document
    .getElementById("lastImportReportBtn")
    .addEventListener("click", () => {
      state.lastImportReport &&
        showSyncReportModal(
          state.lastImportReport.title,
          state.lastImportReport.text,
        );
    }));
let ganttResizeTimer = null;
async function showImportSettings() {
  const e = document.createElement("div");
  ((e.className = "modal-backdrop"),
    (e.innerHTML =
      '<div class="modal" style="width:460px;max-width:92vw;"><h3>Import settings</h3>\n    <p style="margin-bottom:6px;"><b>Import status board</b> — lets n8n workflows skip a board while it\'s being imported. Set once for the whole account.</p>\n    <p id="isState" style="margin:6px 0;">Checking…</p>\n    <div id="isActions" style="display:flex;flex-direction:column;gap:8px;margin-top:8px;"></div>\n    <div class="modal-actions"><button class="btn" id="isClose">Close</button></div></div>'),
    document.body.appendChild(e));
  const t = e.querySelector("#isState"),
    a = e.querySelector("#isActions");
  e.querySelector("#isClose").onclick = () => e.remove();
  const n = async (e) => {
    try {
      const t = await mAPI(
        "query ($ids: [ID!]) { boards(ids: $ids) { id name } }",
        { ids: [String(e)] },
      );
      return t.boards && t.boards[0] ? t.boards[0].name : null;
    } catch (e) {
      return null;
    }
  };
  !(async function e() {
    const s = await getStatusBoardId(!0),
      o = s ? await n(s) : null;
    ((t.innerHTML = s
      ? o
        ? `✅ Using <b>${escapeHtml(o)}</b> (board ${escapeHtml(s)})`
        : `⚠️ Set to board ${escapeHtml(s)}, but that board can't be opened — pick another.`
      : "Not set up — imports run without a status sign."),
      (a.innerHTML = `\n      ${s ? "" : '<button class="btn" id="isCreate" style="background:var(--office-blue);color:#fff;border-color:var(--office-blue)">Create the "Import status" board for me</button>'}\n      <div style="display:flex;gap:6px;"><input id="isId" placeholder="…or paste an existing board ID" style="flex:1;padding:5px;" /><button class="btn" id="isUse">Use this board</button></div>\n      ${s ? '<button class="btn" id="isOff">Turn off</button>' : ""}`));
    const r = a.querySelector("#isCreate");
    (r &&
      (r.onclick = async () => {
        var t;
        (((t = r).disabled = !0), (t.textContent = "Creating…"));
        try {
          const e = await mAPI(
            'mutation { create_board(board_name: "Import status", board_kind: public) { id } }',
          );
          (await setStatusBoardId(e.create_board.id),
            toast("Import status board created."));
        } catch (e) {
          toast("Couldn't create the board: " + e.message, !0);
        }
        e();
      }),
      (a.querySelector("#isUse").onclick = async () => {
        const t = a
          .querySelector("#isId")
          .value.trim()
          .replace(/\D/g, "");
        if (!t) return;
        const s = await n(t);
        s
          ? (await setStatusBoardId(t),
            toast(`Using "${s}" as the Import status board.`),
            e())
          : toast("No board with that ID could be opened.", !0);
      }));
    const i = a.querySelector("#isOff");
    i &&
      (i.onclick = async () => {
        (await setStatusBoardId(null),
          toast("Import status board turned off."),
          e());
      });
  })();
}
(window.addEventListener("resize", () => {
  (clearTimeout(ganttResizeTimer),
    (ganttResizeTimer = setTimeout(() => {
      document.getElementById("ganttPane") &&
        state.rows &&
        ("markup" !== state.activeView
          ? (renderGanttHeader(), renderGanttBody(), syncHeaderHeights())
          : render());
    }, 150)));
}),
  document
    .getElementById("refreshBtn")
    .addEventListener("click", async () => {
      if (state.boardId) {
        if (pendingChangeCount() > 0) {
          if (
            !(await confirmModal(
              "Discard unsaved changes?",
              `You have ${pendingChangeCount()} unsaved change(s). Refreshing will pull the latest from monday.com and lose anything not yet saved.`,
              "Refresh anyway",
            ))
          )
            return;
          ((state.pendingWrites = {}),
            (state.pendingNameWrites = {}),
            state.uxGanttCascadeIds?.clear(),
            updateSaveButtonState());
        }
        ((state.mkHistory = null),
          (state.mkCommentHistory = {}),
          mkCloseComments(),
          loadTasks(!0));
      }
    }),
  document
    .getElementById("remapBtn")
    .addEventListener("click", () => showMappingModal()),
  document
    .getElementById("importSettingsBtn")
    .addEventListener("click", () => showImportSettings()));
