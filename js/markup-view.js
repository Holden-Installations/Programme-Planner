/* Programme Planner — markup-view.js
 * Marked-up programme view: baseline/actual comparison, comments, chart and PDF export.
 */
const MARKUP_ACTUAL_COL_ID = "numeric_mm85vp3d",
  MARKUP_ACTUAL_TITLE = "actual %",
  MARKUP_TRACKED_PARENT_RE = /^install(ation)?s?$/,
  MARKUP_SNAPSHOT_COL_ID = "numeric_mm8ay8nf",
  MARKUP_SNAPSHOT_TITLE = "snapshot actual %",
  MARKUP_COMMENTS_COL_ID = "",
  MARKUP_COMMENTS_TITLE = "comments this week",
  MK_HISTORY = {
    boardId: "5106398376",
    cols: {
      projectBoardId: { id: "text_mm8a8vpx", title: "project board id" },
      weekEnding: { id: "date_mm8av3kd", title: "week ending" },
      snapshotTaken: { id: "date_mm8aq588", title: "snapshot taken" },
      planned: { id: "numeric_mm8aya41", title: "planned %" },
      actual: { id: "numeric_mm8av2aw", title: "actual %" },
      worstDelay: { id: "numeric_mm8a4dkt", title: "worst delay (days)" },
      tasksBehind: { id: "numeric_mm8as8my", title: "tasks behind" },
      tasksTracked: { id: "numeric_mm8av68a", title: "tasks tracked" },
      measuredAgainst: { id: "text_mm8ab0k3", title: "measured against" },
    },
    scheduleDay: 0,
    scheduleHour: 6,
    subitemCols: {
      taskId: ["task id"],
      area: ["area"],
      comment: ["comment", "comments"],
      planned: ["planned %"],
      actual: ["actual %"],
    },
  };
