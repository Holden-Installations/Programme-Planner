/* Programme Planner — navigation.js
 * Search, task panel, view switching, filters, sorting, pane sizing, zoom,
 * Gantt drag. Starts the app by calling boot().
 */
// Shared, task-first navigation. No new API calls; search uses the verified tree.
const uxNav = {
  results: [],
  active: 0,
  open: false,
  scroll: {},
  filterQuery: "",
  filterWords: [],
  phraseMode: false,
  filterTimer: null,
  collapsedBeforeFilter: null,
};
function uxTaskTrail(node) {
  const names = [],
    seen = new Set();
  for (
    let n = node, hops = 0;
    n && hops < 12 && !seen.has(String(n.id));
    hops++
  ) {
    seen.add(String(n.id));
    names.unshift(n.name);
    n = n.parentId ? state.byId[n.parentId] : null;
  }
  return names;
}
function uxTaskType(node) {
  if (!node.children?.length) return "Activity";
  const levels = uxTaskTrail(node).length;
  return levels <= 1 ? "Area / scope" : "Scope / section";
}
// Search filters visible rows, NOT the reporting dataset. Parent rows stay
// visible for context; searching a parent shows its descendant tasks.
function uxLeafMatchesSearch(node) {
  if (!uxNav.filterWords.length) return true;
  const haystack = uxTaskTrail(node).join(" ").toLocaleLowerCase();
  // Prefer exact consecutive words when any task matches that phrase;
  // otherwise allow words across package, department and activity.
  if (uxNav.phraseMode) return haystack.includes(uxNav.filterQuery);
  return uxNav.filterWords.every((word) => haystack.includes(word));
}
function uxSearchMatchCount() {
  if (!uxNav.filterWords.length) return 0;
  return state.tasks.filter(
    (task) =>
      state.selectedGroups.has(task.resolvedGroup) &&
      taskMatchesFilter(task) &&
      uxLeafMatchesSearch(task),
  ).length;
}
function uxUpdateSearchFilterStatus() {
  const clear = document.getElementById("uxClearSearch");
  const status = document.getElementById("uxSearchFilterStatus");
  const active = !!uxNav.filterQuery;
  if (clear) clear.hidden = !active;
  if (status) {
    status.hidden = !active;
    if (active) {
      const count = uxSearchMatchCount();
      status.textContent = `${count.toLocaleString()} matching ${count === 1 ? "activity" : "activities"} · Filter active`;
    }
  }
}
function uxApplySearchFilter(query) {
  const clean = String(query || "")
    .toLocaleLowerCase()
    .trim()
    .replace(/\s+/g, " ");
  const next = clean.length >= 2 ? clean : "";
  if (next === uxNav.filterQuery) {
    uxUpdateSearchFilterStatus();
    return;
  }
  if (next && !uxNav.filterQuery)
    uxNav.collapsedBeforeFilter = new Set(state.collapsed);
  if (!next && uxNav.collapsedBeforeFilter) {
    state.collapsed = new Set(uxNav.collapsedBeforeFilter);
    uxNav.collapsedBeforeFilter = null;
  }
  uxNav.filterQuery = next;
  uxNav.filterWords = next ? next.split(" ").filter(Boolean) : [];
  uxNav.phraseMode =
    !!next &&
    state.tasks.some((task) =>
      uxTaskTrail(task).join(" ").toLocaleLowerCase().includes(next),
    );
  if (next) {
    // Reveal matching paths without permanently changing the user's
    // expand/collapse preferences after the search is cleared.
    for (const task of state.tasks) {
      if (!taskMatchesFilter(task) || !uxLeafMatchesSearch(task))
        continue;
      const group = task.resolvedGroup || "Ungrouped";
      if (!state.selectedGroups.has(group)) continue;
      state.collapsed.delete("group:" + group);
      let parent = task.parentId ? state.byId[task.parentId] : null;
      const visited = new Set();
      while (parent && !visited.has(String(parent.id))) {
        visited.add(String(parent.id));
        state.collapsed.delete("node:" + parent.id);
        parent = parent.parentId ? state.byId[parent.parentId] : null;
      }
    }
  }
  buildScheduleAndRows(true);
  // Reset the vertical viewport: a long list may now have only one row.
  const grid = document.getElementById("gridPaneEl");
  const gantt = document.getElementById("ganttPane");
  if (grid) grid.scrollTop = 0;
  if (gantt) gantt.scrollTop = 0;
  render();
  uxUpdateSearchFilterStatus();
}
function uxClearSearchFilter() {
  if (uxNav.filterTimer) clearTimeout(uxNav.filterTimer);
  uxNav.filterTimer = null;
  const input = document.getElementById("uxSearch");
  if (input) input.value = "";
  uxCloseSearchResults();
  uxApplySearchFilter("");
}
function uxExpandAncestors(id) {
  const node = state.byId[id];
  if (!node) return false;
  state.selectedGroups.add(node.resolvedGroup || "Ungrouped");
  state.collapsed.delete("group:" + (node.resolvedGroup || "Ungrouped"));
  let parent = node,
    seen = new Set(),
    hops = 0;
  while (parent && hops++ < 15 && !seen.has(String(parent.id))) {
    seen.add(String(parent.id));
    state.collapsed.delete("node:" + parent.id);
    parent = parent.parentId ? state.byId[parent.parentId] : null;
  }
  if (!node.children?.length && !taskMatchesFilter(node)) {
    state.taskFilter.showCompleted = true;
    state.taskFilter.showIncomplete = true;
    state.taskFilter.dateFrom = null;
    state.taskFilter.dateTo = null;
    state.taskFilter.scopeRoots = null;
    state.taskFilter.departments = null;
    updateAreaScopeFilterLabel();
    toast("Task filters were cleared so this activity can be shown.");
  }
  return true;
}
function uxSyncSelection() {
  const key = state.selected?.key;
  document
    .querySelectorAll("#gridBody tr.selected")
    .forEach((tr) => tr.classList.remove("selected"));
  if (key)
    for (const tr of document.querySelectorAll(
      "#gridBody tr[data-rowkey]",
    )) {
      if (tr.dataset.rowkey === key) {
        tr.classList.add("selected");
        break;
      }
    }

  uxSyncGanttEditState();
}
function uxSyncGanttEditState() {
  const selectedId = String(state.selected?.nodeId || "");
  const svg = document.getElementById("ganttSvg");
  if (!svg) return;
  svg.classList.toggle("ux-readonly", isReadOnly());
  const isPending = (id) => Boolean(state.pendingWrites[id] || state.pendingNameWrites[id] || state.byId[id]?._sync === "pending");
  const isCascade = (id) => Boolean(state.uxGanttCascadeIds?.has(id) && isPending(id));
  svg.querySelectorAll("[data-drag]").forEach((bar) => {
    const id = bar.dataset.taskId;
    bar.classList.toggle("ux-selected", id === selectedId);
    if (bar.dataset.drag === "move") {
      bar.classList.toggle("ux-staged", isPending(id));
      bar.classList.toggle("ux-cascade", isCascade(id));
    }
  });
  document.querySelectorAll("#gridBody tr[data-id]").forEach((row) => row.classList.toggle("ux-cascade", isCascade(row.dataset.id)));
}
function uxMarkGanttImpact(before, primaryId) {
  state.uxGanttCascadeIds = new Set((state.tasks || []).filter((task) => {
    const previous = before[task.id];
    return previous && String(task.id) !== String(primaryId) && (previous.start !== isoFromDate(task.start) || previous.finish !== isoFromDate(task.finish) || previous.duration !== task.duration);
  }).map((task) => String(task.id)));
}

