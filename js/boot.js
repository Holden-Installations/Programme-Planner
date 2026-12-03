/* Programme Planner — boot.js
 * PDF library loader, app boot, board initialisation and secondary column loading.
 * boot() itself is called at the end of navigation.js, once every file has loaded.
 */
const PDF_LIBS = [
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js",
];
let pdfLibsPromise = null;
function loadPdfLibraries() {
  if (window.jspdf && window.html2canvas) return Promise.resolve();
  if (!pdfLibsPromise) {
    const e = (e) =>
      new Promise((t, a) => {
        const n = document.createElement("script");
        ((n.src = e),
          (n.onload = t),
          (n.onerror = () => a(new Error("Couldn't load " + e))),
          document.head.appendChild(n));
      });
    pdfLibsPromise = PDF_LIBS.reduce(
      (t, a) => t.then(() => e(a)),
      Promise.resolve(),
    ).catch((e) => {
      throw ((pdfLibsPromise = null), e);
    });
  }
  return pdfLibsPromise;
}
async function boot() {
  ((document.getElementById("appVersionStamp").textContent =
    APP_VERSION.split(" — ")[0]),
    console.info("[Programme Planner] " + APP_VERSION),
    monday
      ? monday.listen("context", async (e) => {
          const t = e.data;
          t.boardId &&
            state.boardId !== String(t.boardId) &&
            ((state.boardId = String(t.boardId)),
            console.info(
              "[Load timing] board context received:",
              Math.round(performance.now()),
              "ms after page start",
            ),
            await initBoard());
        })
      : (AM.report("Load failure", "critical", "monday SDK not available"),
        setStatus("error", "monday SDK not available")));
}
async function initBoard() {
  setStatus("pending", "Loading board…");
  try {
    const e = await fetchBoardMeta(state.boardId);
    (console.info(
      "[Load timing] board columns read:",
      Math.round(performance.now()),
      "ms",
    ),
      (state.boardName = e.name),
      (state.columns = e.columns),
      (state.markupCols = detectMarkupColumns(state.columns)),
      (state.mkCalendar = parseWorkingCalendar(e.description)),
      (document.getElementById("filenameLabel").textContent =
        e.name + " — Programme Planner"));
    const t = performance.now(),
      a = [
        "colmap",
        "colhidden",
        "colmsid",
        "panewidth",
        "mkpanewidth",
        "colwidths",
        "sortmode",
        "groupsel",
        "colorder",
        "depmeta",
        "revisions",
      ],
      n = await Promise.all(
        a.map(async (e) => {
          try {
            const t = await monday.storage.instance.getItem(
              `${e}_${state.boardId}`,
            );
            return [e, t?.data?.value ?? null];
          } catch (t) {
            return (console.warn(`[Board settings] ${e}:`, t), [e, null]);
          }
        }),
      ),
      s = Object.fromEntries(n),
      o = (e, t) => {
        if (!e) return t;
        try {
          return JSON.parse(e);
        } catch (e) {
          return t;
        }
      };
    if (
      (console.info(
        "[Board settings] Loaded in",
        Math.round(performance.now() - t),
        "ms",
      ),
      (state.columnMap =
        o(s.colmap, null) || detectColumns(state.columns)),
      upgradeBaselineMapping(state.columnMap, state.columns),
      applyBaselineColsToMarkup(),
      (document.getElementById("remapBtn").style.display = "inline-flex"),
      !mappingIsUsable(state.columnMap))
    )
      return (
        setStatus("error", "Needs column mapping"),
        void showMappingModal()
      );
    state.statusColumns = detectStatusColumns(
      state.columns,
      state.columnMap,
    );
    const r = o(s.colhidden, null);
    (Array.isArray(r)
      ? (state.hiddenColumns = new Set(r))
      : (state.hiddenColumns = new Set([
          "duration",
          "predecessors",
          "successors",
          "resource",
          "updates",
        ])),
      "1" !== s.colmsid && state.hiddenColumns.add("msid"),
      s.panewidth && (state.gridPaneWidth = Number(s.panewidth)),
      s.mkpanewidth && (state.markupGridWidth = Number(s.mkpanewidth)),
      s.colwidths && (state.columnWidths = o(s.colwidths, {})),
      (state.sortMode = Object.hasOwn(SORT_LABELS, s.sortmode)
        ? s.sortmode
        : "area"),
      updateSortLabel(),
      (state.groupPref = o(s.groupsel, null)),
      (state.columnOrder = o(s.colorder, [])),
      (state.dependencyMeta = o(s.depmeta, {})),
      (state.revisions = o(s.revisions, [])),
      populateRevisionSelect(),
      loadSavedImportReport(),
      fetchUsers(),
      await loadTasks());
  } catch (e) {
    (console.error(e),
      AM.reportLoadFailure(e, "Couldn't load board"),
      setStatus("error", "Couldn't load board"),
      (document.getElementById("workspace").innerHTML =
        `<div class="empty-state"><h2>Couldn't load this board</h2><div>${escapeHtml(e.message)}</div></div>`));
  }
}
document
  .getElementById("exportPdfBtn")
  .addEventListener("click", async () => {
    if (!state.boardId || 0 === Object.keys(state.byId).length)
      return void toast("Nothing to export yet.", !0);
    try {
      await loadPdfLibraries();
    } catch (e) {
      return void toast(
        "PDF library didn't load — check your connection and try again.",
        !0,
      );
    }
    if ("markup" === state.activeView)
      return void (await exportMarkupPdf());
    const e = progressModal("Capturing view");
    let t = null;
    try {
      const a = document.getElementById("gridPaneEl"),
        n = document.getElementById("ganttPane");
      if (!a)
        throw new Error(
          "Switch to the Gantt Chart or Task Sheet view before exporting.",
        );
      const s = a.scrollWidth,
        o = a.scrollHeight,
        r = n ? n.scrollWidth : 0,
        i = n ? n.scrollHeight : 0,
        l = s + r,
        d = Math.max(o, i);
      ((t = document.createElement("div")),
        (t.style.cssText = `position:absolute;top:0;left:0;width:${l}px;height:${d}px;background:#fff;display:flex;align-items:flex-start;z-index:-1;`));
      const c = a.cloneNode(!0);
      if (
        ((c.style.cssText = `width:${s}px;height:${o}px;overflow:visible;`),
        t.appendChild(c),
        n)
      ) {
        const e = n.cloneNode(!0);
        ((e.style.cssText = `width:${r}px;height:${i}px;overflow:visible;`),
          t.appendChild(e));
      }
      (document.body.appendChild(t),
        await new Promise((e) => setTimeout(e, 50)));
      const u = await html2canvas(t, {
        backgroundColor: "#ffffff",
        scale: 2,
        width: l,
        height: d,
        windowWidth: l,
        windowHeight: d,
        x: 0,
        y: 0,
      });
      (document.body.removeChild(t), (t = null));
      const { jsPDF: m } = window.jspdf,
        p = new m({ orientation: "landscape" }),
        h =
          null != state.viewingRevision
            ? state.revisions[state.viewingRevision].label
            : "Live",
        g = p.internal.pageSize.getWidth(),
        f = p.internal.pageSize.getHeight(),
        y = 10,
        k = 20,
        b = 8,
        v = g - 2 * y,
        w = u.width,
        S = u.height,
        $ = v / w,
        I = (f - k - b) / $;
      let C = 0,
        D = 0;
      for (; C < S - 0.5 && D < 40; ) {
        const e = Math.min(I, S - C),
          t = document.createElement("canvas");
        ((t.width = w),
          (t.height = e),
          t.getContext("2d").drawImage(u, 0, C, w, e, 0, 0, w, e));
        const a = t.toDataURL("image/png");
        (D > 0 && p.addPage(),
          p.setFontSize(16),
          p.text(`${state.boardName || "Programme"} — ${h}`, y, 12),
          p.setFontSize(9),
          p.setTextColor(120),
          p.text(`Exported ${new Date().toLocaleString()}`, y, 17),
          p.addImage(a, "PNG", y, k, v, e * $),
          (C += e),
          D++);
      }
      e.update("Reading updates for notes…");
      const x = Object.values(state.byId)
          .filter((e) => e.wbs && !e.children.length)
          .sort((e, t) =>
            e.wbs.localeCompare(t.wbs, void 0, { numeric: !0 }),
          ),
        E = [];
      let M = 0;
      for (const t of x) {
        e.update(`Reading updates… ${++M}/${x.length}`);
        try {
          (await fetchUpdates(t.id)).forEach((e) =>
            E.push({
              rowNum: t.rowNum,
              name: t.name,
              text: e.text_body,
              author: e.creator ? e.creator.name : "",
            }),
          );
        } catch (e) {}
      }
      if (E.length) {
        (p.addPage(), p.setFontSize(14), p.text("Task Updates", y, 16));
        let e = 26;
        (p.setFontSize(9),
          p.setTextColor(0),
          E.forEach((t) => {
            const a = p.splitTextToSize(
              `#${t.rowNum} — ${t.name}${t.author ? " (" + t.author + ")" : ""}: ${t.text}`,
              g - 2 * y,
            );
            (e + 5 * a.length > f - 10 && (p.addPage(), (e = 20)),
              p.text(a, y, e),
              (e += 5 * a.length + 4));
          }));
      }
      const T =
        (state.boardName || "programme")
          .replace(/[^a-z0-9\-_ ]/gi, "_")
          .trim() || "programme";
      (p.save(`${T}_${h}.pdf`), e.close(), toast("PDF exported."));
    } catch (a) {
      (t && t.parentNode && document.body.removeChild(t),
        e.close(),
        console.error(a),
        toast("PDF export failed: " + a.message, !0));
    }
  });