function mkNorm(e) {
  return String(e || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
function mkBaselineDate(e) {
  const t = String(e),
    a = t.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+'?(\d{2,4})/);
  if (!a) return null;
  const n = [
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
  ].indexOf(a[2].toLowerCase());
  if (n < 0) return null;
  let s = Number(a[3]);
  s < 100 && (s += 2e3);
  const o = t.match(/(\d{1,2}):(\d{2})/);
  return new Date(
    s,
    n,
    Number(a[1]),
    o ? Number(o[1]) : 0,
    o ? Number(o[2]) : 0,
  );
}
function detectMarkupColumns(e) {
  const t = {
    actual: null,
    actualTitle: null,
    actualHow: null,
    baseline: null,
    baselineTitle: null,
    baselineHow: null,
  };
  let a = e.find((e) => e.id === MARKUP_ACTUAL_COL_ID);
  (a && (t.actualHow = "ID"),
    a ||
      ((a = e.find((e) => mkNorm(e.title) === MARKUP_ACTUAL_TITLE)),
      a && (t.actualHow = "name")),
    a && ((t.actual = a.id), (t.actualTitle = a.title)));
  const n =
    e.find((e) => e.id === MARKUP_SNAPSHOT_COL_ID) ||
    e.find((e) => mkNorm(e.title) === MARKUP_SNAPSHOT_TITLE);
  n && ((t.snapshot = n.id), (t.snapshotTitle = n.title));
  const s =
    (MARKUP_COMMENTS_COL_ID &&
      e.find((e) => e.id === MARKUP_COMMENTS_COL_ID)) ||
    e.find((e) => mkNorm(e.title) === MARKUP_COMMENTS_TITLE);
  s && ((t.comments = s.id), (t.commentsTitle = s.title));
  const o = [];
  if (o.length) {
    const e = o
        .map((e, t) => ({ c: e, k: t, dt: mkBaselineDate(e.title) }))
        .sort(
          (e, t) =>
            (e.dt ? e.dt.getTime() : -1 / 0) -
              (t.dt ? t.dt.getTime() : -1 / 0) || e.k - t.k,
        ),
      a = e[e.length - 1].c,
      n = e[0].c;
    ((t.baseline = a.id),
      (t.baselineTitle = a.title),
      (t.baselineHow =
        o.length > 1 ? `most recent of ${o.length}` : "name"),
      n.id !== a.id &&
        ((t.baselineOrig = n.id), (t.baselineOrigTitle = n.title)));
  }
  return t;
}
function mkLiveToday() {
  const e = new Date();
  return (e.setHours(0, 0, 0, 0), e);
}
function mkSource() {
  const e = state.mkHistory,
    t = !!(
      state.markupCols &&
      state.markupCols.snapshot &&
      e &&
      "ok" === e.status &&
      e.latest
    );
  return "live" !== state.markupSource && t ? "snapshot" : "live";
}
function mkSnapshotStatusDate(e) {
  let t = new Date(e.weekEnding);
  if (e.snapshotTaken) {
    const a = new Date(
      e.snapshotTaken.getFullYear(),
      e.snapshotTaken.getMonth(),
      e.snapshotTaken.getDate(),
    );
    a < t && (t = a);
  }
  for (; mkIsNonWorkingDay(t); ) t.setDate(t.getDate() - 1);
  return t;
}
function mkToday() {
  return "snapshot" === mkSource()
    ? mkSnapshotStatusDate(state.mkHistory.latest)
    : mkLiveToday();
}
async function mkLoadHistory() {
  const e = state.boardId;
  state.mkHistory = { status: "loading" };
  try {
    const t = await mAPI(
        "query ($ids: [ID!]) { boards(ids: $ids) { columns { id title } } }",
        { ids: [MK_HISTORY.boardId] },
      ),
      a = t && t.boards && t.boards[0] ? t.boards[0].columns : null;
    if (!a)
      throw new Error("the Progress history board isn't visible to you");
    const n = {};
    for (const [e, t] of Object.entries(MK_HISTORY.cols)) {
      const s =
        a.find((e) => e.id === t.id) ||
        a.find((e) => mkNorm(e.title) === t.title);
      s && (n[e] = s.id);
    }
    if (!n.projectBoardId || !n.weekEnding || !n.actual)
      throw new Error("the Progress history board is missing columns");
    const s = Object.values(n),
      o = await mAPI(
        `query { items_page_by_column_values(board_id: ${JSON.stringify(MK_HISTORY.boardId)}, limit: 300, columns: [{ column_id: ${JSON.stringify(n.projectBoardId)}, column_values: [${JSON.stringify(String(e))}] }]) { items { id column_values(ids: ${JSON.stringify(s)}) { id text value } subitems { id name column_values { id text column { title } } } } } }`,
      ),
      r =
        (o &&
          o.items_page_by_column_values &&
          o.items_page_by_column_values.items) ||
        [],
      i = (e, t) =>
        (e.column_values || []).find((e) => e.id === n[t]) || null,
      l = (e, t) => {
        const a = i(e, t),
          n =
            a && "" !== a.text && null != a.text
              ? Number(String(a.text).replace("%", ""))
              : NaN;
        return isNaN(n) ? null : n;
      },
      d = (e, t) => {
        const a = i(e, t);
        let n = null;
        try {
          n = JSON.parse((a && a.value) || "null");
        } catch (e) {}
        const s =
          (n && n.date) ||
          (a && a.text ? String(a.text).slice(0, 10) : null);
        if (!s) return null;
        if (n && n.time) return new Date(s + "T" + n.time + "Z");
        const [o, r, l] = s.split("-").map(Number);
        return new Date(o, r - 1, l);
      },
      c = r
        .map((e) => ({
          id: e.id,
          weekEnding: d(e, "weekEnding"),
          snapshotTaken: n.snapshotTaken ? d(e, "snapshotTaken") : null,
          planned: l(e, "planned"),
          actual: l(e, "actual"),
          worstDelay: l(e, "worstDelay"),
          tasksBehind: l(e, "tasksBehind"),
          tasksTracked: l(e, "tasksTracked"),
          measuredAgainst:
            (n.measuredAgainst && (i(e, "measuredAgainst") || {}).text) ||
            "",
          comments: mkReadCommentSubitems(e.subitems),
        }))
        .filter((e) => e.weekEnding)
        .sort((e, t) => e.weekEnding - t.weekEnding);
    if (state.boardId !== e) return;
    ((state.mkHistory = c.length
      ? { status: "ok", rows: c, latest: c[c.length - 1] }
      : { status: "none" }),
      (state.mkCommentHistory = mkIndexCommentHistory(c)),
      (state.markupHistory = c.map((e) => ({
        date: mkSnapshotStatusDate(e),
        actual: e.actual,
      }))));
  } catch (t) {
    if (state.boardId !== e) return;
    ((state.mkHistory = {
      status: "error",
      message: t.message || String(t),
    }),
      (state.mkCommentHistory = {}),
      (state.markupHistory = []));
  }
  "markup" === state.activeView && render();
}
function mkDayNum(e) {
  return calDayNum(e.getFullYear(), e.getMonth(), e.getDate());
}
function mkIsNonWorkingDay(e) {
  return state.mkCalendar
    ? !state.mkCalendar.isWork(mkDayNum(e))
    : isNonWorking(e);
}
function mkAddWorkdays(e, t) {
  if (!state.mkCalendar) return addBusinessDays(e, t);
  const a = new Date(e);
  let n = 0;
  for (; n < t; )
    (a.setDate(a.getDate() + 1), mkIsNonWorkingDay(a) || n++);
  return a;
}
function mkWorkdays(e, t) {
  if (!e || !t || t < e) return 0;
  if (state.mkCalendar)
    return state.mkCalendar.count(mkDayNum(e), mkDayNum(t));
  const a = new Date(e.getFullYear(), e.getMonth(), e.getDate()),
    n = new Date(t.getFullYear(), t.getMonth(), t.getDate()),
    s = Math.round((n - a) / 864e5) + 1,
    o = Math.floor(s / 7);
  let r = 5 * o,
    i = a.getDay();
  for (let e = 0; e < s - 7 * o; e++)
    (0 !== i && 6 !== i && r++, (i = (i + 1) % 7));
  return r;
}
function mkAddDays(e, t) {
  const a = new Date(e);
  return (a.setDate(a.getDate() + t), a);
}
function mkIsTracked(e) {
  if (!e || e.children.length || e.isMilestone || !e.start || !e.finish)
    return !1;
  let t = e.parentId ? state.byId[e.parentId] : null,
    a = 0;
  for (; t && a++ < 12; ) {
    if (MARKUP_TRACKED_PARENT_RE.test(mkNorm(t.name))) return !0;
    t = t.parentId ? state.byId[t.parentId] : null;
  }
  return !1;
}
let mkBlCache = { tasks: null, has: !1, differ: !1 };
function mkBaselineState() {
  if (mkBlCache.tasks === state.tasks) return mkBlCache;
  const e = state.markupCols || {},
    t = state.tasks || [],
    a = (e) => (e ? e.getTime() : null),
    n =
      !(!e.baseline && !e.baselineOrig) &&
      t.some(
        (e) =>
          (e.mkBaseStart && e.mkBaseFinish) ||
          (e.mkOrigStart && e.mkOrigFinish),
      ),
    s =
      n &&
      !(!e.baseline || !e.baselineOrig) &&
      t.some(
        (e) =>
          e.mkBaseStart &&
          e.mkOrigStart &&
          (a(e.mkBaseStart) !== a(e.mkOrigStart) ||
            a(e.mkBaseFinish) !== a(e.mkOrigFinish)),
      );
  return (
    (mkBlCache = { tasks: state.tasks, has: n, differ: s }),
    mkBlCache
  );
}
function mkMeasure() {
  const e = mkBaselineState();
  return e.has
    ? "original" === state.markupMeasure && e.differ
      ? "original"
      : "latest"
    : "current";
}
// One canonical programme model: the live dates always drive the task
// bars, planned progress, delay flags and staggered progress line.
// The baseline is a separate visual and reporting reference, never a
// silent replacement for the live schedule.
function mkMeasureText() {
  return "current" === mkMeasure()
    ? "live programme (no baseline reference)"
    : `live programme vs ${"original" === mkMeasure() ? "original" : "latest"} baseline`;
}
function mkBaselineReferenceDates(e) {
  if ("original" === mkMeasure()) {
    return e.mkOrigStart && e.mkOrigFinish
      ? { s: e.mkOrigStart, f: e.mkOrigFinish, version: "original" }
      : null;
  }
  // Same source used for the baseline line in the standard Gantt view.
  // Missing baseline remains missing; do not substitute live dates.
  return e.baselineStart && e.baselineFinish
    ? { s: e.baselineStart, f: e.baselineFinish, version: "latest" }
    : null;
}
function mkPlanDates(e) {
  return { s: e.start, f: e.finish, fromBaseline: !1 };
}
function mkActualOf(e) {
  return "snapshot" === mkSource()
    ? null == e.mkSnap
      ? 0
      : Math.max(0, Math.min(100, e.mkSnap))
    : state.markupCols && state.markupCols.actual
      ? null == e.mkActual
        ? 0
        : Math.max(0, Math.min(100, e.mkActual))
      : Math.max(0, Math.min(100, e.percent || 0));
}
function mkTaskInfo(e, t) {
  const a = mkPlanDates(e),
    baseline = mkBaselineReferenceDates(e),
    n = Math.max(mkWorkdays(a.s, a.f), 1),
    s = mkActualOf(e);
  let o;
  o =
    t >= a.s
      ? mkWorkdays(a.s, t)
      : -mkWorkdays(mkAddDays(t, 1), mkAddDays(a.s, -1));
  const r = t < a.s ? 0 : t > a.f ? 100 : (Math.min(o, n) / n) * 100,
    i = (s / 100) * n,
    l = Math.round(10 * (o - i)) / 10;
  let d;
  return (
    (d =
      s >= 100
        ? "done"
        : 0 === r && 0 === s
          ? "notstarted"
          : l > 0.05
            ? "behind"
            : "ontrack"),
    {
      t: e,
      s: a.s,
      f: a.f,
      fromBaseline: a.fromBaseline,
      baseline,
      baselinePlanned: baseline
        ? t < baseline.s
          ? 0
          : t > baseline.f
            ? 100
            : (100 *
                Math.min(
                  mkWorkdays(baseline.s, t),
                  Math.max(mkWorkdays(baseline.s, baseline.f), 1),
                )) /
              Math.max(mkWorkdays(baseline.s, baseline.f), 1)
        : null,
      D: n,
      actual: s,
      planned: r,
      p: i,
      daysLate: l,
      kind: d,
    }
  );
}
function mkCollectInfo() {
  const e = mkToday(),
    t = {};
  return (
    state.tasks.forEach((a) => {
      mkIsTracked(a) && (t[a.id] = mkTaskInfo(a, e));
    }),
    { today: e, info: t }
  );
}
function mkDisplayVariance(actual, planned) {
  return Number(
    (Number(actual.toFixed(1)) - Number(planned.toFixed(1))).toFixed(1),
  );
}

function mkAggregate(e, t) {
  const a = e.map((e) => t[e.id]).filter(Boolean);
  if (!a.length) return null;
  let n = 0,
    s = 0,
    o = 0;
  a.forEach((e) => {
    ((n += e.D), (s += e.planned * e.D), (o += e.actual * e.D));
  });
  const r = a.filter((e) => "done" !== e.kind && "notstarted" !== e.kind),
    i = r.length ? Math.max(...r.map((e) => e.daysLate)) : null;
  return {
    planned: s / n,
    actual: o / n,
    worst: i,
    behind: a.filter((e) => "behind" === e.kind).length,
    total: a.length,
    allDone: a.every((e) => "done" === e.kind),
  };
}
function mkDaysText(e, t) {
  return "done" === t
    ? { html: "✓", cls: "mk-good" }
    : null == e || "notstarted" === t
      ? { html: "–", cls: "" }
      : e > 0.05
        ? { html: e.toFixed(1), cls: "mk-bad" }
        : e < -0.05
          ? { html: (-e).toFixed(1) + " ahead", cls: "mk-good" }
          : { html: "On plan", cls: "mk-good" };
}
function mkFmtDay(e) {
  return e.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}
function mkPath(e) {
  let t = e,
    a = 0;
  for (; t.parentId && state.byId[t.parentId] && a++ < 10; )
    t = state.byId[t.parentId];
  return t === e ? e.name : `${t.name} › ${e.name}`;
}
function mkParseComments(e) {
  return String(e || "")
    .split(/\r?\n/)
    .map((e) => e.trim())
    .filter(Boolean)
    .map((e) => {
      const t = e.match(/^(.+?) \u00b7 ([^:]+):\s*(.*)$/);
      return t
        ? { when: t[1], who: t[2].trim(), body: t[3] }
        : { when: "", who: "", body: e };
    });
}
function mkReadCommentSubitems(e) {
  const t = {},
    a = MK_HISTORY.subitemCols;
  return (
    (e || []).forEach((e) => {
      const n = (t) => {
          const n = (e.column_values || []).find(
            (e) => e.column && a[t].includes(mkNorm(e.column.title)),
          );
          return n && null != n.text ? String(n.text).trim() : "";
        },
        s = n("taskId");
      if (!s) return;
      const o = (e) => {
        const t = n(e),
          a = "" === t ? NaN : Number(t.replace("%", ""));
        return isNaN(a) ? null : a;
      };
      t[s] = {
        name: e.name,
        area: n("area"),
        entries: mkParseComments(n("comment")),
        planned: o("planned"),
        actual: o("actual"),
      };
    }),
    t
  );
}
function mkIndexCommentHistory(e) {
  const t = {};
  return (
    e.forEach((e) =>
      Object.entries(e.comments || {}).forEach(([a, n]) => {
        n.entries.length &&
          (t[a] = t[a] || []).unshift(
            Object.assign({ weekEnding: e.weekEnding, rowId: e.id }, n),
          );
      }),
    ),
    t
  );
}
function mkCommentsNow(e) {
  if ("snapshot" === mkSource()) {
    const t = state.mkHistory,
      a = t && t.latest && t.latest.comments && t.latest.comments[e.id];
    return a ? a.entries : [];
  }
  return mkParseComments(e.mkComments);
}
const MK_CMT_ICON =
  '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2.5 3h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H7l-3 2.5v-2.5H2.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
function mkCommentMarker(e) {
  const t = mkCommentsNow(e).length,
    a = (state.mkCommentHistory[e.id] || []).length;
  if (!t && !a) return "";
  const n = t
    ? `${t} comment${1 === t ? "" : "s"} ${"snapshot" === mkSource() ? "in this week’s snapshot" : "this week so far"}`
    : "Comments from earlier weeks";
  return `<button type="button" class="mk-cmt${t ? "" : " old"}" data-cmt="${escapeHtml(e.id)}" title="${n} — click to open" aria-label="${n} for ${escapeHtml(e.name)}">${MK_CMT_ICON}${t || ""}</button>`;
}
function mkCommentListHtml(e) {
  return e
    .map(
      (e) =>
        `<div class="mk-cp-c">${e.when || e.who ? `<div class="mk-cp-meta">${escapeHtml([e.when, e.who].filter(Boolean).join(" · "))}</div>` : ""}<div>${escapeHtml(e.body)}</div></div>`,
    )
    .join("");
}
function mkCloseComments() {
  state.mkCommentTaskId = null;
  const e = document.getElementById("mkCommentPanel");
  e && e.remove();
}
function mkOpenComments(e) {
  ((state.mkCommentTaskId = String(e)), mkRenderCommentPanel());
  const t = document.getElementById("mkCommentPanel");
  if (t) {
    const e = t.querySelector(".mk-cp-x");
    e && e.focus();
  }
}
function mkRenderCommentPanel() {
  const e = state.mkCommentTaskId,
    t = e && state.byId[e];
  if (!t || "markup" !== state.activeView) return void mkCloseComments();
  let a = document.getElementById("mkCommentPanel");
  a ||
    ((a = document.createElement("aside")),
    (a.id = "mkCommentPanel"),
    (a.className = "mk-cpanel"),
    a.setAttribute("role", "dialog"),
    a.setAttribute("aria-label", "Comments"),
    document.body.appendChild(a),
    a.addEventListener("click", (e) => {
      e.target.closest(".mk-cp-x") && mkCloseComments();
    }));
  const n = state.markupInfo && state.markupInfo[t.id],
    s = "snapshot" !== mkSource(),
    o = (state.mkCommentHistory[t.id] || []).slice();
  let r = "";
  if (s) {
    const e = mkParseComments(t.mkComments);
    r +=
      `<div class="mk-cp-wk">This week so far${n ? ` · ${n.actual.toFixed(1)}% of ${n.planned.toFixed(1)}% planned` : ""}<span class="mk-cp-tag">Live</span></div>` +
      (e.length
        ? mkCommentListHtml(e)
        : '<div class="mk-cp-none">No comments yet this week.</div>');
  } else {
    const e = state.mkHistory,
      t = e && e.latest;
    !t ||
      (o.length && o[0].rowId === t.id) ||
      o.unshift({ weekEnding: t.weekEnding, rowId: t.id, entries: [] });
  }
  (o.forEach((e, t) => {
    const a = !s && 0 === t,
      o = null != e.planned ? e.planned : a && n ? n.planned : null,
      i = null != e.actual ? e.actual : a && n ? n.actual : null;
    r +=
      `<div class="mk-cp-wk">Week ending ${escapeHtml(mkFmtDay(e.weekEnding))}${null != i && null != o ? ` · ${i.toFixed(1)}% of ${o.toFixed(1)}% planned` : ""}</div>` +
      (e.entries.length
        ? mkCommentListHtml(e.entries)
        : '<div class="mk-cp-none">No comments that week.</div>');
  }),
    r ||
      (r = '<div class="mk-cp-none">No comments on this task yet.</div>'),
    (a.innerHTML = `<div class="mk-cp-head"><div><div class="mk-cp-title">${escapeHtml(t.name)}</div><div class="mk-cp-path">${escapeHtml(mkPath(t))}</div></div>\n      <button type="button" class="mk-cp-x" aria-label="Close comments">✕</button></div>\n    ${s ? '<div class="mk-cp-note">Live preview: this week’s comments are not in the weekly report until Sunday’s snapshot.</div>' : ""}\n    <div class="mk-cp-body">${r}</div>`));
}
function mkPosToX(e, t) {
  if (t <= 1e-9) return dateToX(e);
  const a = Math.ceil(t - 1e-9) - 1,
    n = t - a;
  return dateToX(a > 0 ? mkAddWorkdays(e, a) : e) + n * DAY_PX;
}
function mkStatusX(e) {
  const t = new Date(e);
  for (; mkIsNonWorkingDay(t); ) t.setDate(t.getDate() - 1);
  return dateEndX(t);
}
function mkDateRange(e, t) {
  let a = state.fullMinDate,
    n = state.fullMaxDate;
  (Object.values(e).forEach((e) => {
    [
      e.t.mkBaseStart,
      e.t.mkBaseFinish,
      e.t.mkOrigStart,
      e.t.mkOrigFinish,
    ].forEach((e) => {
      (e && e < a && (a = e), e && e > n && (n = e));
    });
  }),
    t < a && (a = t));
  const s = mkAddDays(t, 7);
  return (s > n && (n = s), { min: new Date(a), max: new Date(n) });
}
document.addEventListener("keydown", (e) => {
  "Escape" === e.key && state.mkCommentTaskId && mkCloseComments();
});
const MK_LEGEND_HTML =
  '\n  <span><span class="sw" style="background:#d13438"></span>Behind</span>\n  <span><span class="sw" style="background:#107c10"></span>On track</span>\n  <span><span class="sw" style="background:#c8c6c4;border:1px solid #a6a6a6"></span>Not tracked</span>\n  <span><span class="sw" style="background:var(--bar-summary)"></span>Summary</span>\n  <span><span class="sw" style="background:#8c8c8c;height:2px"></span>Baseline</span>\n  <span style="color:#d13438;font-weight:600">&lt; Progress line</span>\n  <span style="margin-left:auto">Calendar: Standard (Mon–Fri)</span>';
let mkOriginalLegend = null;
function updateLegendForView() {
  const e = document.querySelector(".legend");
  e &&
    (null === mkOriginalLegend && (mkOriginalLegend = e.innerHTML),
    (e.innerHTML =
      "markup" === state.activeView ? MK_LEGEND_HTML : mkOriginalLegend));
}
function renderMarkupGridRows(o) {
  const body = document.getElementById("gridBody");
  if (!body) return;
  const b = state.markupRows || [];
  const win = state.uxWindow || uxWindowFor(b);
  const html = b
    .slice(win.start, win.end)
    .map((e) => {
      const t = 14 * e.depth;
      if ("group" === e.type || "summary" === e.type) {
        const a =
            "summary" === e.type
              ? collectLeaves(state.byId[e.nodeId])
              : state.tasks.filter((t) => t.resolvedGroup === e.name),
          n = mkAggregate(a, o),
          s = state.collapsed.has(e.key);
        let r = "–",
          i = "–",
          l = { html: "–", cls: "" },
          d = "";
        return (
          n &&
            ((r = n.planned.toFixed(1) + "%"),
            (i = n.actual.toFixed(1) + "%"),
            (d = n.actual < n.planned ? "mk-bad" : "mk-good"),
            (l = n.allDone
              ? { html: "✓", cls: "mk-good" }
              : mkDaysText(
                  n.worst,
                  null == n.worst ? "notstarted" : "",
                ))),
          `<tr class="summary-row mk-sum" data-rowkey="${e.key}">\n        <td><div class="cellwrap" style="padding-left:${t}px"><span class="triangle" data-toggle="${e.key}">${s ? "▸" : "▾"}</span>${escapeHtml(e.name)}</div></td>\n        <td class="col-pct"><div class="cellwrap mk-num">${r}</div></td>\n        <td class="col-pct"><div class="cellwrap mk-num ${d}">${i}</div></td>\n        <td class="col-pct"><div class="cellwrap mk-num ${l.cls}">${l.html}</div></td></tr>`
        );
      }
      const a = e.task,
        n = o[a.id];
      if (!n)
        return `<tr class="task-row mk-untracked" data-rowkey="${e.key}" data-id="${a.id}">\n        <td><div class="cellwrap" style="padding-left:${t + 10}px"><span class="mk-tname">${escapeHtml(a.name)}</span>${mkCommentMarker(a)}</div></td>\n        <td class="col-pct"><div class="cellwrap mk-num">–</div></td><td class="col-pct"><div class="cellwrap mk-num">–</div></td><td class="col-pct"><div class="cellwrap mk-num">–</div></td></tr>`;
      const s = mkDaysText(n.daysLate, n.kind),
        r =
          "behind" === n.kind
            ? "mk-bad"
            : "notstarted" === n.kind
              ? ""
              : "mk-good";
      return `<tr class="task-row" data-rowkey="${e.key}" data-id="${a.id}">\n      <td><div class="cellwrap" style="padding-left:${t + 10}px"><span class="mk-tname">${escapeHtml(a.name)}</span>${mkCommentMarker(a)}</div></td>\n      <td class="col-pct"><div class="cellwrap mk-num">${n.planned.toFixed(1)}%</div></td>\n      <td class="col-pct"><div class="cellwrap mk-num mk-strong ${r}">	${n.actual.toFixed(1)}%</div></td>\n      <td class="col-pct"><div class="cellwrap mk-num mk-strong ${s.cls}">${s.html}</div></td></tr>`;
    })
    .join("");
  body.innerHTML =
    uxSpacer(win.start * UX_ROW_PX, 4) +
    html +
    uxSpacer((b.length - win.end) * UX_ROW_PX, 4);
}
function renderMarkup() {
  const e = document.getElementById("workspace"),
    t = document.getElementById("gridPaneEl"),
    a = document.getElementById("ganttPane"),
    previousRoot = document.getElementById("mkRoot"),
    n = {
      top: a ? a.scrollTop : 0,
      left: a ? a.scrollLeft : 0,
      gl: t ? t.scrollLeft : 0,
      rootTop: previousRoot ? previousRoot.scrollTop : 0,
      ovTop: document.getElementById("mkOverviewPane")?.scrollTop || 0,
    };
  state.mkHistory || mkLoadHistory();
  const { today: s, info: o } = mkCollectInfo();
  state.markupInfo = o;
  const behindIds = new Set(
    Object.values(o)
      .filter(
        (v) =>
          v.kind === "behind" &&
          state.selectedGroups.has(v.t.resolvedGroup) &&
          taskMatchesFilter(v.t),
      )
      .map((v) => String(v.t.id)),
  );
  // Reporting metrics always use the full selected dataset; only visible rows are filtered.
  state.markupRows = state.mkOnlyBehind
    ? state.rows.filter((row) => {
        if (row.type === "leaf")
          return behindIds.has(String(row.task.id));
        if (row.type === "summary")
          return collectLeaves(state.byId[row.nodeId]).some((task) =>
            behindIds.has(String(task.id)),
          );
        if (row.type === "group")
          return state.tasks.some(
            (task) =>
              task.resolvedGroup === row.name &&
              behindIds.has(String(task.id)),
          );
        return false;
      })
    : state.rows;
  state.uxWindow = uxWindowFor(
    state.markupRows,
    n.top,
    t?.clientHeight ||
      document.getElementById("workspace")?.clientHeight ||
      680,
  );
  if (!state.mkTab) {
    let savedTab = null;
    try {
      savedTab = localStorage.getItem("planner_mk_tab");
    } catch (_) {}
    state.mkTab = savedTab === "programme" ? "programme" : "overview";
  }
  const mkTab = state.mkTab;
  // Behind-plan count on the Overview tab in the command bar.
  const behindBadge = document.getElementById("uxBehindBadge");
  if (behindBadge) {
    behindBadge.textContent = behindIds.size
      ? `${behindIds.size} behind`
      : "";
    behindBadge.hidden = !behindIds.size;
  }
  const r = mkDateRange(o, s);
  const scopeSelection = state.taskFilter.scopeRoots;
  const departmentSelection = state.taskFilter.departments;
  const scopeNotice =
    scopeSelection === null && departmentSelection === null
      ? ""
      : `<div class="mk-banner info"><b>Filtered programme view</b> — ${scopeSelection === null ? "All areas/scopes" : scopeSelection.size.toLocaleString() + " selected activities"}; ${departmentSelection === null ? "all departments" : [...departmentSelection].join(", ") || "no departments"}. Reporting relates to this selection. <button type="button" class="ui-help" id="mkClearScopeFilter">Clear filters</button></div>`;
  ((state.markupMinDate = r.min), (state.markupMaxDate = r.max));
  const i = mkAggregate(
      state.tasks.filter(
        (e) =>
          state.selectedGroups.has(e.resolvedGroup) &&
          taskMatchesFilter(e),
      ),
      o,
    ),
    d = i
      ? `
              <div class="mk-card mk-kpi-neutral" title="Planned programme progress at the status date">
                <div class="mk-lbl"><span class="mk-dash"></span>Planned</div>
                <div class="mk-big">${i.planned.toFixed(1)}%</div>
                <div class="mk-kpi-meta">Live programme target</div>
              </div>
              <div class="mk-card ${i.actual < i.planned ? "mk-kpi-bad" : "mk-kpi-good"}">
                <div class="mk-lbl"><span class="mk-solid ${i.actual < i.planned ? "bad" : ""}"></span>Actual</div>
                <div class="mk-big">${i.actual.toFixed(1)}%</div>
                <div class="mk-kpi-meta">${i.actual < i.planned ? "Behind plan" : i.actual > i.planned ? "Ahead of plan" : "On plan"}</div>
              </div>
              <div class="mk-card ${mkDisplayVariance(i.actual, i.planned) < 0 ? "mk-kpi-bad" : "mk-kpi-good"}" title="Actual minus planned progress, in percentage points">
                <div class="mk-lbl">Variance</div>
                <div class="mk-big">${mkDisplayVariance(i.actual, i.planned) > 0 ? "+" : ""}${mkDisplayVariance(i.actual, i.planned).toFixed(1)}<span class="mk-unit">%</span></div>
                <div class="mk-kpi-meta">${mkDisplayVariance(i.actual, i.planned) < 0 ? "Negative variance" : mkDisplayVariance(i.actual, i.planned) > 0 ? "Positive variance" : "On plan"}</div>
              </div>
              <div class="mk-card ${i.worst == null ? "mk-kpi-neutral" : i.worst > 0.05 ? "mk-kpi-bad" : "mk-kpi-good"}" title="Greatest working-day delay among active progress-tracked activities">
                <div class="mk-lbl">Worst delay</div>
                <div class="mk-big">${i.worst == null ? "—" : Math.round(Math.max(0, i.worst)) + '<span class="mk-unit"> days</span>'}</div>
                <div class="mk-kpi-meta">${i.worst == null ? "No active activities" : i.worst > 0.05 ? "Delay identified" : "No delay identified"}</div>
              </div>
              <div class="mk-card ${i.behind > 0 ? "mk-kpi-bad" : "mk-kpi-good"}" title="Number of progress-tracked activities behind programme">
                <div class="mk-lbl">Tasks behind</div>
                <div class="mk-big">${i.behind}</div>
                <div class="mk-kpi-meta">${i.behind > 0 ? "Require attention" : "No activities flagged"}</div>
              </div>`
      : '<div class="mk-card mk-empty">No progress-tracked tasks in view. Tasks under an “Install” / “Installation(s)” row with an Actual % are shown here.</div>',
    c = state.markupCols || {},
    m = mkSource(),
    p = state.mkHistory || {},
    h = !(!c.snapshot || "ok" !== p.status);
  const sourceHint =
    "loading" === p.status
      ? "Checking the latest weekly snapshot…"
      : h
        ? "snapshot" === m
          ? `Official report · Week ending ${mkFmtDay(p.latest.weekEnding)}`
          : "Live board data · Not the official weekly report"
        : !c.snapshot
          ? "Snapshot Actual % column unavailable · Showing live data"
          : "error" === p.status
            ? "Weekly snapshot unavailable · Showing live data"
            : "No weekly snapshot available yet · Showing live data";
  const sourceToggle = `<div class="mk-source-control">
          <div class="mk-source" role="group" aria-label="Reporting data source">
            <button type="button" class="mk-seg ${"snapshot" === m ? "on" : ""}" data-source="snapshot" aria-pressed="${"snapshot" === m}" ${h ? "" : "disabled"} title="Snapshot actuals; planned progress is recalculated from current live dates">Weekly Snapshot</button>
            <button type="button" class="mk-seg ${"live" === m ? "on" : ""}" data-source="live" aria-pressed="${"live" === m}" title="Current progress from monday.com, not an official weekly report">Live Preview</button>
          </div>
          <span class="mk-source-hint" role="status">${escapeHtml(sourceHint)}</span>
        </div>`;
  e.innerHTML = `\n  <div class="mk-root mk-tabbed mk-tab-${mkTab}" id="mkRoot">\n    ${scopeNotice}\n    <div class="mk-stage">\n    <div class="mk-pane-overview" id="mkOverviewPane" role="tabpanel" aria-label="Overview">\n    <div class="mk-top" id="mkTop">\n      <div class="mk-overview-head">\n        <div class="mk-overview-title">\n          <h2>Programme Overview</h2>\n          <span>${escapeHtml(s.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }))}</span>\n        </div>\n        ${sourceToggle}\n      </div>\n      <div class="mk-cards">${d}</div>\n\n    </div>\n    <div class="mk-bottom" id="mkBottom">
      <div class="mk-panel" id="mkChart"></div>
<div class="mk-panel mk-attn" id="mkAttn"></div>
    
    </div>
    </div>
    <div class="mk-gantt-viewport" id="mkGanttViewport" role="tabpanel" aria-label="Programme">
      <div class="mk-main">\n        <div class="grid-pane" id="gridPaneEl" style="width:${state.markupGridWidth || 470}px;">
\n        <table class="grid mk-grid" id="gridTable">\n          <thead><tr>\n            <th style="width:250px;text-align:left">Task</th><th style="width:76px" title="Planned progress on the live programme dates">Live plan %</th><th style="width:64px">Actual %</th><th style="width:84px" title="Working days behind the live programme">Days behind</th>\n          </tr></thead>\n          <tbody id="gridBody"></tbody>\n        </table>\n      </div>\n      <div class="pane-resizer" role="separator" tabindex="0" aria-label="Resize Marked-up task grid and chart" aria-orientation="vertical" title="Drag or use Left/Right arrows to resize · double-click to reset"></div>\n      <div class="gantt-pane" id="ganttPane">\n       
        <div class="gantt-header" id="ganttHeader"></div>\n <div class="gantt-body" id="ganttBody"></div>\n      </div>\n    </div>
    </div>\n    </div>\n\n  </div>`;

  renderMarkupGridRows(o);
  (document
    .getElementById("mkClearScopeFilter")
    ?.addEventListener("click", () => {
      state.taskFilter.scopeRoots = null;
      state.taskFilter.departments = null;
      updateAreaScopeFilterLabel();
      buildScheduleAndRows(true);
      render();
    }),
    document
      .getElementById("gridBody")
      .addEventListener("click", (event) => {
        const triangle = event.target.closest(".triangle[data-toggle]");
        if (triangle) {
          event.stopPropagation();
          const key = triangle.dataset.toggle;
          state.collapsed.has(key)
            ? state.collapsed.delete(key)
            : state.collapsed.add(key);
          requestStructureRender();
          return;
        }
        const comment = event.target.closest(".mk-cmt");
        if (comment) {
          event.stopPropagation();
          mkOpenComments(comment.dataset.cmt);
          return;
        }
        if (event.target.closest("button")) return;
        const tr = event.target.closest("tr[data-rowkey]");
        if (tr) selectRow(tr.dataset.rowkey);
      }),
    state.mkCommentTaskId && mkRenderCommentPanel(),
    document.querySelectorAll(".mk-tab[data-measure]").forEach((e) =>
      e.addEventListener("click", () => {
        e.disabled ||
          ((state.markupMeasure = e.dataset.measure),
          render(),
          updateLegendForView());
      }),
    ),
    measureRowOffsets(),
    renderGanttHeader(),
    syncHeaderHeights(),
    renderMarkupGanttBody(s, o),
    renderMarkupAttention(o),
    renderMarkupChart(o, s),
    document.querySelectorAll(".mk-seg[data-source]").forEach((e) =>
      e.addEventListener("click", () => {
        e.disabled ||
          ((state.markupSource = e.dataset.source),
          (state.markupScrolled = !0),
          render());
      }),
    ));
  const behindFilterButton = document.getElementById("mkOnlyBehindBtn");
  if (behindFilterButton) {
    behindFilterButton.disabled = !behindIds.size && !state.mkOnlyBehind;
    behindFilterButton.classList.toggle(
      "ui-primary",
      !!state.mkOnlyBehind,
    );
    behindFilterButton.setAttribute(
      "aria-pressed",
      String(!!state.mkOnlyBehind),
    );
    behindFilterButton.textContent = state.mkOnlyBehind
      ? "Show all tasks"
      : "Behind plan only";
    behindFilterButton.onclick = () => {
      state.mkOnlyBehind = !state.mkOnlyBehind;
      if (state.mkOnlyBehind) {
        state.mkPreviousCollapsed = new Set(state.collapsed);
        for (const entry of Object.values(state.markupInfo || {})) {
          if (entry.kind === "behind") uxExpandAncestors(entry.t.id);
        }
      } else if (state.mkPreviousCollapsed) {
        state.collapsed = new Set(state.mkPreviousCollapsed);
        state.mkPreviousCollapsed = null;
      }
      buildScheduleAndRows(true);
      state.markupScrolled = true;
      render();
    };
  }

  const w = document.getElementById("gridPaneEl"),
    S = document.getElementById("ganttPane");
  let $ = !1;
  (w.addEventListener("scroll", () => {
    $ || (($ = !0), (S.scrollTop = w.scrollTop), ($ = !1));
    uxScheduleVirtualRows();
  }),
    S.addEventListener("scroll", () => {
      $ || (($ = !0), (w.scrollTop = S.scrollTop), ($ = !1));
      uxScheduleVirtualRows();
    }),
    state.markupScrolled
      ? ((S.scrollTop = n.top),
        (S.scrollLeft = n.left),
        (w.scrollTop = n.top))
      : ((S.scrollLeft = Math.max(0, mkStatusX(s) - 0.6 * S.clientWidth)),
        (state.markupScrolled = !0)));
  // A Marked-up rerender must not send the user back to the reporting header.
  const restoredRoot = document.getElementById("mkRoot");
  if (restoredRoot) restoredRoot.scrollTop = n.rootTop;
  const restoredOverview = document.getElementById("mkOverviewPane");
  if (restoredOverview) restoredOverview.scrollTop = n.ovTop;
  uxSyncSelection();
  if (typeof syncViewTabs === "function") syncViewTabs();
}
function mkNonWorkingColumnsHtml(e, t) {
  let a = "",
    n = new Date(activeMinDate()),
    s = 0;
  const o = displayEndDate();
  for (; n <= o; )
    (mkIsNonWorkingDay(n) &&
      (a += `<div style="position:absolute;left:${s}px;top:0;width:${DAY_PX}px;height:${t}px;background:var(--weekend);"></div>`),
      n.setDate(n.getDate() + 1),
      (s += DAY_PX));
  return a;
}
function renderMarkupGanttBody(e, t) {
  const a = document.getElementById("ganttBody"),
    n = totalWidth(),
    s = state.markupRows || state.rows,
    o =
      state.rowOffsets && state.rowOffsets.length === s.length
        ? state.rowOffsets
        : s.map((e, t) => ({ top: 24 * t, height: 24 })),
    r = o.length ? o[o.length - 1].top + o[o.length - 1].height : 0;
  ((a.style.width = n + "px"), (a.style.height = r + "px"));
  const i = mkStatusX(e);
  let l = state.mkCalendar
      ? mkNonWorkingColumnsHtml(n, r)
      : weekendColumnsHtml(n, r),
    d = "",
    c = "",
    u = "",
    m = `M ${i} 0`;
  const p = "#d13438",
    h = "#107c10";
  (s.forEach((a, s) => {
    const r = o[s].top,
      g = o[s].height,
      f = r + g * (4 / 24),
      y = g * (13 / 24),
      k = r + g / 2;
    if (
      ((l += `<div class="gantt-row" style="top:${r}px;height:${g}px;width:${n}px;${"leaf" === a.type ? "" : "background:var(--surface-soft);"}"></div>`),
      "group" === a.type || "summary" === a.type)
    ) {
      let e = a.start,
        n = a.finish;
      // Summary bars already use the live aggregate dates (a.start/finish).
      return void (d += summaryBarSvg(dateToX(e), dateEndX(n), r, g));
    }
    const b = a.task,
      v = t[b.id],
      w = b.start,
      S = b.finish,
      reference = mkBaselineReferenceDates(b),
      $ = reference ? [reference.s, reference.f] : null;
    if ($ && $[0] && $[1]) {
      const e = dateToX($[0]),
        t = dateEndX($[1]),
        a = f + y + 3;
      d += `<line x1="${e}" y1="${a}" x2="${t}" y2="${a}" stroke="#8c8c8c" stroke-width="2" pointer-events="none"/>
              <line x1="${e}" y1="${a - 3}" x2="${e}" y2="${a + 3}" stroke="#8c8c8c" stroke-width="2" pointer-events="none"/>
              <line x1="${t}" y1="${a - 3}" x2="${t}" y2="${a + 3}" stroke="#8c8c8c" stroke-width="2" pointer-events="none"/>`;
    }
    if (b.isMilestone)
      return void (d += milestoneDiamondSvg(
        dateToX(b.start),
        k,
        "#c8c6c4",
        "#8c8c8c",
      ));
    const I = dateToX(w),
      C = dateEndX(S),
      D = Math.max(C - I, 4);
    if (!v)
      return void (d += `<rect x="${I}" y="${f}" width="${D}" height="${y}" rx="2" fill="#d9d8d6" stroke="#a6a6a6" stroke-width="1"/>`);
    let x, E, M;
    ("behind" === v.kind
      ? ((x = p), (E = "#f6d3d5"), (M = p))
      : "notstarted" === v.kind
        ? ((x = "#a6a6a6"), (E = "#f3f2f1"), (M = "#8c8c8c"))
        : ((x = "done" === v.kind ? "#107c10" : h),
          (E = "#d4ead2"),
          (M = h)),
      (d += `<rect x="${I}" y="${f}" width="${D}" height="${y}" rx="2" fill="${E}"/>\n      <rect x="${I}" y="${f}" width="${(D * v.actual) / 100}" height="${y}" rx="2" fill="${x}"/>\n      <rect x="${I}" y="${f}" width="${D}" height="${y}" rx="2" fill="none" stroke="${M}" stroke-width="1"/>`));
    const T = "done" !== v.kind && (v.actual > 0 || e >= v.s),
      _ = T,
      L = T ? mkPosToX(v.s, v.p) : i;
    if (
      ((m += ` L ${i} ${r + 2} L ${L} ${k} L ${i} ${r + g - 2}`),
      _ &&
        (u += `<circle cx="${L}" cy="${k}" r="5.5" fill="${p}" stroke="#fff" stroke-width="2"/>`),
      "behind" === v.kind && v.daysLate > 0.05)
    ) {
      const e = `${v.daysLate.toFixed(1)} days behind`,
        t = 6.6 * e.length + 12;
      let a = Math.max(i, C) + 8;
      (a + t > n - 4 && (a = Math.max(4, Math.min(L, I, i) - t - 8)),
        (c += `<g><rect x="${a}" y="${k - 8}" width="${t}" height="16" fill="#fff" stroke="${p}" stroke-width="1"/>\n        <text x="${a + 5}" y="${k + 4}" font-size="11" font-weight="700" font-family="Segoe UI, Tahoma, Arial, sans-serif" fill="${p}">${e}</text></g>`));
    }
  }),
    (m += ` L ${i} ${r}`),
    (a.innerHTML =
      l +
      `\n    <svg width="${n}" height="${r}" style="position:absolute;top:0;left:0;">\n      ${d}\n      <line x1="${i}" y1="0" x2="${i}" y2="${r}" stroke="${p}" stroke-width="1" stroke-dasharray="3 3" opacity=".55"/>\n      <path d="${m}" fill="none" stroke="${p}" stroke-width="2.25" stroke-linejoin="round"/>\n      ${u}${c}\n    </svg>`));
  const g = document.getElementById("ganttHeader");
  g &&
    ((g.style.position = "sticky"),
    g.insertAdjacentHTML(
      "beforeend",
      `<div class="mk-status-tag" style="left:${i}px">Status date · ${mkFmtDay(e)}</div>`,
    ));
}
function mkPlannedAt(e, t) {
  let a = 0,
    n = 0;
  return (
    e.forEach((e) => {
      const s =
        t < e.s
          ? 0
          : t > e.f
            ? 100
            : (Math.min(mkWorkdays(e.s, t), e.D) / e.D) * 100;
      ((a += e.D), (n += s * e.D));
    }),
    a ? n / a : 0
  );
}
/* Responsive, interactive programme performance chart. */
function renderMarkupChart(info, statusDate) {
  const host = document.getElementById("mkChart");
  if (!host) return;
  state.markupStatusDate = statusDate;
  const eligible = new Set(
    state.tasks
      .filter(
        (task) =>
          state.selectedGroups.has(task.resolvedGroup) &&
          taskMatchesFilter(task),
      )
      .map((task) => task.id),
  );
  const items = Object.values(info).filter((entry) =>
    eligible.has(entry.t.id),
  );
  const filtered =
    state.taskFilter.scopeRoots !== null ||
    state.taskFilter.departments !== null ||
    !state.taskFilter.showCompleted ||
    !state.taskFilter.showIncomplete ||
    !!state.taskFilter.dateFrom ||
    !!state.taskFilter.dateTo;
  const head = `<div class="mk-panel-head mk-performance-head">
          <span>Live planned vs actual</span>
          <div class="mk-performance-tools">
            <span class="mk-chart-legend">
              <span><i class="mk-legend-line mk-legend-plan"></i>Live plan</span>
              <span><i class="mk-legend-line mk-legend-actual"></i>Actual</span>
            </span>
            ${
              items.length
                ? `<div class="mk-chart-actions" role="group" aria-label="Chart timeline navigation">
              <button type="button" data-chart-action="previous" title="Move timeline earlier" aria-label="Move timeline earlier">←</button>
              <button type="button" data-chart-action="zoomout" title="Zoom out" aria-label="Zoom out">−</button>
              <button type="button" data-chart-action="zoomin" title="Zoom in" aria-label="Zoom in">+</button>
              <button type="button" data-chart-action="next" title="Move timeline later" aria-label="Move timeline later">→</button>
              <button type="button" data-chart-action="fit" title="Show full programme timeline">Fit</button>
            </div>`
                : ""
            }
          </div>
        </div>`;
  if (!items.length) {
    host.innerHTML =
      head +
      '<div class="mk-chart-note">No progress-tracked activities in this selection.</div>';
    return;
  }
  const plannedStart = Math.min(
    ...items.map((entry) => entry.s.getTime()),
  );
  const plannedFinish = Math.max(
    ...items.map((entry) => entry.f.getTime()),
  );
  const weekEnd = (date) => {
    const d = new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
    );
    d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7));
    return d;
  };
  const weeks = [];
  for (
    let d = weekEnd(mkAddDays(new Date(plannedStart), -7));
    d <= weekEnd(new Date(plannedFinish)) && weeks.length < 400;
    d = mkAddDays(d, 7)
  )
    weeks.push(d);
  const day = 86400000;
  const minTime = Math.min(
    plannedStart,
    weeks[0]?.getTime() || plannedStart,
    statusDate.getTime(),
  );
  const maxTime = Math.max(
    plannedFinish,
    weeks[weeks.length - 1]?.getTime() || plannedFinish,
    statusDate.getTime(),
  );
  // Keep chart navigation within the available programme timeline.
  const chartKey = `${plannedStart}:${plannedFinish}:${[...eligible].join(",")}`;
  if (state.mkChartKey !== chartKey) {
    state.mkChartKey = chartKey;
    state.mkChartWindow = null;
  }
  const totalSpan = Math.max(day, maxTime - minTime);
  const minimumSpan = Math.min(
    totalSpan,
    Math.max(28 * day, totalSpan / 16),
  );
  const savedView = state.mkChartWindow;
  const validView =
    savedView &&
    savedView.min >= minTime &&
    savedView.max <= maxTime &&
    savedView.max - savedView.min >= minimumSpan - day;
  const viewMin = validView ? savedView.min : minTime;
  const viewMax = validView ? savedView.max : maxTime;
  if (!validView) state.mkChartWindow = null;
  const changeChartView = (start, end) => {
    const span = Math.min(totalSpan, Math.max(minimumSpan, end - start));
    const nextMin = Math.max(minTime, Math.min(maxTime - span, start));
    state.mkChartWindow = { min: nextMin, max: nextMin + span };
    renderMarkupChart(info, statusDate);
  };
  const plannedPoints = weeks.map((d) => ({
    date: d,
    value: mkPlannedAt(items, d),
  }));
  let weight = 0,
    completed = 0;
  for (const entry of items) {
    weight += entry.D;
    completed += entry.actual * entry.D;
  }
  const actualNow = weight ? completed / weight : 0;
  const plannedNow = mkPlannedAt(items, statusDate);
  const delta = mkDisplayVariance(actualNow, plannedNow);
  const history = (filtered ? [] : state.markupHistory || [])
    .filter(
      (row) =>
        row &&
        row.date &&
        Number.isFinite(row.actual) &&
        row.date <= statusDate,
    )
    .sort((a, b) => a.date - b.date);
  const width = Math.max(300, Math.floor(host.clientWidth - 24));
  const height = Math.max(
    130,
    Math.min(530, Math.floor(host.clientHeight - 110) || 160),
  );
  const margin = { left: 39, right: 14, top: 13, bottom: 27 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const x = (date) =>
    margin.left +
    (plotW * (date.getTime() - viewMin)) / Math.max(1, viewMax - viewMin);
  const y = (value) =>
    margin.top + plotH * (1 - Math.max(0, Math.min(100, value)) / 100);
  const fmt = (date) =>
    date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  const escSvg = (value) =>
    String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  let svg = "";
  for (const pct of [0, 25, 50, 75, 100]) {
    const yy = y(pct);
    svg += `<line x1="${margin.left}" x2="${width - margin.right}" y1="${yy}" y2="${yy}" stroke="var(--border)" stroke-width=".8" opacity=".75"/>`;
    svg += `<text x="${margin.left - 8}" y="${yy + 3.5}" text-anchor="end" class="mk-chart-axis">${pct}%</text>`;
  }
  // Labels use evenly spaced dates and clamp inside the plotting area.
  const ticks = Math.min(6, Math.max(2, Math.floor(plotW / 105)));
  for (let i = 0; i < ticks; i++) {
    const ratio = i / (ticks - 1);
    const d = new Date(viewMin + (viewMax - viewMin) * ratio);
    const xx = margin.left + plotW * ratio;
    svg += `<text x="${xx}" y="${height - 6}" text-anchor="${i === 0 ? "start" : i === ticks - 1 ? "end" : "middle"}" class="mk-chart-axis">${escSvg(d.toLocaleDateString("en-GB", { month: "short", year: "2-digit" }))}</text>`;
  }
  const plannedPath = plannedPoints
    .map(
      (point, index) =>
        `${index ? "L" : "M"}${x(point.date).toFixed(2)},${y(point.value).toFixed(2)}`,
    )
    .join(" ");
  // Performance zones: above the live plan is ahead (green), below is behind (red).
  if (plannedPoints.length) {
    const left = margin.left,
      right = width - margin.right,
      top = y(100),
      bottom = y(0);
    const edge = [
      `${left},${y(plannedPoints[0].value).toFixed(2)}`,
      ...plannedPoints.map(
        (point) =>
          `${x(point.date).toFixed(2)},${y(point.value).toFixed(2)}`,
      ),
      `${right},${y(plannedPoints[plannedPoints.length - 1].value).toFixed(2)}`,
    ];
    svg += `<polygon points="${[...edge, `${right},${top}`, `${left},${top}`].join(" ")}" fill="#107c10" opacity=".09" clip-path="url(#mkChartPlotClip)" pointer-events="none"/>`;
    svg += `<polygon points="${[...edge, `${right},${bottom}`, `${left},${bottom}`].join(" ")}" fill="#d13438" opacity=".08" clip-path="url(#mkChartPlotClip)" pointer-events="none"/>`;
  }
  svg += `<path d="${plannedPath}" fill="none" stroke="var(--text)" stroke-width="2" stroke-dasharray="5 4" stroke-linejoin="round" clip-path="url(#mkChartPlotClip)"/>`;
  const actualColor = "#D13438";
  host.style.setProperty("--mk-actual-color", actualColor);
  if (history.length) {
    let actualPath = "";
    history.forEach((row, index) => {
      const xx = x(row.date),
        yy = y(row.actual);
      actualPath += index
        ? ` H${xx.toFixed(2)} V${yy.toFixed(2)}`
        : `M${xx.toFixed(2)},${yy.toFixed(2)}`;
    });
    actualPath += ` H${x(statusDate).toFixed(2)} V${y(actualNow).toFixed(2)}`;
    svg += `<path d="${actualPath}" fill="none" stroke="${actualColor}" stroke-width="2.5" stroke-linejoin="round" clip-path="url(#mkChartPlotClip)"/>`;
  }
  const xx = x(statusDate);
  svg += `<line x1="${xx}" x2="${xx}" y1="${margin.top}" y2="${height - margin.bottom}" stroke="var(--text2)" stroke-width="1" stroke-dasharray="2 4" opacity=".7"/>`;
  svg += `<circle cx="${xx}" cy="${y(plannedNow)}" r="4" fill="var(--card)" stroke="var(--text)" stroke-width="1.8"/>`;
  svg += `<circle cx="${xx}" cy="${y(actualNow)}" r="4.5" fill="${actualColor}" stroke="var(--card)" stroke-width="1.5"/>`;
  svg += `<g class="mk-chart-crosshair" visibility="hidden" pointer-events="none">
          <line class="mk-chart-cursor" x1="0" x2="0" y1="${margin.top}" y2="${height - margin.bottom}" stroke="var(--primary)" stroke-width="1" stroke-dasharray="3 3"/>
          <line class="mk-chart-planned-guide" x1="${margin.left}" x2="${width - margin.right}" y1="0" y2="0" stroke="var(--text)" stroke-width="1" stroke-dasharray="3 3" opacity=".65"/>
          <circle class="mk-chart-planned-dot" cx="0" cy="0" r="4" fill="var(--card)" stroke="var(--text)" stroke-width="2"/>
          <line class="mk-chart-actual-guide" x1="${margin.left}" x2="${width - margin.right}" y1="0" y2="0" stroke="${actualColor}" stroke-width="1" stroke-dasharray="3 3" opacity=".65" visibility="hidden"/>
          <circle class="mk-chart-actual-dot" cx="0" cy="0" r="4" fill="${actualColor}" stroke="var(--card)" stroke-width="1.5" visibility="hidden"/>
        </g>`;
  const note = filtered
    ? "Current selection · historical whole-project snapshots excluded"
    : history.length
      ? "Historical actuals from weekly snapshots"
      : "Actual history will build as weekly snapshots become available";
  host.innerHTML =
    head +
    `<div class="mk-chart-values"><span>Planned <strong>${plannedNow.toFixed(1)}%</strong></span><span>Actual <strong style="color:${actualColor}">${actualNow.toFixed(1)}%</strong></span><span>Variance <strong style="color:${delta < -0.05 ? "var(--negative)" : "var(--positive)"}">${delta > 0 ? "+" : ""}${delta.toFixed(1)} %</strong></span></div>` +
    `<div class="mk-chart-visual"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Planned progress from ${fmt(new Date(viewMin))} to ${fmt(new Date(viewMax))}, current planned ${plannedNow.toFixed(1)} percent and actual ${actualNow.toFixed(1)} percent"><defs><clipPath id="mkChartPlotClip"><rect x="${margin.left}" y="${margin.top}" width="${plotW}" height="${plotH}"/></clipPath></defs>${svg}</svg><div class="mk-chart-tooltip" hidden></div></div>` +
    `<div class="mk-chart-note">${note}</div>`;
  host.querySelectorAll("[data-chart-action]").forEach((button) => {
    const action = button.dataset.chartAction;
    const span = viewMax - viewMin;
    button.disabled =
      (action === "previous" && viewMin <= minTime) ||
      (action === "next" && viewMax >= maxTime) ||
      (action === "zoomin" && span <= minimumSpan + day) ||
      ((action === "fit" || action === "zoomout") &&
        span >= totalSpan - day);
    button.addEventListener("click", () => {
      const midpoint = (viewMin + viewMax) / 2;
      if (action === "fit") {
        state.mkChartWindow = null;
        renderMarkupChart(info, statusDate);
      } else if (action === "zoomin" || action === "zoomout") {
        const newSpan = span * (action === "zoomin" ? 0.65 : 1.5);
        changeChartView(midpoint - newSpan / 2, midpoint + newSpan / 2);
      } else {
        const shift = span * (action === "previous" ? -0.3 : 0.3);
        changeChartView(viewMin + shift, viewMax + shift);
      }
    });
  });
  const surface = host.querySelector(".mk-chart-visual");
  const chart = surface.querySelector("svg");
  const tooltip = surface.querySelector(".mk-chart-tooltip");
  const crosshair = chart.querySelector(".mk-chart-crosshair");
  const cursor = chart.querySelector(".mk-chart-cursor");
  const plannedGuide = chart.querySelector(".mk-chart-planned-guide");
  const plannedDot = chart.querySelector(".mk-chart-planned-dot");
  const actualGuide = chart.querySelector(".mk-chart-actual-guide");
  const actualDot = chart.querySelector(".mk-chart-actual-dot");
  surface.addEventListener("pointermove", (event) => {
    const rect = chart.getBoundingClientRect();
    if (!rect.width) return;
    const sx = ((event.clientX - rect.left) * width) / rect.width;
    if (sx < margin.left || sx > width - margin.right) {
      tooltip.hidden = true;
      crosshair.setAttribute("visibility", "hidden");
      return;
    }
    const ratio = (sx - margin.left) / plotW;
    const d = new Date(viewMin + ratio * (viewMax - viewMin));
    const p = mkPlannedAt(items, d);
    const latest = history.filter((row) => row.date <= d).at(-1);
    const actualPoint =
      d.getTime() >= statusDate.getTime() - day * 0.5
        ? actualNow
        : latest?.actual;
    tooltip.innerHTML = `<b>${escSvg(fmt(d))}</b><span>Planned: ${p.toFixed(1)}%</span>${actualPoint != null ? `<span>Actual: ${Number(actualPoint).toFixed(1)}%</span>` : ""}`;
    tooltip.hidden = false;
    const tx = Math.max(
      8,
      Math.min(
        surface.clientWidth - tooltip.offsetWidth - 8,
        event.clientX - surface.getBoundingClientRect().left + 12,
      ),
    );
    tooltip.style.left = tx + "px";
    tooltip.style.top = "7px";
    cursor.setAttribute("x1", String(sx));
    cursor.setAttribute("x2", String(sx));
    const plannedY = String(y(p));
    plannedGuide.setAttribute("y1", plannedY);
    plannedGuide.setAttribute("y2", plannedY);
    plannedDot.setAttribute("cx", String(sx));
    plannedDot.setAttribute("cy", plannedY);
    const hasActual =
      actualPoint != null && Number.isFinite(Number(actualPoint));
    actualGuide.setAttribute(
      "visibility",
      hasActual ? "visible" : "hidden",
    );
    actualDot.setAttribute(
      "visibility",
      hasActual ? "visible" : "hidden",
    );
    if (hasActual) {
      const actualY = String(y(Number(actualPoint)));
      actualGuide.setAttribute("y1", actualY);
      actualGuide.setAttribute("y2", actualY);
      actualDot.setAttribute("cx", String(sx));
      actualDot.setAttribute("cy", actualY);
    }
    crosshair.setAttribute("visibility", "visible");
  });
  surface.addEventListener("pointerleave", () => {
    tooltip.hidden = true;
    crosshair.setAttribute("visibility", "hidden");
  });
  // Avoid a continuous re-layout while hidden; keep the resize observer only once.
  if (
    !host._mkChartResizeObserver &&
    typeof ResizeObserver !== "undefined"
  ) {
    let frame = 0,
      lastWidth = host.clientWidth;
    host._mkChartResizeObserver = new ResizeObserver((entries) => {
      const nextWidth = Math.round(entries[0]?.contentRect.width || 0);
      if (Math.abs(nextWidth - lastWidth) < 2 || !nextWidth) return;
      lastWidth = nextWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (
          state.activeView === "markup" &&
          state.markupInfo &&
          host.isConnected
        )
          renderMarkupChart(
            state.markupInfo,
            state.markupStatusDate || statusDate,
          );
      });
    });
    host._mkChartResizeObserver.observe(host);
  }
}
function mkAttnComment(e) {
  const t = mkCommentsNow(e);
  if (!t.length) return "";
  const a = t[t.length - 1],
    n = [a.who, (a.when || "").split(" ")[0]].filter(Boolean).join(", ");
  return `<button type="button" class="mk-attn-cmt" data-cmt="${escapeHtml(e.id)}" title="Open all comments">${MK_CMT_ICON}<span>${n ? `<b>${escapeHtml(n)}:</b> ` : ""}${escapeHtml(a.body)}</span>${t.length > 1 ? `<span class="mk-attn-cmt-more">+${t.length - 1}</span>` : ""}</button>`;
}
function renderMarkupAttention(e) {
  const t = document.getElementById("mkAttn");
  if (!t) return;
  const a = new Set(
      state.tasks
        .filter(
          (e) =>
            state.selectedGroups.has(e.resolvedGroup) &&
            taskMatchesFilter(e),
        )
        .map((e) => e.id),
    ),
    n = Object.values(e)
      .filter((e) => "behind" === e.kind && a.has(e.t.id))
      .sort((e, t) => t.daysLate - e.daysLate);
  if (!n.length)
    return void (t.innerHTML =
      '<div class="mk-attn-head"><span>Needs attention</span></div><div class="mk-attn-none">Nothing behind plan. ✓</div>');
  t.innerHTML = `<div class="mk-attn-head"><span class="mk-bad">⚠</span><span>Needs attention</span><span class="mk-attn-count">${n.length}</span><span class="mk-attn-worst">Worst delay: <strong>${n[0].daysLate.toFixed(1)} working days</strong></span></div>\n    <div class="mk-attn-list">${(state.mkAttnAll ? n : n.slice(0, 6)).map((e) => `\n      <div class="mk-attn-item" data-id="${e.t.id}">\n        <div class="mk-attn-name">${escapeHtml(mkPath(e.t))}</div>\n        <div class="mk-attn-bar"><div class="mk-mini"><div class="mk-mini-fill bad" style="width:${e.actual}%"></div><div class="mk-mini-mark" style="left:${e.planned}%"></div></div>\n          <div class="mk-attn-sub">${e.actual.toFixed(1)}% / ${e.planned.toFixed(1)}%</div></div>\n        <div class="mk-attn-days mk-bad">${e.daysLate.toFixed(1)}<span> days</span></div>\n        ${mkAttnComment(e.t)}\n      </div>`).join("")}</div>\n    ${n.length > 6 ? `<button class="mk-seg mk-attn-more" style="margin:8px 0 0">${state.mkAttnAll ? "Show the 6 worst" : `Show all ${n.length}`}</button>` : ""}`;
  const s = t.querySelector(".mk-attn-more");
  (s &&
    s.addEventListener("click", () => {
      ((state.mkAttnAll = !state.mkAttnAll), renderMarkupAttention(e));
    }),
    t.querySelectorAll(".mk-attn-cmt").forEach((e) =>
      e.addEventListener("click", (t) => {
        (t.stopPropagation(), mkOpenComments(e.dataset.cmt));
      }),
    ),
    t.querySelectorAll(".mk-attn-item").forEach((item) => {
      item.setAttribute("role", "button");
      item.setAttribute("tabindex", "0");
      item.setAttribute(
        "aria-label",
        "Open " +
          (state.byId[item.dataset.id]?.name || "task") +
          " in the programme",
      );
      item.addEventListener("click", (event) => {
        if (event.target.closest(".mk-attn-cmt")) return;
        uxNavigateToTask(item.dataset.id, { openPanel: true });
      });
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          uxNavigateToTask(item.dataset.id, { openPanel: true });
        }
      });
    }));
}
async function exportMarkupPdf() {
  const progress = progressModal(
    "Preparing readable marked-up programme PDF",
  );
  try {
    if (state.activeView !== "markup" || !state.markupInfo) {
      throw new Error("Open Marked-up Programme before exporting.");
    }
    if (!window.jspdf?.jsPDF) {
      throw new Error("The PDF library has not loaded.");
    }

    // The PDF is deliberately drawn as text, lines and shapes.
    // Never rasterise the entire scrolling workspace: its Gantt is too
    // wide, and its table uses virtualised DOM rows.
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({
      orientation: "landscape",
      unit: "mm",
      format: "a3",
      compress: true,
    });
    const PAGE_W = 420;
    const M = 14;
    const RIGHT = PAGE_W - M;
    const DAY_MS = 86400000;
    const BLACK = [36, 47, 44];
    const GREY = [100, 113, 107];
    const LIGHT = [226, 233, 227];
    const RED = [207, 49, 58];
    const GREEN = [29, 126, 68];
    const HOLDEN = [92, 137, 54];
    const WHITE = [255, 255, 255];
    const safe = (value) =>
      String(value ?? "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[\u2010-\u2015]/g, "-")
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201c\u201d]/g, '"')
        .replace(/[\u2022\u00b7]/g, " | ")
        .replace(/[\u2265]/g, ">=")
        .replace(/[^\x20-\x7e]/g, "");
    const txt = (
      value,
      x,
      y,
      size = 9,
      color = BLACK,
      style = "normal",
      options,
    ) => {
      pdf.setFont("helvetica", style);
      pdf.setFontSize(size);
      pdf.setTextColor(...color);
      pdf.text(safe(value), x, y, options);
    };
    const clipped = (value, maxWidth, size = 9, style = "normal") => {
      pdf.setFont("helvetica", style);
      pdf.setFontSize(size);
      let output = safe(value);
      if (pdf.getTextWidth(output) <= maxWidth) return output;
      while (output.length && pdf.getTextWidth(output + "...") > maxWidth)
        output = output.slice(0, -1);
      return output ? output + "..." : "";
    };
    const stroke = (color = LIGHT, width = 0.25) => {
      pdf.setDrawColor(...color);
      pdf.setLineWidth(width);
    };
    const fill = (color) => pdf.setFillColor(...color);
    const rect = (x, y, w, h, bg, line = LIGHT) => {
      fill(bg);
      stroke(line);
      pdf.roundedRect(x, y, w, h, 1.2, 1.2, "FD");
    };
    const dateLabel = (d) =>
      d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    const projectName = state.boardName || "Programme";
    const statusDate = mkToday();
    const source =
      mkSource() === "snapshot"
        ? "SNAPSHOT ACTUALS - LIVE PLAN RECOMPUTED"
        : "LIVE PREVIEW ";
    const measure = mkMeasureText();
    const info = state.markupInfo;
    const eligible = state.tasks.filter(
      (task) =>
        state.selectedGroups.has(task.resolvedGroup) &&
        taskMatchesFilter(task),
    );
    const includedIds = new Set(eligible.map((task) => String(task.id)));
    const tracked = Object.values(info).filter((entry) =>
      includedIds.has(String(entry.t.id)),
    );
    const metrics = mkAggregate(eligible, info);
    const late = tracked
      .filter((entry) => entry.kind === "behind")
      .sort((a, b) => b.daysLate - a.daysLate);
    // Build a separate, fully expanded print tree. The on-screen rows are
    // intentionally NOT used: they omit descendants of collapsed parents
    // and may be virtualised. Honour the selected area/department filters,
    // and honour Behind plan only if that filter is active.
    const printableLeafIds = new Set(
      eligible
        .filter(
          (task) =>
            !state.mkOnlyBehind || info[task.id]?.kind === "behind",
        )
        .map((task) => String(task.id)),
    );
    const subtreeLeaves = new Map();
    const getPrintableLeaves = (node, visiting = new Set()) => {
      if (!node || visiting.has(String(node.id))) return [];
      if (subtreeLeaves.has(String(node.id)))
        return subtreeLeaves.get(String(node.id));
      visiting.add(String(node.id));
      const children = Array.isArray(node.children) ? node.children : [];
      const leaves = children.length
        ? children.flatMap((child) => getPrintableLeaves(child, visiting))
        : printableLeafIds.has(String(node.id))
          ? [node]
          : [];
      visiting.delete(String(node.id));
      subtreeLeaves.set(String(node.id), leaves);
      return leaves;
    };
    const rows = [];
    const nodesByGroup = new Map();
    for (const node of Object.values(state.byId || {})) {
      if (node.parentId && state.byId[node.parentId]) continue;
      const groupName = node.resolvedGroup || "Ungrouped";
      if (!state.selectedGroups.has(groupName)) continue;
      if (!nodesByGroup.has(groupName)) nodesByGroup.set(groupName, []);
      nodesByGroup.get(groupName).push(node);
    }
    const orderedNodes = (nodes) =>
      sortProgrammeSiblings(nodes, state.sortMode);
    const appendNode = (node, depth, wbs) => {
      const leaves = getPrintableLeaves(node);
      if (!leaves.length) return;
      const children = Array.isArray(node.children) ? node.children : [];
      if (children.length) {
        rows.push({
          type: "summary",
          depth,
          nodeId: node.id,
          name: node.name,
          wbs,
          printLeaves: leaves,
        });
        orderedNodes(children).forEach((child, i) =>
          appendNode(child, depth + 1, `${wbs}.${i + 1}`),
        );
      } else {
        rows.push({ type: "leaf", depth, task: node, wbs });
      }
    };
    [...nodesByGroup].forEach(([name, roots], groupIndex) => {
      const leaves = roots.flatMap((root) => getPrintableLeaves(root));
      if (!leaves.length) return;
      rows.push({
        type: "group",
        depth: 0,
        name,
        printLeaves: leaves,
        wbs: String(groupIndex + 1),
      });
      orderedNodes(roots).forEach((root, i) =>
        appendNode(root, 1, `${groupIndex + 1}.${i + 1}`),
      );
    });
    if (!rows.length)
      throw new Error(
        "No activities match the current programme filters.",
      );
    const isFiltered =
      state.taskFilter.scopeRoots !== null ||
      state.taskFilter.departments !== null ||
      !state.taskFilter.showCompleted ||
      !state.taskFilter.showIncomplete ||
      !!state.taskFilter.dateFrom ||
      !!state.taskFilter.dateTo;
    const dateValues = tracked.flatMap((entry) =>
      [entry.s, entry.f]
        .map((date) => (date instanceof Date ? date.getTime() : NaN))
        .filter(Number.isFinite),
    );
    const fullStart = dateValues.length
      ? dateValues.reduce((min, time) => Math.min(min, time), Infinity)
      : statusDate.getTime() - 90 * DAY_MS;
    const fullEnd = dateValues.length
      ? dateValues.reduce((max, time) => Math.max(max, time), -Infinity)
      : statusDate.getTime() + 90 * DAY_MS;
    const minTime = fullStart;
    const maxTime = Math.max(fullEnd, statusDate.getTime()) + 10 * DAY_MS;
    const rangeMs = Math.max(DAY_MS, maxTime - minTime);

    const drawHead = (section, detail = "") => {
      fill(HOLDEN);
      pdf.rect(M, 9, 3, 17, "F");
      txt(
        clipped(projectName + "  |  " + section, 330, 16, "bold"),
        M + 7,
        17.5,
        16,
        BLACK,
        "bold",
      );
      txt(
        `${source}  |  ${dateLabel(statusDate)}  |  ${measure}${detail ? "  |  " + detail : ""}`,
        M + 7,
        24.5,
        8.8,
        GREY,
      );
      stroke(LIGHT);
      pdf.line(M, 29, RIGHT, 29);
    };
    const drawFooter = (page, total) => {
      stroke(LIGHT);
      pdf.line(M, 287, RIGHT, 287);
      txt(
        clipped(
          `${projectName.replace(/^\d{4}-\d+\s*\|\s*/, "")} | ${source} | ${measure}`,
          295,
          8,
        ),
        M,
        292,
        8,
        GREY,
      );
      txt(`Page ${page} of ${total}`, RIGHT, 292, 8, GREY, "normal", {
        align: "right",
      });
    };
    const chartRangeX = (time, left, width) =>
      left +
      ((Math.max(minTime, Math.min(maxTime, time)) - minTime) / rangeMs) *
        width;

    // Page 1: readable overview, plotted vector chart, and priorities.
    const drawSummary = () => {
      drawHead("Programme Overview");
      const cards = metrics
        ? [
            {
              label: "PLANNED",
              value: `${metrics.planned.toFixed(1)}%`,
              note: "Target progress",
              tone: "neutral",
            },
            {
              label: "ACTUAL",
              value: `${metrics.actual.toFixed(1)}%`,
              note:
                metrics.actual < metrics.planned
                  ? "Behind plan"
                  : metrics.actual > metrics.planned
                    ? "Ahead of plan"
                    : "On plan",
              tone: metrics.actual < metrics.planned ? "bad" : "good",
            },
            {
              label: "VARIANCE",
              value: `${mkDisplayVariance(metrics.actual, metrics.planned) > 0 ? "+" : ""}${mkDisplayVariance(metrics.actual, metrics.planned).toFixed(1)}%`,
              note:
                mkDisplayVariance(metrics.actual, metrics.planned) < 0
                  ? "Negative variance"
                  : mkDisplayVariance(metrics.actual, metrics.planned) > 0
                    ? "Positive variance"
                    : "On plan",
              tone:
                mkDisplayVariance(metrics.actual, metrics.planned) < 0
                  ? "bad"
                  : "good",
            },
            {
              label: "WORST DELAY",
              value:
                metrics.worst == null
                  ? "-"
                  : `${Math.max(0, metrics.worst).toFixed(1)} days`,
              note:
                metrics.worst == null
                  ? "No active activities"
                  : metrics.worst > 0.05
                    ? "Delay identified"
                    : "No delay identified",
              tone:
                metrics.worst == null
                  ? "neutral"
                  : metrics.worst > 0.05
                    ? "bad"
                    : "good",
            },
            {
              label: "TASKS BEHIND",
              value: String(metrics.behind),
              note: metrics.behind
                ? "Require attention"
                : "No activities flagged",
              tone: metrics.behind ? "bad" : "good",
            },
          ]
        : [];
      const gap = 4;
      const cardW = (PAGE_W - M * 2 - gap * 4) / 5;
      cards.forEach((c, i) => {
        const x = M + i * (cardW + gap);
        const accent =
          c.tone === "bad" ? RED : c.tone === "good" ? GREEN : GREY;
        const bg =
          c.tone === "bad"
            ? [255, 245, 245]
            : c.tone === "good"
              ? [244, 250, 245]
              : [250, 252, 249];
        rect(x, 36, cardW, 33, bg);
        fill(accent);
        pdf.rect(x, 36.4, 1.8, 32, "F");
        txt(c.label, x + 5, 43, 8, GREY, "bold");
        txt(
          clipped(c.value, cardW - 10, 20, "bold"),
          x + 5,
          57,
          19,
          accent,
          "bold",
        );
        txt(clipped(c.note, cardW - 10, 8), x + 5, 64.7, 8, accent);
      });
      if (!cards.length)
        txt(
          "No progress-tracked activities in this selection.",
          M,
          55,
          12,
          GREY,
        );

      const chartX = M,
        chartY = 78,
        chartW = 190,
        chartH = 141;
      rect(chartX, chartY, chartW, chartH, WHITE);
      txt(
        "Planned vs actual",
        chartX + 6,
        chartY + 10,
        12,
        BLACK,
        "bold",
      );
      txt(
        "Planned - dashed",
        chartX + chartW - 112,
        chartY + 10,
        8,
        GREY,
      );
      txt("Actual - solid", chartX + chartW - 55, chartY + 10, 8, GREY);
      const px = chartX + 17,
        py = chartY + 20,
        pw = chartW - 28,
        ph = chartH - 51;
      if (tracked.length) {
        const yy = (pct) =>
          py + ph * (1 - Math.max(0, Math.min(100, pct)) / 100);
        const xx = (t) => chartRangeX(t, px, pw);
        [0, 25, 50, 75, 100].forEach((pct) => {
          stroke([229, 232, 230], 0.2);
          pdf.line(px, yy(pct), px + pw, yy(pct));
          txt(pct + "%", px - 3, yy(pct) + 1.2, 7.5, GREY, "normal", {
            align: "right",
          });
        });
        for (let i = 0; i <= 4; i++) {
          const t = minTime + (rangeMs * i) / 4;
          txt(
            new Date(t).toLocaleDateString("en-GB", {
              month: "short",
              year: "2-digit",
            }),
            xx(t),
            py + ph + 7,
            7.7,
            GREY,
            "normal",
            { align: i === 0 ? "left" : i === 4 ? "right" : "center" },
          );
        }
        const weekPoints = [];
        for (
          let t = minTime;
          t < maxTime && weekPoints.length < 450;
          t += 7 * DAY_MS
        )
          weekPoints.push([xx(t), yy(mkPlannedAt(tracked, new Date(t)))]);
        weekPoints.push([
          xx(maxTime),
          yy(mkPlannedAt(tracked, new Date(maxTime))),
        ]);
        stroke(BLACK, 0.58);
        pdf.setLineDashPattern([1.6, 1.1], 0);
        weekPoints.forEach((point, i) => {
          if (i)
            pdf.line(
              weekPoints[i - 1][0],
              weekPoints[i - 1][1],
              point[0],
              point[1],
            );
        });
        pdf.setLineDashPattern([], 0);
        const w = tracked.reduce((sum, entry) => sum + entry.D, 0);
        const actualNow = w
          ? tracked.reduce(
              (sum, entry) => sum + entry.actual * entry.D,
              0,
            ) / w
          : 0;
        const plannedNow = mkPlannedAt(tracked, statusDate);
        const actualTone = actualNow < plannedNow - 0.05 ? RED : GREEN;
        const history = (isFiltered ? [] : state.markupHistory || [])
          .filter(
            (row) =>
              row &&
              row.date &&
              Number.isFinite(row.actual) &&
              row.date <= statusDate,
          )
          .sort((a, b) => a.date - b.date);
        stroke(actualTone, 0.65);
        if (history.length) {
          let prev = [
            xx(history[0].date.getTime()),
            yy(history[0].actual),
          ];
          history.slice(1).forEach((row) => {
            const next = [xx(row.date.getTime()), yy(row.actual)];
            pdf.line(prev[0], prev[1], next[0], prev[1]);
            pdf.line(next[0], prev[1], next[0], next[1]);
            prev = next;
          });
          pdf.line(prev[0], prev[1], xx(statusDate.getTime()), prev[1]);
          pdf.line(
            xx(statusDate.getTime()),
            prev[1],
            xx(statusDate.getTime()),
            yy(actualNow),
          );
        }
        stroke(GREY, 0.3);
        pdf.setLineDashPattern([1, 1.6], 0);
        pdf.line(
          xx(statusDate.getTime()),
          py,
          xx(statusDate.getTime()),
          py + ph,
        );
        pdf.setLineDashPattern([], 0);
        fill(WHITE);
        stroke(BLACK, 0.6);
        pdf.circle(xx(statusDate.getTime()), yy(plannedNow), 1.35, "FD");
        fill(actualTone);
        pdf.setDrawColor(...WHITE);
        pdf.circle(xx(statusDate.getTime()), yy(actualNow), 1.7, "FD");
        txt(
          `As of ${dateLabel(statusDate)}: planned ${plannedNow.toFixed(1)}%, actual ${actualNow.toFixed(1)}%`,
          chartX + 6,
          chartY + chartH - 7,
          8.5,
          actualTone,
        );
        if (!history.length)
          txt(
            "Actual history unavailable: current value shown as a point.",
            chartX + 6,
            chartY + chartH - 12.3,
            7.5,
            GREY,
          );
      } else
        txt(
          "No progress-tracked activities in the current selection.",
          chartX + 8,
          chartY + 34,
          10,
          GREY,
        );
    };

    // A3 Gantt pages: every page repeats the activity names, progress and
    // delay columns alongside an aligned full-range date axis.
    const COL = {
      number: M,
      task: M + 12,
      planned: M + 126,
      actual: M + 145,
      delay: M + 165,
      gantt: M + 192,
      end: RIGHT,
    };
    const ganttW = COL.end - COL.gantt;
    const rowTop = 56;
    const rowHeight = 6.4;
    const rowsPerPage = Math.floor((283 - rowTop) / rowHeight);
    const pagesOfRows = Math.ceil(rows.length / rowsPerPage);
    const showGantt = (pageIndex) => {
      const first = pageIndex * rowsPerPage;
      const slice = rows.slice(first, first + rowsPerPage);
      drawHead(
        "Marked-up Programme",
        `Activities ${first + 1}-${first + slice.length} of ${rows.length}`,
      );
      // Repeat the hierarchy context on continuation pages so deeply
      // indented tasks never lose their parent area/scope.
      const firstNode =
        slice[0]?.type === "leaf"
          ? slice[0].task
          : slice[0]?.type === "summary"
            ? state.byId[slice[0].nodeId]
            : null;
      if (first > 0 && firstNode?.parentId) {
        const parents = [];
        const seenParents = new Set();
        let parent = state.byId[firstNode.parentId];
        while (parent && !seenParents.has(String(parent.id))) {
          seenParents.add(String(parent.id));
          parents.unshift(parent.name);
          parent = parent.parentId ? state.byId[parent.parentId] : null;
        }
        if (parents.length)
          txt(
            clipped(
              "Continued: " + parents.join(" / "),
              RIGHT - M - 2,
              7.8,
            ),
            M + 1,
            33.1,
            7.8,
            GREY,
          );
      }
      fill([247, 249, 247]);
      stroke(LIGHT);
      pdf.rect(M, 35, PAGE_W - 2 * M, 18, "FD");
      txt("#", COL.number + 1, 46.5, 8.5, GREY, "bold");
      txt(
        "Area / scope / activity",
        COL.task + 1,
        46.5,
        8.8,
        GREY,
        "bold",
      );
      txt("Plan", COL.planned + 1, 46.5, 8.8, GREY, "bold");
      txt("Actual", COL.actual + 1, 46.5, 8.8, GREY, "bold");
      txt("Delay", COL.delay + 1, 46.5, 8.8, GREY, "bold");
      txt("Scheduled programme", COL.gantt + 3, 39.8, 8.8, GREY, "bold");
      const xAt = (t) => COL.gantt + ((t - minTime) / rangeMs) * ganttW;
      const dStart = new Date(minTime);
      let tick = new Date(dStart.getFullYear(), dStart.getMonth() + 1, 1);
      let lastTickX = -Infinity;
      while (tick.getTime() < maxTime) {
        const x = xAt(tick.getTime());
        stroke([230, 235, 230], 0.2);
        pdf.line(x, 53, x, rowTop + slice.length * rowHeight);
        if (x - lastTickX > 19 && x < RIGHT - 12) {
          txt(
            tick.toLocaleDateString("en-GB", {
              month: "short",
              year: "2-digit",
            }),
            x + 1,
            49,
            7.4,
            GREY,
          );
          lastTickX = x;
        }
        tick = new Date(tick.getFullYear(), tick.getMonth() + 1, 1);
      }
      // Match the on-screen status date: end of the latest working day.
      const workStatus = new Date(statusDate);
      while (mkIsNonWorkingDay(workStatus))
        workStatus.setDate(workStatus.getDate() - 1);
      const nowX = xAt(workStatus.getTime() + DAY_MS);
      stroke(RED, 0.35);
      pdf.setLineDashPattern([1.2, 1.8], 0);
      pdf.line(nowX, 53, nowX, rowTop + slice.length * rowHeight);
      pdf.setLineDashPattern([], 0);
      txt(
        "Status date",
        Math.min(RIGHT - 15, Math.max(COL.gantt + 2, nowX)),
        53.4,
        6.8,
        RED,
        "bold",
        { align: nowX > RIGHT - 18 ? "right" : "center" },
      );

      // Each active tracked leaf has the same progress position as
      // mkPosToX() in the interactive Marked-up Programme. Draw the
      // red staggered line after the bars, so it stays visible.
      const progressMarkers = [];
      const progressX = (entry) => {
        const progressDays = Math.max(0, entry.p || 0);
        if (progressDays <= 1e-9) return xAt(entry.s.getTime());
        const wholeDays = Math.ceil(progressDays - 1e-9) - 1;
        const fractionalDay = progressDays - wholeDays;
        const progressedDate =
          wholeDays > 0 ? mkAddWorkdays(entry.s, wholeDays) : entry.s;
        return (
          xAt(progressedDate.getTime()) +
          (fractionalDay * ganttW * DAY_MS) / rangeMs
        );
      };

      slice.forEach((row, i) => {
        const y = rowTop + i * rowHeight;
        const group = row.type === "group" || row.type === "summary";
        const shaded = group
          ? [238, 243, 237]
          : i % 2
            ? [250, 251, 250]
            : WHITE;
        fill(shaded);
        pdf.rect(M, y, COL.gantt - M, rowHeight, "F");
        stroke([232, 237, 233], 0.16);
        pdf.line(M, y + rowHeight, RIGHT, y + rowHeight);
        const depth = Math.max(0, Number(row.depth) || 0);
        const name = group ? row.name : row.task?.name || "Activity";
        const indent = Math.min(38, depth * 3.4);
        txt(String(first + i + 1), COL.number + 1, y + 4.4, 7.6, GREY);
        txt(
          clipped(
            name,
            COL.planned - COL.task - indent - 3,
            group ? 8.4 : 8.1,
            group ? "bold" : "normal",
          ),
          COL.task + indent + 1,
          y + 4.4,
          group ? 8.4 : 8.1,
          BLACK,
          group ? "bold" : "normal",
        );
        const task = row.task;
        const entry = task ? info[task.id] : null;
        let start = row.start;
        let finish = row.finish;
        if (group) {
          const underlying = row.printLeaves || [];
          const roll = mkAggregate(underlying, info);
          if (roll) {
            txt(
              roll.planned.toFixed(1) + "%",
              COL.planned + 2,
              y + 4.4,
              8.3,
              GREY,
            );
            txt(
              roll.actual.toFixed(1) + "%",
              COL.actual + 2,
              y + 4.4,
              8.3,
              roll.actual < roll.planned ? RED : GREEN,
              "bold",
            );
            if (roll.worst != null)
              txt(
                roll.worst.toFixed(1),
                COL.delay + 2,
                y + 4.4,
                8.3,
                roll.worst > 0.05 ? RED : GREEN,
              );
          }
          const dates = underlying
            .map((task) =>
              info[task.id]
                ? [info[task.id].s, info[task.id].f]
                : [task.start, task.finish],
            )
            .filter((range) => range[0] && range[1]);
          if (dates.length) {
            start = new Date(
              Math.min(...dates.map((range) => range[0].getTime())),
            );
            finish = new Date(
              Math.max(...dates.map((range) => range[1].getTime())),
            );
          }
        } else if (entry) {
          start = entry.s;
          finish = entry.f;
          txt(
            entry.planned.toFixed(1) + "%",
            COL.planned + 2,
            y + 4.4,
            8.3,
            GREY,
          );
          txt(
            entry.actual.toFixed(1) + "%",
            COL.actual + 2,
            y + 4.4,
            8.3,
            entry.kind === "behind" ? RED : GREEN,
            "bold",
          );
          txt(
            entry.kind === "done"
              ? "Done"
              : entry.kind === "notstarted"
                ? "-"
                : entry.daysLate > 0.05
                  ? entry.daysLate.toFixed(1)
                  : "0",
            COL.delay + 2,
            y + 4.4,
            8.3,
            entry.kind === "behind" ? RED : GREY,
          );
        } else {
          txt("-", COL.planned + 2, y + 4.4, 8.3, GREY);
          txt("-", COL.actual + 2, y + 4.4, 8.3, GREY);
        }
        if (
          entry &&
          entry.kind !== "done" &&
          (entry.actual > 0 || statusDate >= entry.s)
        ) {
          progressMarkers.push({
            x: Math.max(COL.gantt, Math.min(RIGHT, progressX(entry))),
            y,
            middle: y + rowHeight / 2,
          });
        }
        if (
          !start ||
          !finish ||
          !Number.isFinite(start.getTime?.()) ||
          !Number.isFinite(finish.getTime?.())
        )
          return;
        const barLeft = Math.max(COL.gantt, xAt(start.getTime()));
        const barRight = Math.min(RIGHT, xAt(finish.getTime() + DAY_MS));
        const barW = Math.max(0, barRight - barLeft);
        if (!barW) return;
        if (group) {
          fill([65, 79, 72]);
          pdf.rect(barLeft, y + 2.35, barW, 1.9, "F");
        } else {
          const baseline = mkBaselineReferenceDates(task);
          const baseDates = baseline ? [baseline.s, baseline.f] : null;
          if (
            baseDates &&
            baseDates.every(
              (date) =>
                date instanceof Date && Number.isFinite(date.getTime()),
            )
          ) {
            const baseLeft = Math.max(
              COL.gantt,
              xAt(baseDates[0].getTime()),
            );
            const baseRight = Math.min(
              RIGHT,
              xAt(baseDates[1].getTime() + DAY_MS),
            );
            if (baseRight > baseLeft) {
              stroke([145, 145, 145], 0.45);
              pdf.line(baseLeft, y + 5.45, baseRight, y + 5.45);
            }
          }
          fill(entry ? [225, 238, 226] : [229, 231, 229]);
          pdf.rect(barLeft, y + 2.0, barW, 2.6, "F");
          if (entry) {
            fill(entry.kind === "behind" ? RED : GREEN);
            pdf.rect(
              barLeft,
              y + 2.0,
              Math.min(barW, Math.max(0, (barW * entry.actual) / 100)),
              2.6,
              "F",
            );
          }
          stroke(entry?.kind === "behind" ? RED : [145, 158, 146], 0.2);
          pdf.rect(barLeft, y + 2.0, barW, 2.6, "S");
        }
      });
      stroke(LIGHT);
      [COL.task, COL.planned, COL.actual, COL.delay, COL.gantt].forEach(
        (x) => pdf.line(x, 35, x, rowTop + slice.length * rowHeight),
      );
      // Staggered status/progress line, equivalent to the SVG path in
      // renderMarkupGanttBody(). Each page starts at its own first row
      // and continues the status spine through that page's final row.
      stroke(RED, 0.58);
      let previousY = rowTop;
      for (const marker of progressMarkers) {
        pdf.line(nowX, previousY, nowX, marker.y + 0.55);
        pdf.line(nowX, marker.y + 0.55, marker.x, marker.middle);
        pdf.line(
          marker.x,
          marker.middle,
          nowX,
          marker.y + rowHeight - 0.55,
        );
        previousY = marker.y + rowHeight - 0.55;
        fill(RED);
        pdf.setDrawColor(...WHITE);
        pdf.setLineWidth(0.4);
        pdf.circle(marker.x, marker.middle, 0.96, "FD");
        stroke(RED, 0.58);
      }
      pdf.line(nowX, previousY, nowX, rowTop + slice.length * rowHeight);
      txt(
        "Dark = summary | Grey = baseline | Green/red = progress | Red stagger = actual status | Dashed red = status date",
        M,
        282,
        8,
        GREY,
      );
    };

    const rowsPerDelayPage = 29;
    const firstPageRows = 24;
    const pagesOfLate = Math.ceil(
      Math.max(0, late.length - firstPageRows) / rowsPerDelayPage,
    );
    const drawDelayPage = (pageIndex) => {
      const part = late.slice(
        firstPageRows + pageIndex * rowsPerDelayPage,
        firstPageRows + (pageIndex + 1) * rowsPerDelayPage,
      );
      drawHead(
        "Delayed Activities Register",
        `${late.length} behind programme`,
      );
      fill([246, 248, 246]);
      pdf.rect(M, 35, PAGE_W - 2 * M, 13, "F");
      txt("#", M + 2, 44, 9, GREY, "bold");
      txt("Area / activity", M + 17, 44, 9, GREY, "bold");
      txt("Planned", 288, 44, 9, GREY, "bold");
      txt("Actual", 329, 44, 9, GREY, "bold");
      txt("Days behind", 369, 44, 9, GREY, "bold");
      part.forEach((entry, i) => {
        const y = 50 + i * 7.6;
        if (i % 2) {
          fill([250, 251, 250]);
          pdf.rect(M, y - 1.7, PAGE_W - M * 2, 7.6, "F");
        }
        txt(
          String(firstPageRows + pageIndex * rowsPerDelayPage + i + 1),
          M + 2,
          y + 3.4,
          8.7,
          GREY,
        );
        txt(
          clipped(mkPath(entry.t), 245, 8.7),
          M + 17,
          y + 3.4,
          8.7,
          BLACK,
        );
        txt(entry.planned.toFixed(1) + "%", 288, y + 3.4, 9, GREY);
        txt(entry.actual.toFixed(1) + "%", 329, y + 3.4, 9, RED, "bold");
        txt(entry.daysLate.toFixed(1), 369, y + 3.4, 9, RED, "bold");
        stroke(LIGHT, 0.16);
        pdf.line(M, y + 5.9, RIGHT, y + 5.9);
      });
    };

    const total = 1 + pagesOfLate;
    if (total > 220) {
      throw new Error(
        `This view requires ${total} PDF pages. ` +
          "Filter to a specific area or department to reduce PDF pages.",
      );
    }
    drawSummary();

    const regX = M + 198;
    const regW = RIGHT - regX;

    txt("Delayed Activities Register", regX, 88, 12, BLACK, "bold");

    txt("Area / activity", regX + 2, 98, 8, GREY, "bold");
    txt("Plan", RIGHT - 47, 98, 8, GREY, "bold");
    txt("Actual", RIGHT - 30, 98, 8, GREY, "bold");
    txt("Delay", RIGHT - 13, 98, 8, GREY, "bold");

    late.slice(0, firstPageRows).forEach((entry, i) => {
      const y = 105 + i * 7;

      if (i % 2) rect(regX, y - 4, regW, 7, [250, 251, 250]);

      txt(clipped(mkPath(entry.t), regW - 54, 8), regX + 2, y, 8, BLACK);

      txt(entry.planned.toFixed(1) + "%", RIGHT - 47, y, 8, GREY);

      txt(entry.actual.toFixed(1) + "%", RIGHT - 30, y, 8, RED, "bold");

      txt(entry.daysLate.toFixed(1), RIGHT - 13, y, 8, RED, "bold");

      stroke(LIGHT, 0.16);
      pdf.line(regX, y + 3, RIGHT, y + 3);
    });

    if (!late.length) txt("No delayed activities.", regX, 108, 9, GREEN);

    let done = 1;

    for (let i = 0; i < pagesOfLate; i++) {
      progress.update(
        `Drawing delayed activities page ${i + 1} of ${pagesOfLate}...`,
      );
      pdf.addPage("a3", "landscape");
      drawDelayPage(i);
      done++;
    }
    for (let i = 1; i <= done; i++) {
      pdf.setPage(i);
      drawFooter(i, done);
    }
    progress.update("Saving readable PDF...");
    const suffix =
      mkSource() === "snapshot" ? "WEEKLY SNAPSHOT" : "LIVE PREVIEW";
    pdf.save(
      `${safe(projectName).replace(/[^\w\- ]+/g, "")} - Marked-up programme ${suffix}.pdf`,
    );
    toast(`PDF exported (${done} readable A3 landscape pages).`);
  } catch (error) {
    console.error("[Marked-up PDF export]", error);
    toast("Couldn't export the PDF: " + (error.message || error), true);
  } finally {
    progress.close();
  }
}