function uxRememberViewScroll() {
  const key = state.activeView;
  uxNav.scroll[key] = {
    top: document.getElementById("gridPaneEl")?.scrollTop || 0,
    left: document.getElementById("ganttPane")?.scrollLeft || 0,
    root: document.getElementById("mkRoot")?.scrollTop || 0,
  };
}
function uxScrollToRow(rowKey, highlight = true) {
  const all =
    state.activeView === "markup" ? state.markupRows : activeRows();
  const index = (all || []).findIndex((entry) => entry.key === rowKey);
  const pane = document.getElementById("gridPaneEl");
  if (
    index >= 0 &&
    pane &&
    state.uxWindow?.virtual &&
    (index < state.uxWindow.start || index >= state.uxWindow.end)
  ) {
    pane.scrollTop = Math.max(
      0,
      index * UX_ROW_PX - pane.clientHeight * 0.35,
    );
    state.uxWindow = uxWindowFor(all, pane.scrollTop, pane.clientHeight);
    if (state.activeView === "markup")
      renderMarkupGridRows(state.markupInfo || {});
    else {
      renderGrid();
      renderGanttBody();
    }
  }
  const row = Array.from(
    document.querySelectorAll("#gridBody tr[data-rowkey]"),
  ).find((tr) => tr.dataset.rowkey === rowKey);
  if (!row) return false;
  if (state.activeView === "markup") {
    const root = document.getElementById("mkRoot"),
      main = document.querySelector(".mk-main");
    if (root && main) root.scrollTop = Math.max(0, main.offsetTop - 12);
  }
  const grid = document.getElementById("gridPaneEl"),
    gantt = document.getElementById("ganttPane");
  const top = Math.max(
    0,
    row.offsetTop - (grid?.clientHeight || 500) * 0.35,
  );
  if (grid) grid.scrollTop = top;
  if (gantt) gantt.scrollTop = top;
  uxSyncSelection();
  if (highlight) {
    row.classList.remove("ux-jump-flash");
    void row.offsetWidth;
    row.classList.add("ux-jump-flash");
    setTimeout(() => row.classList.remove("ux-jump-flash"), 1800);
  }
  return true;
}
function uxNavigateToTask(id, opts = {}) {
  id = String(id);
  if (!state.byId[id]) return false;
  uxCloseSearchResults();
  if (
    state.activeView === "markup" &&
    state.mkOnlyBehind &&
    state.markupInfo?.[id]?.kind !== "behind"
  ) {
    state.mkOnlyBehind = false;
    if (state.mkPreviousCollapsed) {
      state.collapsed = new Set(state.mkPreviousCollapsed);
      state.mkPreviousCollapsed = null;
    }
  }
  uxExpandAncestors(id);
  if (state.activeView === "markup") mkSetTab("programme");
  buildScheduleAndRows(true);
  const node = state.byId[id];
  state.selected = {
    key: (node.children?.length ? "node:" : "leaf:") + id,
    nodeId: id,
    groupKey: node.groupKey,
    depth: uxTaskTrail(node).length,
  };
  render();
  uxScrollToRow(state.selected.key);
  uxSyncNavigationLabel();
  if (opts.openPanel !== false) uxOpenTaskPanel(id);
  return true;
}
function uxGoToday() {
  const gantt = document.getElementById("ganttPane");
  if (!gantt) return;
  const date =
    state.activeView === "markup" && typeof mkToday === "function"
      ? mkToday()
      : new Date();
  const base = activeMinDate();
  if (!(base instanceof Date) || !Number.isFinite(base.getTime())) return;
  const x =
    Math.round(
      (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) -
        Date.UTC(base.getFullYear(), base.getMonth(), base.getDate())) /
        86400000,
    ) * DAY_PX;
  gantt.scrollLeft = Math.max(0, x - gantt.clientWidth * 0.45);
}
function uxFitSelectedArea() {
  const gantt = document.getElementById("ganttPane");
  if (!gantt) return;
  const node = state.selected?.nodeId
    ? state.byId[state.selected.nodeId]
    : null;
  const tasks = node
    ? collectLeaves(node)
    : state.tasks.filter((t) =>
        state.selectedGroups.has(t.resolvedGroup),
      );
  const dates = tasks
    .flatMap((t) => [t.start, t.finish])
    .filter((d) => d instanceof Date && Number.isFinite(d.getTime()));
  if (!dates.length) return;
  const min = new Date(Math.min(...dates.map((d) => d.getTime()))),
    max = new Date(Math.max(...dates.map((d) => d.getTime())));
  const days = Math.max(1, Math.ceil((max - min) / 86400000)) + 12;
  const choices = [
    ["day", 22],
    ["week", 8],
    ["month", 2.2],
    ["quarter", 0.75],
  ];
  const selected =
    choices.find(([, px]) => days * px < gantt.clientWidth * 0.9) ||
    choices[choices.length - 1];
  DAY_PX = selected[1];
  state.zoomLevel = selected[0];
  const interval = document.getElementById("intervalSelect");
  if (interval) interval.value = selected[0];
  const base = activeMinDate();
  const offset =
    Math.round(
      (Date.UTC(min.getFullYear(), min.getMonth(), min.getDate()) -
        Date.UTC(base.getFullYear(), base.getMonth(), base.getDate())) /
        86400000,
    ) * DAY_PX;
  if (state.activeView === "markup") {
    render();
  } else {
    renderGanttHeader();
    renderGanttBody();
    syncHeaderHeights();
  }
  const pane = document.getElementById("ganttPane");
  if (pane) pane.scrollLeft = Math.max(0, offset - 6 * DAY_PX);
  if (state.selected?.key) uxScrollToRow(state.selected.key, false);
}
let uxTaskPanelReturnFocus = null;
function uxCloseTaskPanel() {
  const panel = document.getElementById("uxTaskPanel");
  if (!panel) return;
  panel.remove();
  const previous = uxTaskPanelReturnFocus;
  uxTaskPanelReturnFocus = null;
  if (previous?.isConnected && typeof previous.focus === "function")
    previous.focus({ preventScroll: true });
}
function uxOpenTaskPanel(id) {
  const node = state.byId[String(id)];
  if (!node) return;
  uxCloseTaskPanel();
  uxTaskPanelReturnFocus = document.activeElement;
  const roll = node.children?.length ? rollup(collectLeaves(node)) : node;
  const info =
    state.activeView === "markup" ? state.markupInfo?.[node.id] : null;
  const path = uxTaskTrail(node).map(escapeHtml).join(" › ");
  const panel = document.createElement("aside");
  panel.className = "ux-task-panel";
  panel.id = "uxTaskPanel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Task details");
  const status =
    state.activeView === "markup"
      ? mkSource() === "snapshot"
        ? "Weekly snapshot"
        : "Live preview"
      : "Programme";
  panel.innerHTML = `<div class="ux-task-panel-head"><div><div class="ux-eyebrow">${escapeHtml(status)} · ${uxTaskType(node)}</div><h2>${escapeHtml(node.name)}</h2></div><button type="button" id="uxClosePanel" class="ux-panel-close" aria-label="Close details">×</button></div>
          <div class="ux-task-panel-body"><div class="ux-panel-path">${path}</div>
          <div class="ux-panel-stats"><div><span>Start</span><b>${fmtDate(roll.start) || "—"}</b></div><div><span>Finish</span><b>${fmtDate(roll.finish) || "—"}</b></div><div><span>Progress</span><b>${Number.isFinite(+roll.percent) ? Math.round(+roll.percent) + "%" : "—"}</b></div></div>
          ${info ? `<div class="ux-panel-report"><strong>Progress against live programme</strong><div>Live planned ${info.planned.toFixed(1)}% · Actual ${info.actual.toFixed(1)}%</div>${info.baselinePlanned == null ? "<div>Baseline: not available for this activity</div>" : `<div>${info.baseline.version === "original" ? "Original baseline" : "Latest baseline"} planned ${info.baselinePlanned.toFixed(1)}% · Actual vs baseline ${info.actual - info.baselinePlanned > 0 ? "+" : ""}${(info.actual - info.baselinePlanned).toFixed(1)} percentage points</div>`}<div class="${info.kind === "behind" ? "mk-bad" : "mk-good"}">${info.kind === "behind" ? `${info.daysLate.toFixed(1)} working days behind` : info.kind === "done" ? "Complete" : info.kind === "notstarted" ? "Not started" : "On plan / ahead"}</div></div>` : ""}
          <div class="ux-panel-actions"><button class="btn ui-primary" id="uxPanelGo">Locate in programme</button>
           ${state.activeView === "markup" ? '<button class="btn" id="uxPanelGantt">Open in Gantt</button>' : !node.children?.length && !isReadOnly() ? '<button class="btn" id="uxPanelProgress">Update progress</button>' : ""}
           ${state.activeView === "markup" && !node.children?.length ? '<button class="btn" id="uxPanelComments">View comments</button>' : ""}
          </div><p class="ux-panel-note">${state.activeView === "markup" ? "Actual figures depend on the selected snapshot; live planning comparisons use current dates. The baseline is a separate reference. No changes are made from this panel." : "Select Update progress to edit the existing field; use Save to commit your changes."}</p></div>`;
  document.body.appendChild(panel);
  panel.querySelector("#uxClosePanel")?.focus({ preventScroll: true });
  panel
    .querySelector("#uxClosePanel")
    .addEventListener("click", uxCloseTaskPanel);
  panel.querySelector("#uxPanelGo").addEventListener("click", () => {
    uxCloseTaskPanel();
    uxNavigateToTask(node.id, { openPanel: false });
  });
  panel.querySelector("#uxPanelGantt")?.addEventListener("click", () => {
    uxCloseTaskPanel();
    switchView("gantt");
    uxNavigateToTask(node.id, { openPanel: true });
  });
  panel
    .querySelector("#uxPanelProgress")
    ?.addEventListener("click", () => {
      uxCloseTaskPanel();
      uxNavigateToTask(node.id, { openPanel: false });
      const tr = Array.from(
        document.querySelectorAll("#gridBody tr[data-rowkey]"),
      ).find((row) => row.dataset.rowkey === "leaf:" + node.id);
      const field = tr?.querySelector(
        'td[data-field="percent"] [contenteditable]',
      );
      if (field) {
        field.focus();
        document.getSelection()?.selectAllChildren(field);
      } else
        toast(
          "Show the % Complete column using Columns to edit progress.",
          true,
        );
    });
  panel
    .querySelector("#uxPanelComments")
    ?.addEventListener("click", () => {
      uxCloseTaskPanel();
      mkOpenComments(node.id);
    });
}
function uxCloseSearchResults() {
  const el = document.getElementById("uxSearchResults");
  if (el) {
    el.hidden = true;
    el.innerHTML = "";
  }
  uxNav.results = [];
  uxNav.active = 0;
  uxNav.open = false;
  document
    .getElementById("uxSearch")
    ?.setAttribute("aria-expanded", "false");
}
function uxSearch(query) {
  const el = document.getElementById("uxSearchResults"),
    input = document.getElementById("uxSearch");
  if (!el || !input) return;
  query = String(query || "")
    .trim()
    .toLowerCase();
  if (query.length < 2 || !Object.keys(state.byId).length)
    return uxCloseSearchResults();
  const words = query.split(/\s+/).filter(Boolean);
  const candidates = Object.values(state.byId).filter(
    (node) =>
      (node.resolvedGroup || "").trim().toLowerCase() ===
      DEFAULT_GROUP_NAME,
  );
  const phraseMode = candidates.some((node) =>
    uxTaskTrail(node).join(" ").toLowerCase().includes(query),
  );
  uxNav.results = candidates
    .filter((node) => {
      if (
        (node.resolvedGroup || "").trim().toLowerCase() !==
        DEFAULT_GROUP_NAME
      )
        return false;
      const hay = uxTaskTrail(node).join(" ").toLowerCase();
      return phraseMode
        ? hay.includes(query)
        : words.every((word) => hay.includes(word));
    })
    .sort((a, b) => {
      const an = a.name.toLowerCase(),
        bn = b.name.toLowerCase();
      const score = (n) =>
        n === query
          ? 0
          : n.startsWith(query)
            ? 1
            : n.includes(query)
              ? 2
              : 3;
      return (
        score(an) - score(bn) ||
        uxTaskTrail(a).length - uxTaskTrail(b).length ||
        an.localeCompare(bn)
      );
    })
    .slice(0, 12);
  uxNav.active = 0;
  uxNav.open = true;
  input.setAttribute("aria-expanded", "true");
  // Anchor the results to the toolbar field in viewport coordinates.
  // Its parent is horizontally scrollable, so an absolute popup clips.
  const anchor =
    input.closest(".ux-search-wrap")?.getBoundingClientRect() ||
    input.getBoundingClientRect();
  const popupWidth = Math.min(
    500,
    Math.max(300, anchor.width),
    window.innerWidth - 16,
  );
  const left = Math.max(
    8,
    Math.min(anchor.left, window.innerWidth - popupWidth - 8),
  );
  el.style.left = left + "px";
  el.style.top = Math.round(anchor.bottom + 5) + "px";
  el.style.width = popupWidth + "px";
  el.style.maxHeight =
    Math.max(
      110,
      Math.min(340, window.innerHeight - anchor.bottom - 16),
    ) + "px";
  el.hidden = false;
  el.innerHTML = uxNav.results.length
    ? uxNav.results
        .map(
          (node, i) =>
            `<button type="button" role="option" class="ux-search-result ${i === 0 ? "active" : ""}" data-id="${escapeHtml(node.id)}" aria-selected="${i === 0}"><span class="ux-result-type">${uxTaskType(node)}</span><strong>${escapeHtml(node.name)}</strong><small>${uxTaskTrail(node).slice(0, -1).map(escapeHtml).join(" › ")}</small></button>`,
        )
        .join("")
    : '<div class="ux-search-empty">No matching areas or tasks</div>';
}
function uxMoveSearch(delta) {
  if (!uxNav.results.length) return;
  uxNav.active = Math.max(
    0,
    Math.min(uxNav.results.length - 1, uxNav.active + delta),
  );
  document.querySelectorAll(".ux-search-result").forEach((el, i) => {
    el.classList.toggle("active", i === uxNav.active);
    el.setAttribute("aria-selected", String(i === uxNav.active));
  });
}
function uxSyncNavigationLabel() {
  const el = document.getElementById("uxSelectionLabel");
  if (!el) return;
  const node = state.selected?.nodeId
    ? state.byId[state.selected.nodeId]
    : null;
  el.textContent = node ? node.name : "";
  el.title = node ? uxTaskTrail(node).join(" › ") : "";
}
function uxInitNavigation() {
  const search = document.querySelector(".ux-search-wrap");
  const input = search.querySelector("input");
  input.addEventListener("input", () => {
    uxSearch(input.value);
    if (uxNav.filterTimer) clearTimeout(uxNav.filterTimer);
    // Debounce large programme redraws while keeping suggestions instant.
    uxNav.filterTimer = setTimeout(() => {
      uxNav.filterTimer = null;
      uxApplySearchFilter(input.value);
    }, 110);
  });
  search.querySelector("#uxClearSearch").addEventListener("click", () => {
    uxClearSearchFilter();
    input.focus();
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      uxMoveSearch(ev.key === "ArrowDown" ? 1 : -1);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      if (uxNav.results[uxNav.active]) {
        if (uxNav.filterTimer) clearTimeout(uxNav.filterTimer);
        uxNav.filterTimer = null;
        uxApplySearchFilter(input.value);
        uxNavigateToTask(uxNav.results[uxNav.active].id);
      }
    } else if (ev.key === "Escape") {
      if (input.value) uxClearSearchFilter();
      else uxCloseSearchResults();
      input.blur();
    }
  });
  search
    .querySelector("#uxSearchResults")
    .addEventListener("click", (ev) => {
      const item = ev.target.closest("button[data-id]");
      if (item) {
        if (uxNav.filterTimer) clearTimeout(uxNav.filterTimer);
        uxNav.filterTimer = null;
        uxApplySearchFilter(input.value);
        uxNavigateToTask(item.dataset.id);
      }
    });
  document.addEventListener("pointerdown", (ev) => {
    if (!search.contains(ev.target)) uxCloseSearchResults();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      uxCloseTaskPanel();
      uxCloseSearchResults();
    }
  });
  document.getElementById("uxToday").addEventListener("click", uxGoToday);
  document
    .getElementById("uxFit")
    .addEventListener("click", uxFitSelectedArea);
  document.getElementById("uxIds").addEventListener("click", (ev) => {
    const shown = document.body.classList.toggle("ux-show-ids");
    ev.currentTarget.setAttribute("aria-pressed", String(shown));
    ev.currentTarget.textContent = shown ? "Hide IDs" : "Show IDs";
    try {
      localStorage.setItem("planner_show_ids", shown ? "1" : "0");
    } catch (_) {}
    measureRowOffsets();
    if (document.getElementById("ganttBody")) {
      if (state.activeView === "markup") render();
      else {
        renderGanttBody();
        syncHeaderHeights();
      }
    }
  });
  try {
    const show = localStorage.getItem("planner_show_ids") === "1";
    document.body.classList.toggle("ux-show-ids", show);
    document.getElementById("uxIds").textContent = show
      ? "Hide IDs"
      : "Show IDs";
    document
      .getElementById("uxIds")
      .setAttribute("aria-pressed", String(show));
  } catch (_) {}
  uxSyncNavigationLabel();
}
// Capture a single content-space anchor before changing views. Both charts
// use the same task row keys, but can have different chart heights, widths,
// date origins and on-screen zoom levels.
function uxCaptureProgrammeViewport() {
  const grid = document.getElementById("gridPaneEl");
  const chart = document.getElementById("ganttPane");
  if (!grid || !chart) return null;
  const rows =
    state.activeView === "markup"
      ? state.markupRows || state.rows
      : activeRows();
  const focusY = Math.min(
    grid.clientHeight * 0.42,
    grid.clientHeight / 2,
  );
  const focusRow = Math.max(
    0,
    Math.min(
      rows.length - 1,
      Math.floor((grid.scrollTop + focusY) / UX_ROW_PX),
    ),
  );
  const dateOrigin = activeMinDate();
  const validOrigin =
    dateOrigin instanceof Date && Number.isFinite(dateOrigin.getTime());
  return {
    keys: rows.map((row) => row.key),
    focusRow,
    rowFraction: (grid.scrollTop + focusY) / UX_ROW_PX - focusRow,
    date: validOrigin
      ? dateOrigin.getTime() +
        ((chart.scrollLeft + chart.clientWidth * 0.5) / DAY_PX) * 86400000
      : null,
    zoom: workspaceZoom,
  };
}
function uxApplyProgrammeViewport(anchor) {
  if (!anchor) return;
  const grid = document.getElementById("gridPaneEl");
  const chart = document.getElementById("ganttPane");
  if (!grid || !chart) return;
  const rows =
    state.activeView === "markup"
      ? state.markupRows || state.rows
      : activeRows();
  if (!rows.length) return;

  // Locate the same row; when Behind plan removes that row, fall back to
  // the nearest row that appears in both views rather than resetting.
  const targetKeys = new Map(rows.map((row, index) => [row.key, index]));
  let targetRow = targetKeys.get(anchor.keys[anchor.focusRow]);
  if (targetRow == null) {
    for (let distance = 1; distance < anchor.keys.length; distance++) {
      const before = anchor.focusRow - distance;
      const after = anchor.focusRow + distance;
      if (before >= 0 && targetKeys.has(anchor.keys[before])) {
        targetRow = targetKeys.get(anchor.keys[before]);
        break;
      }
      if (
        after < anchor.keys.length &&
        targetKeys.has(anchor.keys[after])
      ) {
        targetRow = targetKeys.get(anchor.keys[after]);
        break;
      }
      if (before < 0 && after >= anchor.keys.length) break;
    }
  }
  if (targetRow == null)
    targetRow = Math.min(anchor.focusRow, rows.length - 1);
  const focusY = Math.min(
    grid.clientHeight * 0.42,
    grid.clientHeight / 2,
  );
  const desiredTop =
    (targetRow + anchor.rowFraction) * UX_ROW_PX - focusY;
  grid.scrollTop = Math.max(
    0,
    Math.min(desiredTop, grid.scrollHeight - grid.clientHeight),
  );
  chart.scrollTop = grid.scrollTop;

  // Match the date at the horizontal centre, not the old pixel offset.
  // Marked-up can extend further back than Gantt for baseline dates.
  const origin = activeMinDate();
  if (
    anchor.date != null &&
    origin instanceof Date &&
    Number.isFinite(origin.getTime())
  ) {
    const desiredLeft =
      ((anchor.date - origin.getTime()) / 86400000) * DAY_PX -
      chart.clientWidth * 0.5;
    chart.scrollLeft = Math.max(
      0,
      Math.min(desiredLeft, chart.scrollWidth - chart.clientWidth),
    );
  }
  // Immediately materialise the correct virtualised task rows.
  uxVirtualRowsUpdate();
}
function switchView(e) {
  if (isReadOnly() && "gantt" !== e) {
    toast(
      "Other views are unavailable when reviewing a historical revision.",
      !0,
    );
    return;
  }
  if (state.activeView === e) return;
  const viewportAnchor = uxCaptureProgrammeViewport();
  uxRememberViewScroll();
  uxCloseTaskPanel();
  state.activeView = e;
  // Carry the magnification across as well: a tab switch should not
  // change the scale of the programme the user was inspecting.
  const viewZoom = Math.max(
    0.2,
    Math.min(1.5, viewportAnchor?.zoom ?? workspaceZoomByView[e] ?? 1),
  );
  workspaceZoomByView[e] = viewZoom;
  workspaceZoom = 1;
  document
    .getElementById("workspace")
    ?.style.setProperty("--workspace-zoom", "1");
  document
    .querySelectorAll(".viewrail .vitem[data-view]")
    .forEach((t) => t.classList.toggle("active", t.dataset.view === e));
  if (e === "markup") state.markupScrolled = true;
  render();

  workspaceZoom = viewZoom;

  const workspaceEl = document.getElementById("workspace");

  workspaceEl?.style.setProperty(
    "--workspace-zoom",
    e === "markup" ? "1" : String(viewZoom),
  );

  workspaceEl?.style.setProperty(
    "--markup-gantt-zoom",
    e === "markup" ? String(viewZoom) : "1",
  );

  uxApplyProgrammeViewport(viewportAnchor);
  uxSyncSelection();
  uxSyncNavigationLabel();
  document.dispatchEvent(new CustomEvent("planner:view-changed"));
}
function updateGroupFilterLabel() {
  const e = document.getElementById("groupFilterBtn"),
    t = state.allGroupTitles.length,
    a = state.selectedGroups.size;
  e.textContent = a === t ? "🔽 Groups: All" : `🔽 Groups: ${a}/${t}`;
}
function updateAreaScopeFilterLabel() {
  const btn = document.getElementById("taskFilterBtn");
  if (!btn) return;
  const selected = state.taskFilter.scopeRoots;
  const count = selected === null ? 0 : selected.size;
  const departments = state.taskFilter.departments;
  const active =
    selected !== null ||
    departments !== null ||
    !state.taskFilter.showCompleted ||
    !state.taskFilter.showIncomplete ||
    !!state.taskFilter.dateFrom ||
    !!state.taskFilter.dateTo;
  btn.textContent = active
    ? `🔍 Filter${count ? ` (${count})` : " •"}`
    : "🔍 Filter";
  btn.classList.toggle("ui-primary", active);
  btn.title =
    selected === null
      ? "Filter programme by area, scope, progress and dates"
      : `${count} activities selected · affects Gantt and Marked-up`;
}
function openAreaScopeFilterPicker(anchor) {
  closeDatePicker();
  const filter = state.taskFilter;
  const packages = Object.values(state.byId).filter(
    (node) =>
      !node.parentId &&
      String(node.resolvedGroup || "")
        .trim()
        .toLowerCase() === DEFAULT_GROUP_NAME,
  );
  // Build a LOCATION/SCOPE navigation tree from package titles, rather
  // than showing the packages themselves. Package descendants remain in
  // the selection but are not additional choices in the picker.
  const roots = [];
  const pickerNodes = new Map();
  const syntheticNodes = new Map();
  const getBranch = (parent, type, label, key) => {
    const path = (parent?._path || "") + "/" + type + ":" + key;
    let node = syntheticNodes.get(path);
    if (!node) {
      node = {
        id: "ux:" + path,
        name: label,
        children: [],
        _path: path,
        _leafIds: [],
      };
      syntheticNodes.set(path, node);
      pickerNodes.set(String(node.id), node);
      (parent ? parent.children : roots).push(node);
    }
    return node;
  };
  for (const pkg of packages) {
    const name = String(pkg.name || "").trim();
    const match = name.match(/^(.+?)\s*[-–—]\s*(.+)$/);
    const area =
      (match ? match[1] : name).replace(/^area\s*[:#-]\s*/i, "").trim() ||
      "Unspecified area";
    const scope = (match ? match[2] : "General scope")
      .replace(/^scope\s*[:#-]\s*/i, "")
      .trim();
    // '/' and '>' represent nested locations when present in the area.
    const areaParts = area.split(/\s*(?:\/|>)\s*/).filter(Boolean);
    let parent = null;
    for (const part of areaParts.length ? areaParts : [area]) {
      parent = getBranch(parent, "area", part, part.toLocaleLowerCase());
    }
    const scopeNode = getBranch(
      parent,
      "scope",
      scope,
      scope.toLocaleLowerCase(),
    );
    scopeNode._leafIds.push(
      ...collectLeaves(pkg).map((leaf) => String(leaf.id)),
    );
  }
  const allLeaves = packages.flatMap(collectLeaves);
  const allIds = new Set(allLeaves.map((node) => String(node.id)));
  const selected = new Set(
    filter.scopeRoots === null
      ? allIds
      : [...filter.scopeRoots].filter((id) => allIds.has(id)),
  );
  const leafCache = new Map();
  const descendants = (node) => {
    const id = String(node.id);
    if (!leafCache.has(id)) {
      leafCache.set(
        id,
        node.children?.length
          ? node.children.flatMap(descendants)
          : node._leafIds || [id],
      );
    }
    return leafCache.get(id);
  };
  roots.forEach(descendants);

  const popup = document.createElement("div");
  popup.className = "datepicker-popup ux-hierarchy-filter";
  popup.setAttribute("role", "dialog");
  popup.setAttribute("aria-label", "Programme filters");
  const rect = anchor.getBoundingClientRect();
  popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 380))}px`;
  popup.style.top = `${Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 350))}px`;
  document.body.appendChild(popup);
  openPicker = popup;

  popup.innerHTML = `
          <div class="ux-filter-head">
            <strong>Filter programme</strong>
            <button type="button" class="ux-filter-close" aria-label="Close filters">×</button>
          </div>
          <div class="ux-filter-desc">Select Areas / Scopes and departments independently. Both filters apply to Gantt and Marked-up.</div>
          <input id="scopeSearch" type="search" placeholder="Search areas, subareas or scopes…" aria-label="Search programme hierarchy">
          <div class="ux-filter-actions">
            <button type="button" class="btn" id="scopeAll">Select all</button>
            <button type="button" class="btn" id="scopeClear">Clear</button>
            <span id="scopeCount" aria-live="polite"></span>
          </div>
          <div id="scopeList" class="ux-filter-tree" role="group" aria-label="Programme hierarchy"></div>
          <div class="ux-filter-options">
            <strong>Department</strong>
            <label><input type="checkbox" data-dept="design"> Design</label>
            <label><input type="checkbox" data-dept="commercial"> Commercial</label>
            <label><input type="checkbox" data-dept="installation"> Installation</label>
            <label><input type="checkbox" data-dept="other"> Other / unclassified</label>
            <strong>Progress</strong>
            <label><input type="checkbox" id="filtCompleted" ${filter.showCompleted ? "checked" : ""}> Completed</label>
            <label><input type="checkbox" id="filtIncomplete" ${filter.showIncomplete ? "checked" : ""}> Incomplete</label>
            <strong>Date range</strong>
            <div class="ux-filter-dates">
              <input type="date" id="filtFrom" aria-label="From date" value="${filter.dateFrom ? localISO(filter.dateFrom) : ""}">
              <input type="date" id="filtTo" aria-label="To date" value="${filter.dateTo ? localISO(filter.dateTo) : ""}">
            </div>
            <button type="button" class="btn" id="filtClearDates">Clear dates</button>
          </div>
          <div class="ux-filter-footer">
            <button type="button" class="btn" id="filtReset">Reset all filters</button>
            <button type="button" class="btn ui-primary" id="filtDone">Done</button>
          </div>`;

  const deptInputs = [...popup.querySelectorAll("input[data-dept]")];
  const selectedDepartments = new Set(
    filter.departments || [
      "design",
      "commercial",
      "installation",
      "other",
    ],
  );
  const updateDepartmentInputs = () => {
    deptInputs.forEach((input) => {
      input.checked = selectedDepartments.has(input.dataset.dept);
    });
  };
  updateDepartmentInputs();
  const list = popup.querySelector("#scopeList");
  const search = popup.querySelector("#scopeSearch");
  const expanded = new Set();
  const normalize = (value) => String(value || "").toLocaleLowerCase();
  const matchMemo = new Map();
  const matchesSearch = (node, query) => {
    if (!query) return true;
    const id = String(node.id);
    if (matchMemo.has(id)) return matchMemo.get(id);
    const found =
      normalize(node.name).includes(query) ||
      (node.children || []).some((child) => matchesSearch(child, query));
    matchMemo.set(id, found);
    return found;
  };
  const selectionStatus = (node) => {
    const leaves = descendants(node);
    let number = 0;
    for (const id of leaves) if (selected.has(id)) number++;
    return { total: leaves.length, count: number };
  };
  const draw = () => {
    const query = normalize(search.value).trim();
    matchMemo.clear();
    const parts = [];
    const add = (node, depth) => {
      if (!matchesSearch(node, query)) return;
      const id = String(node.id);
      const children = node.children || [];
      const hasChildren = children.length > 0;
      const open = query ? true : expanded.has(id);
      const status = selectionStatus(node);
      const label = escapeHtml(node.name || "Untitled");
      parts.push(`<div class="ux-filter-node" style="--depth:${depth}">
              ${hasChildren ? `<button type="button" class="ux-filter-chevron" data-expand="${escapeHtml(id)}" aria-label="${open ? "Collapse" : "Expand"} ${label}" aria-expanded="${open}">${open ? "▾" : "▸"}</button>` : '<span class="ux-filter-chevron-spacer"></span>'}
              <label title="${label}">
                <input type="checkbox" data-node="${escapeHtml(id)}" ${status.count === status.total ? "checked" : ""} data-partial="${status.count > 0 && status.count < status.total ? "true" : "false"}">
                <span>${label}</span>
              </label>
            </div>`);
      if (hasChildren && open) {
        for (const child of children) add(child, depth + 1);
      }
    };
    for (const root of roots) add(root, 0);
    list.innerHTML =
      parts.join("") ||
      '<p class="ux-filter-none">No matching programme items</p>';
    for (const input of list.querySelectorAll(
      'input[data-partial="true"]',
    )) {
      input.indeterminate = true;
    }
    popup.querySelector("#scopeCount").textContent =
      `${selected.size.toLocaleString()} / ${allIds.size.toLocaleString()} activities`;
  };
  const apply = () => {
    filter.scopeRoots =
      selected.size === allIds.size ? null : new Set(selected);
    filter.departments =
      selectedDepartments.size === 4
        ? null
        : new Set(selectedDepartments);
    updateAreaScopeFilterLabel();
    requestStructureRender();
  };
  deptInputs.forEach((input) =>
    input.addEventListener("change", () => {
      input.checked
        ? selectedDepartments.add(input.dataset.dept)
        : selectedDepartments.delete(input.dataset.dept);
      apply();
    }),
  );
  search.addEventListener("input", draw);
  list.addEventListener("click", (event) => {
    const chevron = event.target.closest("button[data-expand]");
    if (!chevron) return;
    const id = chevron.dataset.expand;
    expanded.has(id) ? expanded.delete(id) : expanded.add(id);
    draw();
  });
  list.addEventListener("change", (event) => {
    const input = event.target.closest("input[data-node]");
    if (!input) return;
    const node = pickerNodes.get(input.dataset.node);
    if (!node) return;
    const ids = descendants(node);
    for (const id of ids)
      input.checked ? selected.add(id) : selected.delete(id);
    draw();
    apply();
  });
  popup.querySelector("#scopeAll").onclick = () => {
    selected.clear();
    allIds.forEach((id) => selected.add(id));
    draw();
    apply();
  };
  popup.querySelector("#scopeClear").onclick = () => {
    selected.clear();
    draw();
    apply();
  };
  const applyOptions = () => {
    filter.showCompleted = popup.querySelector("#filtCompleted").checked;
    filter.showIncomplete =
      popup.querySelector("#filtIncomplete").checked;
    const from = popup.querySelector("#filtFrom").value;
    const to = popup.querySelector("#filtTo").value;
    filter.dateFrom = from ? new Date(`${from}T00:00:00`) : null;
    filter.dateTo = to ? new Date(`${to}T23:59:59`) : null;
    apply();
  };
  ["filtCompleted", "filtIncomplete", "filtFrom", "filtTo"].forEach(
    (id) =>
      popup
        .querySelector("#" + id)
        .addEventListener("change", applyOptions),
  );
  popup.querySelector("#filtClearDates").onclick = () => {
    popup.querySelector("#filtFrom").value = "";
    popup.querySelector("#filtTo").value = "";
    applyOptions();
  };
  popup.querySelector("#filtReset").onclick = () => {
    selected.clear();
    allIds.forEach((id) => selected.add(id));
    popup.querySelector("#filtCompleted").checked = true;
    popup.querySelector("#filtIncomplete").checked = true;
    popup.querySelector("#filtFrom").value = "";
    popup.querySelector("#filtTo").value = "";
    filter.showCompleted = filter.showIncomplete = true;
    filter.dateFrom = filter.dateTo = null;
    selectedDepartments.clear();
    ["design", "commercial", "installation", "other"].forEach((dept) =>
      selectedDepartments.add(dept),
    );
    updateDepartmentInputs();
    search.value = "";
    expanded.clear();
    draw();
    apply();
  };
  popup.querySelector("#filtDone").onclick = closeDatePicker;
  popup.querySelector(".ux-filter-close").onclick = closeDatePicker;
  setTimeout(
    () =>
      document.addEventListener("mousedown", onDocClickForPicker, true),
    0,
  );
  draw();
}

function openGroupFilterPicker(e) {
  closeDatePicker();
  const t = e.getBoundingClientRect(),
    a = document.createElement("div");
  ((a.className = "datepicker-popup"),
    (a.style.top = t.bottom + 4 + "px"),
    (a.style.left = Math.min(t.left, window.innerWidth - 240) + "px"),
    (a.style.width = "230px"),
    document.body.appendChild(a),
    (openPicker = a));
  let n = new Set(state.selectedGroups);
  ((pickerOnClose = async () => {
    ((state.selectedGroups = n),
      buildScheduleAndRows(),
      render(),
      updateGroupFilterLabel());
    const e = state.allGroupTitles.every((e) => n.has(e));
    state.groupPref = e
      ? { mode: "all" }
      : { mode: "some", groups: [...n] };
    try {
      await monday.storage.instance.setItem(
        `groupsel_${state.boardId}`,
        JSON.stringify(state.groupPref),
      );
    } catch (e) {}
  }),
    (function e() {
      ((a.innerHTML = `\n      <div class="upd-title">Filter by Group</div>\n      <div class="rp-list" style="max-height:200px;overflow-y:auto;">\n        ${state.allGroupTitles.map((e) => `<label style="display:flex;align-items:center;gap:6px;padding:4px 2px;font-size:12px;cursor:pointer;">\n          <input type="checkbox" data-g="${escapeHtml(e)}" ${n.has(e) ? "checked" : ""}> ${escapeHtml(e)}\n        </label>`).join("")}\n      </div>\n      <div style="display:flex;justify-content:space-between;margin-top:6px;">\n        <span class="dp-clear" id="grpAll">Select all</span>\n        <span class="dp-clear" id="grpNone">Clear all</span>\n      </div>\n      <div class="dp-clear" id="grpDone" style="margin-top:8px;">Done</div>`),
        a.querySelectorAll("input[type=checkbox]").forEach((e) => {
          e.addEventListener("change", () => {
            e.checked ? n.add(e.dataset.g) : n.delete(e.dataset.g);
          });
        }),
        (a.querySelector("#grpAll").onclick = () => {
          (state.allGroupTitles.forEach((e) => n.add(e)), e());
        }),
        (a.querySelector("#grpNone").onclick = () => {
          (n.clear(), e());
        }),
        (a.querySelector("#grpDone").onclick = () => closeDatePicker()));
    })(),
    setTimeout(
      () =>
        document.addEventListener("mousedown", onDocClickForPicker, !0),
      0,
    ));
}
function openColumnsPicker(e) {
  closeDatePicker();
  const t = e.getBoundingClientRect(),
    a = document.createElement("div");
  ((a.className = "datepicker-popup"),
    (a.style.top = t.bottom + 4 + "px"),
    (a.style.left = Math.min(t.left, window.innerWidth - 240) + "px"),
    (a.style.width = "230px"),
    document.body.appendChild(a),
    (openPicker = a));
  const n = toggleableColumnList();
  let s = new Set(state.hiddenColumns);
  ((pickerOnClose = async () => {
    const e = new Set(boardReadColumnIds());
    ((state.hiddenColumns = s),
      boardReadColumnIds().some((t) => !e.has(t))
        ? loadTasks(!0)
        : render());
    try {
      await monday.storage.instance.setItem(
        `colhidden_${state.boardId}`,
        JSON.stringify([...state.hiddenColumns]),
      );
    } catch (e) {}
    try {
      await monday.storage.instance.setItem(
        `colmsid_${state.boardId}`,
        state.hiddenColumns.has("msid") ? "0" : "1",
      );
    } catch (e) {}
  }),
    (function e() {
      ((a.innerHTML = `\n      <div class="upd-title">Show/hide columns</div>\n      <div class="rp-list" style="max-height:220px;overflow-y:auto;">\n        ${n.map((e) => `<label style="display:flex;align-items:center;gap:6px;padding:4px 2px;font-size:12px;cursor:pointer;">\n          <input type="checkbox" data-c="${escapeHtml(e.key)}" ${s.has(e.key) ? "" : "checked"}> ${escapeHtml(e.label)}\n        </label>`).join("")}\n      </div>\n      <div style="display:flex;justify-content:space-between;margin-top:6px;">\n        <span class="dp-clear" id="colAll">Show all</span>\n        <span class="dp-clear" id="colNone">Hide all</span>\n      </div>\n      <div class="dp-clear" id="colDone" style="margin-top:8px;">Done</div>`),
        a.querySelectorAll("input[type=checkbox]").forEach((e) => {
          e.addEventListener("change", () => {
            e.checked ? s.delete(e.dataset.c) : s.add(e.dataset.c);
          });
        }),
        (a.querySelector("#colAll").onclick = () => {
          (s.clear(), e());
        }),
        (a.querySelector("#colNone").onclick = () => {
          (n.forEach((e) => s.add(e.key)), e());
        }),
        (a.querySelector("#colDone").onclick = () => closeDatePicker()));
    })(),
    setTimeout(
      () =>
        document.addEventListener("mousedown", onDocClickForPicker, !0),
      0,
    ));
}
(document
  .querySelectorAll(".viewrail .vitem[data-view]")
  .forEach((e) =>
    e.addEventListener("click", () => switchView(e.dataset.view)),
  ),
  document
    .getElementById("intervalSelect")
    .addEventListener("change", (e) => {
      const newZoom = e.target.value;

      if (newZoom === state.zoomLevel) return;

      const ganttPane = document.getElementById("ganttPane");
      const oldDayPx = DAY_PX;
      const oldScrollLeft = ganttPane ? ganttPane.scrollLeft : 0;

      state.zoomLevel = newZoom;
      DAY_PX = ZOOM_LEVELS[newZoom];

      if (state.activeView === "gantt" && ganttPane) {
        renderGanttHeader();
        renderGanttBody();
        syncHeaderHeights();

        ganttPane.scrollLeft = oldScrollLeft * (DAY_PX / oldDayPx);
      } else if (state.activeView === "markup") {
        render();
      }
    }),
  document
    .getElementById("taskFilterBtn")
    .addEventListener("click", (e) =>
      openAreaScopeFilterPicker(e.currentTarget),
    ),
  document
    .getElementById("groupFilterBtn")
    .addEventListener("click", (e) =>
      openGroupFilterPicker(e.currentTarget),
    ),
  document
    .getElementById("columnsBtn")
    .addEventListener("click", (e) =>
      openColumnsPicker(e.currentTarget),
    ));
const SORT_LABELS = {
  programme: "Programme order",
  area: "Area",
  name: "Name A–Z",
  start: "Start date",
  finish: "Finish date",
  progress: "Progress (lowest)",
  delay: "Duration (longest)",
};
function updateSortLabel() {
  const e = document.getElementById("sortBtn");
  e &&
    (e.textContent = "⇅ Sort: " + SORT_LABELS[state.sortMode || "area"]);
}
function openSortPicker(e) {
  closeDatePicker();
  const t = e.getBoundingClientRect(),
    a = document.createElement("div");
  ((a.className = "datepicker-popup"),
    (a.style.top = t.bottom + 4 + "px"),
    (a.style.left = Math.min(t.left, window.innerWidth - 290) + "px"),
    (a.style.width = "280px"),
    document.body.appendChild(a),
    (openPicker = a));
  const n = (e, t, a) =>
    `<label style="display:flex;gap:8px;padding:6px 2px;font-size:12px;cursor:pointer;align-items:flex-start;">\n      <input type="radio" name="sortMode" value="${e}" ${state.sortMode === e ? "checked" : ""} style="margin-top:2px">\n      <span><b>${t}</b><br><span style="color:var(--text-dim)">${a}</span></span></label>`;
  ((a.innerHTML = `<div class="upd-title">Sort rows</div>\n    ${n("area", "Area (default)", "Group programme packages by area.")}\n    ${n("programme", "Programme order", "Original imported sequence.")}\n    ${n("name", "Name A–Z", "Alphabetical order within each parent.")}\n    ${n("start", "Start date", "Earliest scheduled start first.")}\n    ${n("finish", "Finish date", "Earliest scheduled finish first.")}\n    ${n("progress", "Progress (lowest)", "Least completed work first.")}\n    ${n("delay", "Duration (longest)", "Longest scheduled activities first.")}\n    <div style="font-size:11px;color:var(--text-dim);margin-top:6px;">Hierarchy remains intact; programme IDs and dependencies are unchanged.</div>\n    <div class="dp-clear" id="sortDone" style="margin-top:8px;">Done</div>`),
    a.querySelectorAll('input[name="sortMode"]').forEach((e) =>
      e.addEventListener("change", async () => {
        ((state.sortMode = Object.hasOwn(SORT_LABELS, e.value)
          ? e.value
          : "area"),
          updateSortLabel(),
          requestStructureRender());
        try {
          await monday.storage.instance.setItem(
            `sortmode_${state.boardId}`,
            state.sortMode,
          );
        } catch (e) {}
      }),
    ),
    (a.querySelector("#sortDone").onclick = () => closeDatePicker()),
    setTimeout(
      () =>
        document.addEventListener("mousedown", onDocClickForPicker, !0),
      0,
    ));
}
document
  .getElementById("sortBtn")
  .addEventListener("click", (e) => openSortPicker(e.currentTarget));

// Coalesce hierarchy changes and retain the task/date the user was viewing.
let structureRenderFrame = 0;
function requestStructureRender() {
  if (structureRenderFrame) cancelAnimationFrame(structureRenderFrame);
  structureRenderFrame = requestAnimationFrame(() => {
    structureRenderFrame = 0;
    const viewportAnchor = uxCaptureProgrammeViewport();
    const markupRoot = document.getElementById("mkRoot");
    const pageScrollTop = markupRoot ? markupRoot.scrollTop : null;
    buildScheduleAndRows(true);
    render();
    if (viewportAnchor) uxApplyProgrammeViewport(viewportAnchor);
    if (pageScrollTop !== null) {
      const restoredRoot = document.getElementById("mkRoot");
      if (restoredRoot) restoredRoot.scrollTop = pageScrollTop;
    }
  });
}
// Shared task hierarchy: both views use state.collapsed and state.rows.
function setAllHierarchyExpanded(expand) {
  if (!Array.isArray(state.tasks) || !state.tasks.length) return;
  closeDatePicker();
  const collapsed = new Set();
  if (!expand) {
    for (const group of state.allGroupTitles) {
      collapsed.add("group:" + group);
    }
    const visit = (nodes) => {
      for (const node of nodes || []) {
        if (node.children?.length) {
          collapsed.add("node:" + node.id);
          visit(node.children);
        }
      }
    };
    visit(Object.values(state.byId).filter((node) => !node.parentId));
  }
  state.collapsed = collapsed;
  // Prevent Behind plan's saved expansion state overriding a manual choice.
  state.mkPreviousCollapsed = null;
  syncHierarchyToggleButton();
  requestStructureRender();
}
function hierarchyHasVisibleCollapse() {
  if (!state.collapsed || !state.collapsed.size) return false;
  for (const key of state.collapsed) {
    if (key.startsWith("group:")) {
      if (state.selectedGroups.has(key.slice(6))) return true;
    } else if (key.startsWith("node:")) {
      const node = state.byId[key.slice(5)];
      if (
        node &&
        state.selectedGroups.has(node.resolvedGroup || "Ungrouped")
      )
        return true;
    }
  }
  return false;
}
function syncHierarchyToggleButton() {
  const button = document.getElementById("hierarchyToggleBtn");
  if (!button) return;
  const hasData = Object.keys(state.byId || {}).length > 0;
  const shouldExpand = hierarchyHasVisibleCollapse() || !hasData;
  button.disabled = !hasData;
  button.textContent = shouldExpand ? "▾ Expand all" : "▸ Collapse all";
  button.title = shouldExpand
    ? "Expand all areas, scopes and tasks"
    : "Collapse all areas, scopes and tasks";
  button.setAttribute("aria-label", button.title);
}
document
  .getElementById("hierarchyToggleBtn")
  .addEventListener("click", () => {
    const shouldExpand = hierarchyHasVisibleCollapse();
    setAllHierarchyExpanded(shouldExpand);
  });

const PANE_DEFAULT = { gantt: 520, markup: 470 };
function paneKey() {
  return "markup" === state.activeView ? "markup" : "gantt";
}
function setPaneWidth(e, t) {
  const a = document.getElementById("gridPaneEl");
  if (!a) return;
  const n = document.getElementById("workspace"),
    s = Math.max(220, (n ? n.clientWidth : 1200) - 240),
    o = Math.round(Math.min(Math.max(e, 220), s));
  if (
    ((a.style.width = o + "px"),
    "markup" === paneKey()
      ? (state.markupGridWidth = o)
      : (state.gridPaneWidth = o),
    t)
  ) {
    const t =
      "markup" === paneKey()
        ? `mkpanewidth_${state.boardId}`
        : `panewidth_${state.boardId}`;
    try {
      monday.storage.instance.setItem(t, String(o));
    } catch (e) {}
  }
  "function" == typeof syncHeaderHeights && syncHeaderHeights();
}
(document.addEventListener("pointerdown", (e) => {
  const t = e.target.closest && e.target.closest(".pane-resizer");
  if (!t || 0 !== e.button) return;
  const a = document.getElementById("gridPaneEl");
  if (!a) return;
  e.preventDefault();
  const n = e.clientX,
    s = a.getBoundingClientRect().width / getWorkspaceZoom();
  (t.classList.add("resizing"),
    document.body.classList.add("pane-resizing"));
  try {
    t.setPointerCapture(e.pointerId);
  } catch (e) {}
  const o = (e) =>
      setPaneWidth(s + (e.clientX - n) / getWorkspaceZoom(), !1),
    r = (e) => {
      (t.removeEventListener("pointermove", o),
        t.removeEventListener("pointerup", r),
        t.removeEventListener("pointercancel", r),
        t.classList.remove("resizing"),
        document.body.classList.remove("pane-resizing"),
        setPaneWidth(s + (e.clientX - n) / getWorkspaceZoom(), !0));
    };
  (t.addEventListener("pointermove", o),
    t.addEventListener("pointerup", r),
    t.addEventListener("pointercancel", r));
}),
  document.addEventListener("dblclick", (e) => {
    e.target.closest &&
      e.target.closest(".pane-resizer") &&
      setPaneWidth(PANE_DEFAULT[paneKey()], !0);
  }),
  boot());
let dragState = null;

// Gantt chart click-and-drag navigation
document
  .getElementById("workspace")
  .addEventListener("pointerdown", (e) => {
    const pane = e.target.closest("#ganttPane");

    if (!pane || e.button !== 0) return;

    // Preserve existing task editing and interactive controls
    if (e.target.closest("[data-drag], button, input, select, a")) return;

    e.preventDefault();

    const startX = e.clientX;
    const startY = e.clientY;
    const startLeft = pane.scrollLeft;
    const startTop = pane.scrollTop;

    pane.classList.add("gantt-panning");

    pane.setPointerCapture(e.pointerId);

    const onMove = (event) => {
      const zoom = getWorkspaceZoom();

      pane.scrollLeft = startLeft - (event.clientX - startX) / zoom;

      pane.scrollTop = startTop - (event.clientY - startY) / zoom;
    };

    const onEnd = () => {
      pane.removeEventListener("pointermove", onMove);
      pane.removeEventListener("pointerup", onEnd);
      pane.removeEventListener("pointercancel", onEnd);

      pane.classList.remove("gantt-panning");

      if (pane.hasPointerCapture(e.pointerId)) {
        pane.releasePointerCapture(e.pointerId);
      }
    };

    pane.addEventListener("pointermove", onMove);
    pane.addEventListener("pointerup", onEnd);
    pane.addEventListener("pointercancel", onEnd);
  });
// Shift + wheel: horizontal timeline scaling.
let timelineZoomFrame = 0;
let timelineZoomDelta = 0;

document.addEventListener(
  "wheel",
  (event) => {
    if (!event.shiftKey || event.ctrlKey || event.metaKey) return;

    if (!["gantt", "markup"].includes(state.activeView)) return;

    const pane = document.getElementById("ganttPane");
    if (!pane || !pane.contains(event.target)) return;

    event.preventDefault();

    timelineZoomDelta +=
      (event.deltaY || event.deltaX) *
      (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1);

    if (timelineZoomFrame) return;

    timelineZoomFrame = requestAnimationFrame(() => {
      timelineZoomFrame = 0;

      const delta = timelineZoomDelta;
      timelineZoomDelta = 0;

      if (pane !== document.getElementById("ganttPane")) return;

      const oldDayPx = DAY_PX;
      const newDayPx = Math.max(
        0.75,
        Math.min(80, oldDayPx * Math.exp(-delta * 0.0015)),
      );

      if (Math.abs(newDayPx - oldDayPx) < 0.001) return;

      const leftDay = pane.scrollLeft / oldDayPx;

      DAY_PX = newDayPx;

      state.zoomLevel =
        DAY_PX >= 14
          ? "day"
          : DAY_PX >= 5
            ? "week"
            : DAY_PX >= 1.5
              ? "month"
              : "quarter";

      const interval = document.getElementById("intervalSelect");
      if (interval) interval.value = state.zoomLevel;

      if (state.activeView === "markup") {
        render();
      } else {
        renderGanttHeader();
        renderGanttBody();
        syncHeaderHeights();
      }

      const updatedPane = document.getElementById("ganttPane");

      if (updatedPane) {
        updatedPane.scrollLeft = leftDay * DAY_PX;
      }
    });
  },
  { passive: false, capture: true },
);

// Independent workspace zoom.
// Toolbar stays at browser scale; programme contents scale together.
let workspaceZoom = 1;
const workspaceZoomByView = {
  gantt: 1,
  markup: 1,
};

function getWorkspaceZoom() {
  return workspaceZoom;
}

document.addEventListener(
  "wheel",
  (event) => {
    if (!event.ctrlKey) return;

    if (state.activeView !== "gantt" && state.activeView !== "markup") {
      return;
    }

    const workspace = document.getElementById("workspace");
    if (!workspace || !workspace.contains(event.target)) return;

    if (state.activeView === "markup") {
      // Marked-up reporting is not part of the zoomable programme surface.
      if (!event.target.closest(".mk-main")) return;
    }
    event.preventDefault();

    const delta =
      event.deltaY *
      (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1);

    const factor = Math.exp(
      -Math.max(-200, Math.min(200, delta)) * 0.001,
    );

    const oldZoom = workspaceZoom;
    const newZoom = Math.max(0.2, Math.min(1.5, oldZoom * factor));

    if (Math.abs(newZoom - oldZoom) < 0.001) return;

    const isMarkup = state.activeView === "markup";
    const root = isMarkup ? document.getElementById("mkRoot") : null;

    const pageScrollTop = root ? root.scrollTop : null;

    const pane = event.target.closest("#ganttPane, #gridPaneEl");

    let anchor = null;

    if (pane) {
      const rect = pane.getBoundingClientRect();

      anchor = {
        id: pane.id,
        x: pane.scrollLeft + (event.clientX - rect.left) / oldZoom,
        y: pane.scrollTop + (event.clientY - rect.top) / oldZoom,
      };
    }

    workspaceZoom = newZoom;
    workspaceZoomByView[state.activeView] = newZoom;

    if (isMarkup) {
      workspace.style.setProperty("--workspace-zoom", "1");
      workspace.style.setProperty("--markup-gantt-zoom", String(newZoom));
    } else {
      workspace.style.setProperty("--workspace-zoom", String(newZoom));
      workspace.style.setProperty("--markup-gantt-zoom", "1");
    }

    const restorePosition = () => {
      if (root && pageScrollTop !== null) {
        root.scrollTop = pageScrollTop;
      }

      if (!anchor) return;

      const updatedPane = document.getElementById(anchor.id);
      if (!updatedPane) return;

      const rect = updatedPane.getBoundingClientRect();

      updatedPane.scrollLeft = Math.max(
        0,
        anchor.x - (event.clientX - rect.left) / newZoom,
      );

      updatedPane.scrollTop = Math.max(
        0,
        anchor.y - (event.clientY - rect.top) / newZoom,
      );

      if (isMarkup) {
        const otherPane = document.getElementById(
          anchor.id === "ganttPane" ? "gridPaneEl" : "ganttPane",
        );

        if (otherPane) {
          otherPane.scrollTop = updatedPane.scrollTop;
        }
      }
    };

    restorePosition();

    if (isMarkup) {
      requestAnimationFrame(restorePosition);
    }
  },
  { passive: false, capture: true },
);

function clearGanttDragPreview() {
  document.getElementById("uxDragPreview")?.remove();
  document.getElementById("uxDragGhost")?.remove();
}

function ganttDragDelta(e, drag) {
  const distance = e.clientX - drag.startClientX;
  if (Math.abs(distance) < 5) return 0;
  return Math.round(distance / (DAY_PX * getWorkspaceZoom()));
}

function onDragMove(e) {
  if (!dragState) return;

  if ("link" === dragState.mode) {
    const t = dragState.svg.getBoundingClientRect();
    const zoom = getWorkspaceZoom();

    dragState.line.setAttribute("x2", (e.clientX - t.left) / zoom);
    dragState.line.setAttribute("y2", (e.clientY - t.top) / zoom);
    return;
  }

  const t = dragState;
  const delta = ganttDragDelta(e, t);

  if (delta === 0) {
    clearGanttDragPreview();
    return;
  }

  const start = new Date(t.origStart);
  let finish = new Date(t.origFinish);
  let duration = t.origDuration;

  if (t.mode === "move") {
    start.setDate(start.getDate() + delta);
  } else if (t.mode === "resize-left") {
    start.setDate(start.getDate() + delta);

    if (start > finish) {
      clearGanttDragPreview();
      return;
    }

    duration = businessDaysBetween(start, finish) + 1;
  } else if (t.mode === "resize-right") {
    finish.setDate(finish.getDate() + delta);

    if (finish < start) {
      clearGanttDragPreview();
      return;
    }

    duration = businessDaysBetween(start, finish) + 1;
  }

  finish = addBusinessDays(start, Math.max((duration ?? 1) - 1, 0));

  let preview = document.getElementById("uxDragPreview");

  if (!preview) {
    preview = document.createElement("div");
    preview.id = "uxDragPreview";
    preview.className = "ux-drag-preview";
    document.body.appendChild(preview);
  }

  preview.textContent = `${fmtDate(start)} – ${fmtDate(finish)} · ${duration ?? 1} days`;

  preview.style.left = `${Math.max(
          8,
          Math.min(e.clientX + 16, window.innerWidth - preview.offsetWidth - 8),
        )}px`;

  preview.style.top = `${Math.max(8, e.clientY - 44)}px`;

  const svg = document.getElementById("ganttSvg");
  const row = state.rowY[t.taskId];

  if (svg && row) {
    let ghost = document.getElementById("uxDragGhost");

    if (!ghost) {
      ghost = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "rect",
      );

      ghost.id = "uxDragGhost";
      ghost.setAttribute("rx", "3");
      ghost.setAttribute("fill", "#729d40");
      ghost.setAttribute("fill-opacity", "0.35");
      ghost.setAttribute("stroke", "#557530");
      ghost.setAttribute("stroke-width", "1.5");
      ghost.setAttribute("pointer-events", "none");
      svg.appendChild(ghost);
    }

    ghost.setAttribute("x", dateToX(start));
    ghost.setAttribute("y", row.y + row.h * (4 / 24));
    ghost.setAttribute(
      "width",
      Math.max(4, dateEndX(finish) - dateToX(start)),
    );
    ghost.setAttribute("height", row.h * (13 / 24));
  }
}
function cancelGanttDrag() {
  if (!dragState) return;

  dragState.line?.remove();
  dragState = null;

  clearGanttDragPreview();

  document.removeEventListener("mousemove", onDragMove);
  document.removeEventListener("mouseup", onDragEnd);
}

document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && dragState) {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelGanttDrag();
    }
  },
  true,
);

window.addEventListener("blur", cancelGanttDrag);

async function onDragEnd(e) {
  if (
    (document.removeEventListener("mousemove", onDragMove),
    document.removeEventListener("mouseup", onDragEnd),
    !dragState)
  )
    return;
  const t = dragState;
  clearGanttDragPreview();

  if (((dragState = null), "link" === t.mode)) {
    t.line.remove();
    const a = document.elementFromPoint(e.clientX, e.clientY),
      n = a && a.closest("[data-task-id]"),
      s = n ? n.dataset.taskId : null;
    if (!s || s === t.sourceId) return;
    const o = state.byId[s];
    if (!o || o.predecessorIds.includes(t.sourceId)) return;
    const i = snapshotDates();
    return (
      (o.predecessorIds = [...o.predecessorIds, t.sourceId]),
      buildScheduleAndRows(),
      uxMarkGanttImpact(i, o.id),
      render(),
      syncField(o, "predecessors", ""),
      syncAllChangedDates(i),
      void toast(
        `Linked: #${state.byId[t.sourceId].rowNum} → #${o.rowNum}`,
      )
    );
  }
  const a = state.byId[t.taskId];
  if (!a) return;
  const n = ganttDragDelta(e, t);
  if (0 === n) return;
  const i = snapshotDates();
  if ("move" === t.mode) {
    const e = new Date(t.origStart);
    (e.setDate(e.getDate() + n), (a.start = e), (a.finish = null));
  } else if ("resize-right" === t.mode) {
    const e = new Date(t.origFinish);
    if ((e.setDate(e.getDate() + n), e < t.origStart)) return;
    ((a.duration = businessDaysBetween(t.origStart, e) + 1),
      (a.finish = null));
  } else if ("resize-left" === t.mode) {
    const e = new Date(t.origStart);
    if ((e.setDate(e.getDate() + n), e > t.origFinish)) return;
    ((a.start = e),
      (a.duration = businessDaysBetween(e, t.origFinish) + 1),
      (a.finish = null));
  }
  (buildScheduleAndRows(),
    uxMarkGanttImpact(i, a.id),
    render(),
    "move" !== t.mode && syncField(a, "duration", String(a.duration)),
    syncAllChangedDates(i));
}
document
  .getElementById("workspace")
  .addEventListener("mousedown", (e) => {
    const t = e.target.closest("[data-drag]");
    if (!t || e.button !== 0) return;
    if (isReadOnly())
      return void toast("Read-only — viewing a past revision.", !0);
    e.preventDefault();
    const a = t.dataset.drag,
      n = t.dataset.taskId,
      s = state.byId[n];
    if (s) {
      selectRow("leaf:" + n, false);

      if ("link" === a) {
        const e = document.getElementById("ganttSvg"),
          t = state.rowY[n] ? state.rowY[n].midY : 0,
          a =
            (s.isMilestone ? dateToX(s.start) : dateEndX(s.finish)) +
            (s.isMilestone ? 10 : 4),
          o = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "line",
          );
        (o.setAttribute("x1", a),
          o.setAttribute("y1", t),
          o.setAttribute("x2", a),
          o.setAttribute("y2", t),
          o.setAttribute("stroke", "#c00000"),
          o.setAttribute("stroke-width", "1.5"),
          o.setAttribute("stroke-dasharray", "4,3"),
          e.appendChild(o),
          (dragState = { mode: "link", sourceId: n, line: o, svg: e }));
      } else
        dragState = {
          mode: a,
          taskId: n,
          startClientX: e.clientX,
          origStart: new Date(s.start),
          origFinish: new Date(s.finish),
          origDuration: s.duration,
        };
      (document.addEventListener("mousemove", onDragMove),
        document.addEventListener("mouseup", onDragEnd));
    }
  });