async function hydrateSecondaryColumns(e, t) {
  const a = performance.now(),
    n = [
      ...new Set(
        [
          ...(state.statusColumns || [])
            .filter((e) => isColVisible(e.id))
            .map((e) => e.id),
          state.markupCols?.comments,
        ].filter(Boolean),
      ),
    ];
  if (!n.length) return;
  const s = Object.keys(t),
    o = [];
  for (let e = 0; e < s.length; e += 100) o.push(s.slice(e, e + 100));
  const r = [];
  let i = 0;
  try {
    if (
      (await Promise.all(
        Array.from({ length: 8 }, () =>
          (async function () {
            for (; i < o.length; ) {
              const e = o[i++],
                t = await mAPI(
                  "query ($ids: [ID!], $cols: [String!]) {\n                items(ids: $ids, limit: 100) {\n                  id\n                  column_values(ids: $cols) {\n                    id text value\n                  }\n                }\n              }",
                  { ids: e, cols: n },
                );
              r.push(...(t.items || []));
            }
          })(),
        ),
      ),
      state.boardId !== e || state.byId !== t)
    )
      return;
    if (r.length !== s.length)
      throw new Error(
        `Expected ${s.length} records; received ${r.length}`,
      );
    for (const e of r) {
      const a = t[String(e.id)];
      if (!a) continue;
      const n = e.column_values || [],
        s = state.pendingWrites[String(e.id)] || {};
      for (const e of n) {
        if (Object.prototype.hasOwnProperty.call(s, e.id)) continue;
        const t = a.rawColumnValues.findIndex((t) => t.id === e.id);
        (t >= 0 ? (a.rawColumnValues[t] = e) : a.rawColumnValues.push(e),
          (state.statusColumns || []).some((t) => t.id === e.id) &&
            (a.statusValues[e.id] = e.text || ""),
          e.id === state.markupCols?.comments &&
            (a.mkComments = String(e.text || "").trim()));
      }
    }
    (console.info("[Progressive load] secondary complete", {
      records: r.length,
      columns: n.length,
      seconds: +((performance.now() - a) / 1e3).toFixed(2),
    }),
      // Comments are only displayed in Marked-up. Avoid a full Gantt
      // rebuild when no visible status columns were fetched.
      0 === pendingChangeCount() &&
        (state.activeView === "markup" ||
          (state.statusColumns || []).some((col) =>
            isColVisible(col.id),
          )) &&
        render());
  } catch (e) {
    (console.error("[Progressive load] secondary failed:", e),
      toast(
        "Some secondary columns could not be loaded. Refresh to retry.",
        !0,
      ));
  }
}
