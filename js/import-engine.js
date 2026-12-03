/* Programme Planner — import-engine.js
 * MS Project import: Projects-board stamp, batched writes, verification,
 * reconciliation, import reports and the import buttons.
 */
// ── Projects board "last import" stamp ──────────────────────────────
// After a finished import, writes the current date/time to the trigger
// column on this programme's item on the Projects board. A native
// monday automation ("When column changes, notify…") sends the
// notification. The item is found by matching its name to this plan
// board's name, then remembered per plan board.
const PROJECTS_BOARD_ID = "5100469221",
  PROJECTS_LAST_IMPORT_COL = "date_mm9j4jxn";
async function findProjectsBoardItem(useCache) {
  const key = `projectsItem_${state.boardId}`;
  if (useCache)
    try {
      const c = await monday.storage.instance.getItem(key),
        v = c && c.data && c.data.value;
      if (v) return { id: String(v).replace(/^"|"$/g, "") };
    } catch (e) {}
  const name = String(state.boardName || "").trim();
  if (!name) return { error: "this plan board's name isn't known" };
  const res = await mAPI(
    'query ($b: ID!, $n: [String]!) { items_page_by_column_values(limit: 10, board_id: $b, columns: [{ column_id: "name", column_values: $n }]) { items { id name } } }',
    { b: PROJECTS_BOARD_ID, n: [name] },
  );
  const items = (
    ((res && res.items_page_by_column_values) || {}).items || []
  ).filter(
    (i) => String(i.name).trim().toLowerCase() === name.toLowerCase(),
  );
  if (!items.length)
    return { error: `no item named "${name}" on the Projects board` };
  if (items.length > 1)
    return {
      error: `${items.length} items named "${name}" on the Projects board`,
    };
  try {
    await monday.storage.instance.setItem(key, String(items[0].id));
  } catch (e) {}
  return { id: String(items[0].id) };
}
async function stampProjectsBoardImport() {
  const now = new Date().toISOString(),
    value = JSON.stringify({
      [PROJECTS_LAST_IMPORT_COL]: {
        date: now.slice(0, 10),
        time: now.slice(11, 19),
      },
    }),
    write = (id) =>
      mAPI(
        "mutation ($b: ID!, $i: ID!, $v: JSON!) { change_multiple_column_values(board_id: $b, item_id: $i, column_values: $v) { id } }",
        { b: PROJECTS_BOARD_ID, i: id, v: value },
      );
  try {
    let found = await findProjectsBoardItem(true);
    if (found.error) return { state: "skipped", message: found.error };
    try {
      await write(found.id);
    } catch (e) {
      // The remembered item may have been deleted or moved: look it up again once.
      found = await findProjectsBoardItem(false);
      if (found.error) return { state: "skipped", message: found.error };
      await write(found.id);
    }
    return { state: "set", id: found.id };
  } catch (e) {
    return { state: "failed", message: e.message };
  }
}
async function findExistingByMsId(e) {
  const t = state.columnMap.msProjectId,
    a = {},
    n = new Set(e.map((e) => String(e.columnValues[t]))),
    s = (e) => {
      const a = (e.column_values || []).find((e) => e.id === t);
      return a && a.text ? String(a.text) : null;
    },
    o = [
      ...new Set(
        e
          .filter((e) => "subitem" === e.kind)
          .map((e) => String(e.parentId)),
      ),
    ];
  for (let e = 0; e < o.length; e += 50)
    (
      (
        await mAPI(
          "query ($ids: [ID!], $cols: [String!]) { items(ids: $ids, limit: 50) { id subitems { id column_values(ids: $cols) { id text } } } }",
          { ids: o.slice(e, e + 50), cols: [t] },
        )
      ).items || []
    ).forEach((e) =>
      (e.subitems || []).forEach((e) => {
        const t = s(e);
        t && n.has(t) && (a[t] = String(e.id));
      }),
    );
  const r = e
    .filter((e) => "subitem" !== e.kind)
    .map((e) => String(e.columnValues[t]));
  for (let e = 0; e < r.length; e += 50)
    (
      (
        (
          await mAPI(
            `query ($board: ID!, $cols: [String!], $vals: [String]!) { items_page_by_column_values(limit: 100, board_id: $board, columns: [{ column_id: "${t}", column_values: $vals }]) { items { id column_values(ids: $cols) { id text } } } }`,
            {
              board: String(state.boardId),
              cols: [t],
              vals: r.slice(e, e + 50),
            },
          )
        ).items_page_by_column_values || {}
      ).items || []
    ).forEach((e) => {
      const t = s(e);
      t && n.has(t) && (a[t] = String(e.id));
    });
  return a;
}
async function batchSetColumnValuesOnBoard(e, t, a) {
  const n = [];
  return (
    await runAliasedBatches(
      t,
      (t) =>
        `change_multiple_column_values(board_id: ${e}, item_id: ${t.itemId}, column_values: ${gql(JSON.stringify(t.valuesObj))}, create_labels_if_missing: true) { id }`,
      (e, t, a, s) => {
        (t && t.id) ||
          n.push({
            name: e.name,
            itemId: e.itemId,
            valuesObj: e.valuesObj,
            message: batchErrorMessage(a, s),
          });
      },
      { ...a, safeToRetry: !0 },
    ),
    { errors: n }
  );
}
async function batchSetColumnValues(e, t) {
  return batchSetColumnValuesOnBoard(state.boardId, e, t);
}
async function batchSetNames(e, t) {
  const a = [];
  return (
    await runAliasedBatches(
      e,
      (e) =>
        `change_simple_column_value(board_id: ${state.boardId}, item_id: ${e.itemId}, column_id: "name", value: ${gql(e.name)}) { id }`,
      (e, t, n, s) => {
        (t && t.id) ||
          a.push({ name: e.name, message: batchErrorMessage(n, s) });
      },
      { ...t, safeToRetry: !0 },
    ),
    { errors: a }
  );
}
async function batchDeleteItems(e, t) {
  const a = [];
  return (
    await runAliasedBatches(
      e,
      (e) => `delete_item(item_id: ${e.id}) { id }`,
      (e, t, n, s) => {
        (t && t.id) ||
          a.push({
            name: e.name,
            message:
              "Couldn't delete placeholder: " + batchErrorMessage(n, s),
          });
      },
      { ...t, safeToRetry: !0 },
    ),
    { errors: a }
  );
}
async function batchPostUpdates(e, t) {
  const a = [];
  return (
    await runAliasedBatches(
      e,
      (e) =>
        `create_update(item_id: ${e.itemId}, body: ${gql(e.body)}) { id }`,
      (e, t, n, s) => {
        (t && t.id) ||
          a.push({
            name: e.name,
            message: "Couldn't sync note: " + batchErrorMessage(n, s),
          });
      },
      t,
    ),
    { errors: a }
  );
}
async function findCreatesMissingValues(e) {
  const t = [...new Set(e.flatMap((e) => Object.keys(e.valuesObj)))];
  if (!t.length) return [];
  const a = [];
  for (let n = 0; n < e.length; n += 100) {
    const s = e.slice(n, n + 100);
    let o = {};
    try {
      await paceFor("query", costPerAlias.readback || 3e4);
      const e = await mAPIBatchRaw(
        `query { ${COMPLEXITY_FIELD} items(ids: [${s.map((e) => e.itemId).join(",")}], limit: 100) { id column_values(ids: ${JSON.stringify(t)}, capabilities: [CALCULATED]) { id text value ... on TimelineValue { from to } ... on DependencyValue { linked_item_ids } } } }`,
        { safeToRetry: !0 },
      );
      (e &&
        e.data &&
        noteComplexity("query", e.data.complexity, "readback", 1),
        ((e.data && e.data.items) || []).forEach((e) => {
          o[String(e.id)] = e.column_values || [];
        }));
    } catch (e) {
      o = {};
    }
    s.forEach((e) => {
      const t = o[String(e.itemId)];
      if (!t) return void a.push(e);
      const n = {};
      (Object.keys(e.valuesObj).forEach((a) => {
        const s = t.find((e) => e.id === a),
          o =
            s &&
            ((null != s.text && "" !== s.text) ||
              (null != s.value &&
                "null" !== s.value &&
                "{}" !== s.value) ||
              s.from ||
              s.to ||
              (s.linked_item_ids && s.linked_item_ids.length)),
          r = (apiStats.readback[a] = apiStats.readback[a] || {
            checked: 0,
            missing: 0,
            sent: null,
            got: null,
            leafChecked: 0,
            leafMissing: 0,
          });
        (r.checked++,
          e.isLeaf && r.leafChecked++,
          o ||
            ((n[a] = e.valuesObj[a]),
            r.missing++,
            e.isLeaf && r.leafMissing++,
            null == r.sent &&
              ((r.sent = JSON.stringify(e.valuesObj[a]).slice(0, 80)),
              (r.got = s
                ? `text=${JSON.stringify(s.text)} value=${String(s.value).slice(0, 60)}`
                : "column not returned"))));
      }),
        Object.keys(n).length && a.push({ ...e, valuesObj: n }));
    });
  }
  return a;
}
async function fetchLatestUpdateTexts(e) {
  const t = {};
  for (let a = 0; a < e.length; a += 50) {
    const n = e.slice(a, a + 50);
    (
      (
        await mAPI(
          "query($ids:[ID!]){ items(ids:$ids, limit:50){ id updates(limit:25){ text_body created_at } } }",
          { ids: n },
        )
      ).items || []
    ).forEach((e) => {
      const a = (e.updates || []).reduce(
        (e, t) =>
          !e || new Date(t.created_at) > new Date(e.created_at) ? t : e,
        null,
      );
      t[String(e.id)] = a ? a.text_body : null;
    });
  }
  return t;
}
function packageRole(e) {
  const t = String((e && e.name) || "")
    .trim()
    .toLowerCase();
  if (/^design/.test(t)) return "design";
  if (/^install/.test(t)) return "install";
  if (/^(commercial|procurement)/.test(t)) return "procurement";
  const a = String((e && e.groupDropdownValue) || "");
  return "Plan - Design" === a
    ? "design"
    : "Plan - Install" === a
      ? "install"
      : "Plan - Procurement" === a
        ? "procurement"
        : null;
}
function fieldValuesForNode(e, t) {
  const a = state.columnMap,
    n = {};
  return (
    "timeline" === a.dateMode
      ? (e.start || e.finish) &&
        (n[a.start] = {
          from: e.start ? e.start.slice(0, 10) : null,
          to: e.finish ? e.finish.slice(0, 10) : null,
        })
      : (a.start &&
          e.start &&
          (n[a.start] = { date: e.start.slice(0, 10) }),
        a.finish &&
          e.finish &&
          (n[a.finish] = { date: e.finish.slice(0, 10) })),
    n
  );
}
const importBaselineTally = { orig: 0, latest: 0, latestFromFile: 0 };
function baselineValuesForNode(e, t) {
  const a = state.columnMap,
    n = {};
  if (!a.baselineOrig && !a.baselineLatest) return n;
  const s = (e) => (e ? e.slice(0, 10) : null),
    o =
      e.baseline && (e.baseline.start || e.baseline.finish)
        ? { from: s(e.baseline.start), to: s(e.baseline.finish) }
        : null,
    r =
      e.start || e.finish ? { from: s(e.start), to: s(e.finish) } : null,
    i = (e) => {
      if (!t || !e || !t.rawColumnValues) return null;
      const a = getTimelineDates(t.rawColumnValues, e);
      return a.from || a.to
        ? {
            from: a.from ? localISO(a.from) : null,
            to: a.to ? localISO(a.to) : null,
          }
        : null;
    },
    l = i(a.baselineLatest),
    d = i(a.baselineOrig);
  if (
    (a.baselineLatest &&
      (o
        ? (n[a.baselineLatest] = o)
        : !l && r && (n[a.baselineLatest] = r)),
    a.baselineOrig && a.baselineOrig !== a.baselineLatest && !d)
  ) {
    const e = l || o || r;
    e && (n[a.baselineOrig] = e);
  }
  return n;
}
function tallyBaselineWrites(e, t) {
  const a = state.columnMap;
  (a.baselineOrig && e[a.baselineOrig] && importBaselineTally.orig++,
    a.baselineLatest &&
      e[a.baselineLatest] &&
      (importBaselineTally.latest++,
      t && t.baseline && importBaselineTally.latestFromFile++));
}
function isBaselineCol(e) {
  const t = state.columnMap;
  return !!e && (e === t.baselineOrig || e === t.baselineLatest);
}
const TEMPLATE_PLACEHOLDER_NAME = /^area\s*\d+$/i;
async function findTemplatePlaceholders(e, t) {
  if (!e || "__per_phase__" === e) return [];
  const a = state.columnMap.msProjectId,
    n = [];
  let s = null;
  do {
    const o = ((
      ((
        await mAPI(
          `query ($ids: [ID!], $gid: [String], $cursor: String) {\n        boards(ids: $ids, hierarchy_types: [classic, multi_level]) {\n          groups(ids: $gid) { items_page(limit: 100, cursor: $cursor) { cursor\n            items { id name parent_item { id } ${a ? `column_values(ids: [${JSON.stringify(a)}]) { text }` : ""} } } }\n        }\n      }`,
          { ids: [state.boardId], gid: [e], cursor: s },
        )
      ).boards || [])[0] || {}
    ).groups || [])[0];
    if (!o) break;
    (o.items_page.items.forEach((e) => {
      if (e.parent_item) return;
      if (!TEMPLATE_PLACEHOLDER_NAME.test(String(e.name || "").trim()))
        return;
      const s =
        a && e.column_values && e.column_values[0]
          ? (e.column_values[0].text || "").trim()
          : "";
      (s && t.has(s)) || n.push({ id: String(e.id), name: e.name });
    }),
      (s = o.items_page.cursor));
  } while (s);
  return n;
}
function subtreeIds(e) {
  const t = new Set(e.map(String));
  let a = !0;
  for (; a; )
    ((a = !1),
      Object.values(state.byId).forEach((e) => {
        e.parentId &&
          t.has(String(e.parentId)) &&
          !t.has(String(e.id)) &&
          (t.add(String(e.id)), (a = !0));
      }));
  return t;
}
// Prefer the typed API values: calculated timeline's raw JSON may not
// represent the displayed rollup. A missing value is still an error when
// this column is expected for a calculated parent.
function importTimelineDates(values, columnId) {
  const cell = (values || []).find((v) => v.id === columnId);
  if (!cell) return { from: null, to: null };
  if (
    Object.prototype.hasOwnProperty.call(cell, "from") &&
    Object.prototype.hasOwnProperty.call(cell, "to")
  ) {
    return {
      from: cell.from ? String(cell.from).slice(0, 10) : null,
      to: cell.to ? String(cell.to).slice(0, 10) : null,
    };
  }
  const dates = getTimelineDates(values, columnId);
  return {
    from: dates.from ? localISO(dates.from) : null,
    to: dates.to ? localISO(dates.to) : null,
  };
}
function verifyImportValues(expected, nodeById) {
  const childrenByParent = new Map();
  for (const node of Object.values(nodeById)) {
    if (!node.parentId) continue;
    const siblings = childrenByParent.get(String(node.parentId)) || [];
    siblings.push(node);
    childrenByParent.set(String(node.parentId), siblings);
  }
  for (const [itemId, spec] of expected) {
    const node = nodeById[String(itemId)];
    if (!node)
      throw new Error(`Item ${itemId} not returned for validation`);
    if (spec.name !== node.name)
      throw new Error(`Name mismatch for item ${itemId}`);
    const values = node.rawColumnValues || [];
    for (const [column, target] of Object.entries(spec.values)) {
      const cell = values.find((v) => v.id === column);
      if (!cell)
        throw new Error(`Column ${column} missing on ${spec.name}`);
      // A parent cell calculated by monday (other than a timeline span,
      // checked below against its children) can't equal the value sent.
      if (
        (childrenByParent.get(String(itemId)) || []).length &&
        importIsCalculatedColumn(column) &&
        !importIsTimelineRollup(column)
      )
        continue;
      let equal = false;
      if (target && Array.isArray(target.item_ids)) {
        equal = sameIdSet(
          (getColField(values, column, "linked_item_ids") || []).map(
            String,
          ),
          target.item_ids.map(String),
        );
      } else if (
        target &&
        typeof target === "object" &&
        ("from" in target || "to" in target)
      ) {
        const actual = importTimelineDates(values, column);
        const children = childrenByParent.get(String(itemId)) || [];
        if (children.length && importIsTimelineRollup(column)) {
          // Rollup MIN_MAX is derived from direct child dates, not the
          // XML date written to the parent (monday ignores that write).
          const childDates = children.map((child) =>
            importTimelineDates(child.rawColumnValues || [], column),
          );
          const starts = childDates.map((d) => d.from).filter(Boolean);
          const ends = childDates.map((d) => d.to).filter(Boolean);
          const expectedFrom = starts.length ? starts.sort()[0] : null;
          const expectedTo = ends.length ? ends.sort().at(-1) : null;
          equal =
            actual.from === expectedFrom && actual.to === expectedTo;
        } else {
          equal =
            actual.from === (target.from || null) &&
            actual.to === (target.to || null);
        }
      } else if (
        target &&
        typeof target === "object" &&
        "date" in target
      ) {
        const raw = getColRaw(values, column);
        equal =
          (raw?.date ||
            (getColText(values, column) || "").slice(0, 10)) ===
          target.date;
      } else if (target != null) {
        const displayed = String(getColText(values, column) || "").trim();
        equal =
          column === state.columnMap.indexCol
            ? Number(displayed) === Number(target)
            : displayed === String(target).trim();
      } else {
        equal = true;
      }
      if (!equal)
        throw new Error(
          `Write verification mismatch: ${spec.name} / ${column}`,
        );
    }
  }
}
function verifyImportHierarchy(nodeById, uidMap, fileNodes) {
  const knownMsIds = new Map();
  for (const node of Object.values(nodeById)) {
    if (node.parentId && !nodeById[String(node.parentId)])
      throw new Error(
        `Orphaned task ${node.id}: parent ${node.parentId} unavailable`,
      );
    if (node.msProjectId) {
      const previous = knownMsIds.get(String(node.msProjectId));
      if (previous && previous !== String(node.id))
        throw new Error(`Duplicate MS Project ID ${node.msProjectId}`);
      knownMsIds.set(String(node.msProjectId), String(node.id));
    }
  }
  for (const node of Object.values(fileNodes)) {
    const expectedId = uidMap[node.uid];
    if (!expectedId)
      throw new Error(`No created/matched ID for ${node.name}`);
    const id = knownMsIds.get(String(node.msProjectId || ""));
    if (!id || String(id) !== String(expectedId))
      throw new Error(`MS Project ID mismatch for ${node.name}`);
    const actual = nodeById[String(id)];
    const wantedParent = node.parent
      ? String(uidMap[node.parent.uid])
      : null;
    if (!actual || actual.parentId !== wantedParent)
      throw new Error(`Parent hierarchy mismatch for ${node.name}`);
  }
}
// Post-import reconciliation rereads modified rows and affected parents.
// It accepts the local model only after item IDs, hierarchy, item count,
// and leaf/static values match; computed parent rollups are checked
// against their children's values. Falls back to a full
// read if any condition cannot be proven.
async function reconcileImportView({
  touchedIds,
  createdIds,
  removedIds,
  expected,
  uidMap,
  fileNodes,
}) {
  const ids = [...new Set([...touchedIds].map(String))];
  const removed = new Set([...removedIds].map(String));
  const beforeCount = Object.keys(state.byId).length;
  const columns = boardReadColumnIds().filter(
    (col) =>
      !(state.statusColumns || []).some((s) => s.id === col) &&
      col !== state.markupCols?.comments,
  );
  const fields = ITEM_FIELDS.replace(
    "subitems { id subitems { id } }",
    "",
  ).replace("subitems { id }", "");
  const fetched = new Map();
  const groups = [];
  for (let pos = 0; pos < ids.length; pos += 75)
    groups.push(ids.slice(pos, pos + 75));
  let next = 0;
  const worker = async () => {
    while (next < groups.length) {
      const group = groups[next++];
      const response = await mAPI(
        `query ($ids: [ID!], $cols: [String!]) {
                items(ids: $ids, limit: 100) { ${fields} }
              }`,
        { ids: group, cols: columns },
      );
      for (const item of response.items || [])
        fetched.set(String(item.id), item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(6, groups.length) }, worker),
  );
  for (const id of ids)
    if (!fetched.has(id))
      throw new Error(`Item ${id} missing from changed-item readback`);
  const nextById = { ...state.byId };
  for (const id of removed) delete nextById[id];
  for (const [id, raw] of fetched)
    nextById[id] = normalizeNode(raw, state.columnMap);
  const expectedCount =
    beforeCount -
    [...removed].filter((id) => !!state.byId[id]).length +
    createdIds.size;
  if (Object.keys(nextById).length !== expectedCount)
    throw new Error("Local item count does not match the import delta");
  const liveCount = await getLiveItemCount();
  if (liveCount == null || liveCount !== expectedCount)
    throw new Error(
      `Board count changed: expected ${expectedCount}, got ${liveCount}`,
    );
  verifyImportHierarchy(nextById, uidMap, fileNodes);
  verifyImportValues(expected, nextById);
  // Nothing is committed locally until every check above passes.
  state.byId = nextById;
  for (const node of Object.values(state.byId)) node.children = [];
  for (const node of Object.values(state.byId)) {
    if (node.parentId) state.byId[node.parentId].children.push(node);
  }
  for (const node of Object.values(state.byId)) {
    node.resolvedGroup = resolveGroup(node);
    if (node.children.length) sortByIndex(node.children);
  }
  state.lastFetchedAt = Date.now();
  buildScheduleAndRows();
  render();
  updateGroupFilterLabel();
  uxSyncNavigationLabel();
  updateCacheAgeDisplay();
  hydrateSecondaryColumns(state.boardId, state.byId);
  return { read: fetched.size, count: liveCount };
}
// Reject invalid source data before touching the monday board.
function validateXMLImportTree(parsed) {
  const seen = new Set();
  const nodes = [];
  let bad = null;
  const visit = (rows, parent, depth) => {
    for (const row of rows || []) {
      const uid = String(row.uid || "").trim();
      if (!uid || seen.has(uid)) {
        bad = `Missing or duplicate MS Project UID: ${uid || "(blank)"}`;
        return;
      }
      if (depth > 5) {
        bad = `The XML has hierarchy depth ${depth}; this board supports five total task levels`;
        return;
      }
      if (parent !== (row.parent || null)) {
        bad = `Incorrect parent hierarchy for ${row.name}`;
        return;
      }
      seen.add(uid);
      nodes.push(row);
      visit(row.children, row, depth + 1);
      if (bad) return;
    }
  };
  visit(parsed.roots, null, 1);
  if (bad) return bad;
  if (nodes.length !== parsed.taskCount)
    return `XML hierarchy has ${nodes.length} tasks but expected ${parsed.taskCount}`;
  for (const node of nodes) {
    const missing = (node.predecessorUids || []).filter(
      (uid) => !seen.has(String(uid)),
    );
    if (missing.length)
      return `Task ${node.name} references missing predecessor UID(s): ${missing.join(", ")}`;
  }
  return null;
}
async function runImport(e, t = {}) {
  const a =
      t.targetGroupId && "__per_phase__" !== t.targetGroupId
        ? t.targetGroupId
        : null,
    n = startImportTiming();
  const invalidXML = validateXMLImportTree(e);
  if (invalidXML)
    return void toast("XML import rejected: " + invalidXML, !0);
  if (!state.columnMap.msProjectId)
    return void toast(
      "Import requires a mapped MS Project ID column to prevent duplicates.",
      !0,
    );
  n.phase("Read the board fresh");
  const s = state.lastBoardRead,
    o = progressModal("Importing programme");
  o.update("Checking the board…");
  try {
    await loadTasks(!0, true);
  } catch (e) {}
  if (
    (o.close(),
    state.lastBoardRead === s ||
      !state.lastBoardRead ||
      state.lastBoardRead.stillMissing)
  )
    return void toast(
      "monday.com is busy. Nothing was changed. Try again in a few minutes.",
      !0,
    );
  const uniqueMsIds = new Map();
  for (const node of Object.values(state.byId)) {
    if (!node.msProjectId) continue;
    const other = uniqueMsIds.get(node.msProjectId);
    if (other && other !== node.id)
      return void toast(
        `Import cancelled: duplicate MS Project ID ${node.msProjectId} already on board.`,
        !0,
      );
    uniqueMsIds.set(node.msProjectId, node.id);
  }
  n.phase("Check for placeholder rows");
  const r = new Set();
  !(function e(t) {
    t.forEach((t) => {
      (t.msProjectId && r.add(String(t.msProjectId)),
        null != t.uid && r.add(String(t.uid)),
        e(t.children || []));
    });
  })(e.roots);
  let i = [];
  try {
    i = await findTemplatePlaceholders(a, r);
  } catch (e) {
    (console.error("Placeholder lookup failed:", e),
      toast(
        "Import cancelled before writes: couldn't verify template placeholder rows: " +
          e.message,
        !0,
      ));
    return;
  }
  const l = i.map((e) => e.id),
    d = state.columnMap;
  if (
    ((importBaselineTally.orig = 0),
    (importBaselineTally.latest = 0),
    (importBaselineTally.latestFromFile = 0),
    invalidateTaskCache(),
    invalidateProgrammeIdCache(state.boardId),
    !("timeline" === d.dateMode ? d.start : d.start && d.finish))
  )
    return void toast(
      "This board isn't set up for imports yet. Ask your admin.",
      !0,
    );
  const c = {};
  Object.values(state.byId).forEach((e) => {
    e.msProjectId && (c[e.msProjectId] = e.id);
  });
  const u = `importresume_${state.boardId}`;
  let m = {};
  try {
    const e = await monday.storage.instance.getItem(u);
    e &&
      e.data &&
      e.data.value &&
      (m = (JSON.parse(e.data.value) || {}).map || {});
  } catch (e) {}
  const p = new Set();
  Object.entries(m).forEach(([e, t]) => {
    !c[e] &&
      state.byId[String(t)] &&
      String(state.byId[String(t)].msProjectId || "") === String(e) &&
      ((c[e] = String(t)), p.add(e));
  });
  // Validate every existing item against the XML's actual parent chain
  // BEFORE deleting placeholders, changing values or creating subitems.
  // Matching an MS Project UID does not change a monday item's parent.
  // The currently deployed monday API cannot safely reparent an
  // existing subitem within this board, so never silently flatten it.
  const hierarchyProblems = [];
  const visitExistingHierarchy = (nodes) => {
    for (const node of nodes || []) {
      const itemId = c[String(node.msProjectId || "")];
      if (itemId) {
        const live = state.byId[String(itemId)];
        const desiredParentId = node.parent
          ? c[String(node.parent.msProjectId || "")]
          : null;
        const actualParentId = live?.parentId
          ? String(live.parentId)
          : null;
        // A new intended parent also requires a structural move for
        // any already existing child; it cannot be updated in place.
        if (
          !live ||
          (node.parent && !desiredParentId) ||
          actualParentId !==
            (desiredParentId ? String(desiredParentId) : null)
        ) {
          const actualParentName = actualParentId
            ? state.byId[actualParentId]?.name || `Item ${actualParentId}`
            : "Top level";
          const desiredParentName = node.parent?.name || "Top level";
          hierarchyProblems.push({
            uid: node.uid,
            name: node.name,
            actualParentName,
            desiredParentName,
          });
        }
      }
      visitExistingHierarchy(node.children);
    }
  };
  visitExistingHierarchy(e.roots);
  if (hierarchyProblems.length) {
    const examples = hierarchyProblems
      .slice(0, 8)
      .map(
        (row) =>
          `${row.name} (UID ${row.uid}): ${row.actualParentName} → ${row.desiredParentName}`,
      );
    const message =
      `Import blocked BEFORE any writes: ${hierarchyProblems.length} existing task(s) ` +
      `have a different parent in this XML. The current monday.com API cannot ` +
      `move existing subitems safely. No board records were changed.\n\n` +
      examples.join("\n") +
      (hierarchyProblems.length > examples.length
        ? `\n… and ${hierarchyProblems.length - examples.length} more.`
        : "") +
      `\n\nImport this revised structure into a clean development board, or ` +
      `perform a separately planned migration that preserves assignments, ` +
      `comments, dependencies and item history.`;
    console.warn(
      "[Import] Existing hierarchy mismatches",
      hierarchyProblems,
    );
    await new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.className = "modal-backdrop";
      const modal = document.createElement("div");
      modal.className = "modal";
      modal.style.maxWidth = "680px";
      const title = document.createElement("h3");
      title.textContent = "Hierarchy change requires migration";
      const detail = document.createElement("pre");
      detail.textContent = message;
      detail.style.cssText =
        "max-height:45vh;overflow:auto;white-space:pre-wrap;" +
        "font:12px/1.55 inherit;padding:12px;background:var(--surface,#f6f7f9);" +
        "border:1px solid var(--border,#ddd);border-radius:5px;";
      const actions = document.createElement("div");
      actions.className = "modal-actions";
      const copy = document.createElement("button");
      copy.className = "btn";
      copy.textContent = "Copy details";
      copy.onclick = () => {
        navigator.clipboard
          ?.writeText(message)
          .then(() => {
            copy.textContent = "Copied";
          })
          .catch(() => {});
      };
      const close = document.createElement("button");
      close.className = "btn";
      close.textContent = "Close";
      close.onclick = () => {
        backdrop.remove();
        resolve();
      };
      actions.append(copy, close);
      modal.append(title, detail, actions);
      backdrop.append(modal);
      document.body.append(backdrop);
    });
    return;
  }
  const h = async () => {
    try {
      await monday.storage.instance.setItem(
        u,
        JSON.stringify({ savedAt: Date.now(), map: m }),
      );
    } catch (e) {}
  };
  let g = 0,
    f = 0,
    y = 0,
    k = 0;
  const importCreatedIds = new Set();
  const importTouchedIds = new Set();
  const importExpected = new Map();
  const allNewSpecs = [];
  function rememberImportExpected(itemId, values, name) {
    const key = String(itemId);
    const current = importExpected.get(key) || { name, values: {} };
    current.name = name;
    Object.assign(current.values, values);
    importExpected.set(key, current);
  }
  const v = {};
  !(function e(t) {
    t.forEach((t) => {
      ((v[t.uid] = t), e(t.children || []));
    });
  })(e.roots);
  const w = subtreeIds(l);
  if (a) {
    let t = null;
    try {
      t = ((await fetchGroups()).find((e) => e.id === a) || {}).title;
    } catch (e) {}
    const n = Object.values(state.byId).filter(
        (e) =>
          !e.parentId &&
          t &&
          e.resolvedGroup === t &&
          !w.has(String(e.id)),
      ).length,
      s = [...r].filter((e) => c[e]).length;
    if (
      n > 0 &&
      0 === s &&
      !(await confirmModal(
        "Import anyway?",
        `The ${escapeHtml(t)} group already has a programme that doesn't match this file. Importing will add this programme alongside it.`,
        "Import anyway",
      ))
    )
      return;
  }
  const S = importProgressModal(e.taskCount),
    $ = await setImportSign();
  apiStats.importWrites = 0;
  try {
    const e = document.createElement("div");
    ((e.style.cssText =
      "margin-top:10px;padding:8px 10px;background:#fff4ce;border:1px solid #e0c96b;border-radius:3px;font-size:12px;"),
      (e.textContent = "Keep this tab open until the import finishes."));
    const t = document.querySelector(
      ".modal-backdrop:last-of-type .modal",
    );
    t && t.appendChild(e);
    const a = document.createElement("button");
    ((a.className = "btn"),
      (a.id = "importStopBtn"),
      (a.style.marginTop = "10px"),
      (a.textContent = "Stop"),
      (a.onclick = async () => {
        (await confirmModal(
          "Stop now?",
          "You can continue later by importing the same file.",
          "Stop",
        )) &&
          ((apiHardStop = "Stopped by you"),
          (a.disabled = !0),
          (a.textContent = "Stopping…"));
      }),
      t && t.appendChild(a));
  } catch (e) {}
  ((apiConcurrencyCap = API_CONCURRENCY),
    (lastRefusalAt = 0),
    (reserved.mutation = 0),
    (reserved.query = 0),
    (state.importRunning = !0),
    (apiHardStop = null),
    (apiRejectStreakStart = null),
    (apiHardStopArmed = !0),
    (apiBusyNotice = (e) => S.update(e)),
    n.phase("Remove placeholder rows"));
  const I = [];
  if (l.length) {
    S.update(`Removing ${l.length} placeholder item(s)…`);
    const { errors: e } = await batchDeleteItems(
      i.map((e) => ({ id: e.id, name: e.name })),
    );
    I.push(...e);
  }
  const C = [];
  !(function e(t, a, n) {
    t.length &&
      (t.forEach((e, t) => {
        ((e.groupName = n || e.name), (e.siblingPos = t));
      }),
      (C[a] = (C[a] || []).concat(t)),
      t.forEach((t) => e(t.children, a + 1, t.groupName)));
  })(e.roots, 0, null);
  const D = {},
    x = {},
    E = [...I];
  let M = 0;
  const T = e.taskCount,
    _ = API_CONCURRENCY,
    L = {};
  let P = null;
  async function A(e, t) {
    let n, s;
    if (0 === t) {
      const t = await (async (e) =>
        a
          ? (P ||
              ((P = {}),
              (await fetchGroups()).forEach((e) => {
                P[e.id] = e.title;
              })),
            P[a])
          : e.name)(e);
      ((n = "g:" + t),
        (s = () =>
          Object.values(state.byId).filter(
            (e) =>
              !e.parentId &&
              e.resolvedGroup === t &&
              !w.has(String(e.id)),
          )));
    } else {
      const t = String(D[e.parent.uid]);
      ((n = "p:" + t),
        (s = () => (state.byId[t] ? state.byId[t].children : [])));
    }
    return (
      n in L ||
        (L[n] = s().reduce(
          (e, t) =>
            null != t.orderIndex && t.orderIndex > e ? t.orderIndex : e,
          0,
        )),
      (L[n] += 10),
      String(L[n])
    );
  }
  const O = async (e, t, a, n) => {
    const s = fieldValuesForNode(e, e.groupName);
    return (
      Object.assign(s, baselineValuesForNode(e, a ? null : n)),
      a &&
        (e.msProjectId &&
          d.msProjectId &&
          (s[d.msProjectId] = e.msProjectId),
        d.indexCol && (s[d.indexCol] = await A(e, t))),
      s
    );
  };
  try {
    for (let e = 0; e < C.length && !apiHardStop; e++) {
      const t = C[e],
        s = M,
        o = (t) => (a) =>
          S.update(
            `Level ${e + 1} of ${C.length}: ${t}… ${Math.min(s + a, T)}/${T} tasks`,
          );
      (o("preparing")(0),
        n.phase(`Level ${e + 1}: create (${t.length} tasks)`));
      const r = [],
        i = [];
      for (const e of t) {
        const t = e.msProjectId ? c[e.msProjectId] : null;
        t ? ((D[e.uid] = t), r.push(e)) : i.push(e);
      }
      if (i.length) {
        const t = [];
        for (const a of i)
          e > 0 && !D[a.parent.uid]
            ? E.push({
                name: a.name,
                message:
                  "Parent task wasn't created, so this one was skipped",
              })
            : t.push(a);
        // One creation pass per hierarchy depth. There is no need to
        // serialize tasks by predecessor: links are repaired after ALL
        // newly created IDs exist. Parent IDs still precede children.
        const specs = [];
        for (const node of t) {
          if (apiHardStop) break;
          const values = await O(node, e, !0);
          tallyBaselineWrites(values, node);
          // Dependencies are linked only after all tasks exist.
          // Including dependency IDs in a create may partially succeed
          // then fail validation, causing a duplicate on retry.
          if (e === 0) {
            const groupId =
              a || (await findOrCreateGroupByName(node.name, x));
            specs.push({
              key: node.uid,
              kind: "item",
              groupId,
              name: node.name,
              columnValues: values,
              node,
            });
          } else {
            specs.push({
              key: node.uid,
              kind: "subitem",
              parentId: D[node.parent.uid],
              name: node.name,
              columnValues: values,
              node,
            });
          }
        }
        if (specs.length && !apiHardStop) {
          const { results, errors, warnings } = await batchCreateItems(
            specs,
            {
              concurrency: _,
              onProgress: (done) => o("creating")(done),
            },
          );
          for (const [uid, itemId] of Object.entries(results)) {
            D[uid] = itemId;
            m[uid] = String(itemId);
            g++;
            importCreatedIds.add(String(itemId));
            importTouchedIds.add(String(itemId));
            const spec = specs.find((entry) => entry.key === uid);
            if (spec)
              rememberImportExpected(
                itemId,
                spec.columnValues,
                spec.name,
              );
          }
          E.push(...errors);
          if (warnings?.length)
            console.info(
              "[Import] dependency field deferred to link stage",
              warnings,
            );
          allNewSpecs.push(...specs.filter((spec) => results[spec.key]));
        }
        await h();
      }
      if (r.length) {
        n.phase(`Level ${e + 1}: update existing`);
        const t = [],
          a = [];
        for (const n of r) {
          const s = D[n.uid],
            o = state.byId[String(s)],
            r = p.has(n.msProjectId),
            i = onlyChangedValues(await O(n, e, !1, o), o);
          (tallyBaselineWrites(i, n),
            r && d.msProjectId && (i[d.msProjectId] = n.msProjectId),
            Object.keys(i).length &&
              t.push({ itemId: s, name: n.name, valuesObj: i }));
          const l =
            !o ||
            String(o.name || "").trim() !== String(n.name || "").trim();
          ((r || l) &&
            (a.push({ itemId: s, name: n.name }),
            o &&
              l &&
              noteReimportDiff(
                "name",
                o,
                JSON.stringify(o.name),
                JSON.stringify(n.name),
              )),
            Object.keys(i).length || r || l || y++);
        }
        if (t.length) {
          const { errors: e } = await batchSetColumnValues(t, {
            onProgress: (e) => o("updating")(i.length + e),
          });
          E.push(...e);
          for (const row of t) {
            importTouchedIds.add(String(row.itemId));
            rememberImportExpected(row.itemId, row.valuesObj, row.name);
          }
        }
        if (a.length) {
          const { errors: e } = await batchSetNames(a);
          E.push(...e);
          for (const row of a) {
            importTouchedIds.add(String(row.itemId));
            rememberImportExpected(row.itemId, {}, row.name);
          }
        }
        f += r.length;
      }
      M += t.length;
    }
    for (const spec of allNewSpecs) {
      let ancestor = spec.node.parent;
      while (ancestor) {
        if (D[ancestor.uid])
          importTouchedIds.add(String(D[ancestor.uid]));
        ancestor = ancestor.parent;
      }
    }
    if (allNewSpecs.length && !apiHardStop) {
      n.phase(`Verify ${allNewSpecs.length} created task(s)`);
      const checks = allNewSpecs
        .filter((spec) => Object.keys(spec.columnValues || {}).length)
        .map((spec) => {
          const valuesObj = { ...spec.columnValues };
          // Once descendants exist, calculated parent cells cannot be
          // repaired directly. Verify their computed values at the end.
          if (spec.node?.children?.length)
            for (const col of Object.keys(valuesObj))
              if (importIsCalculatedColumn(col)) delete valuesObj[col];
          return {
            itemId: D[spec.key],
            name: spec.name,
            valuesObj,
            isLeaf: !spec.node?.children?.length,
          };
        })
        .filter((spec) => Object.keys(spec.valuesObj).length);
      if (checks.length) {
        S.update(`Verifying ${checks.length} new task(s)…`);
        const missing = await findCreatesMissingValues(checks);
        if (missing.length) {
          n.phase(`Repair ${missing.length} missing field(s)`);
          const { errors } = await batchSetColumnValues(missing);
          E.push(...errors);
          for (const row of missing) {
            importTouchedIds.add(String(row.itemId));
            rememberImportExpected(row.itemId, row.valuesObj, row.name);
          }
        }
      }
    }
    if ((n.phase("Link dependencies"), d.predecessors && !apiHardStop)) {
      const e = [];
      for (const t of C)
        for (const a of t) {
          const t = D[a.uid];
          if (!t) continue;
          const wantedPredecessors = a.predecessorUids || [];
          const resolved = wantedPredecessors.map((uid) => D[uid]);
          if (resolved.some((id) => !id)) {
            E.push({
              name: a.name,
              message:
                "Missing predecessor task(s); dependency not changed: " +
                wantedPredecessors.filter((uid) => !D[uid]).join(", "),
            });
            continue;
          }
          const n = resolved.map(String);
          if (!n.length) continue;
          const s = state.byId[String(t)];
          s && sameIdSet(s.predecessorIds, n)
            ? k++
            : e.push({
                itemId: t,
                name: a.name,
                valuesObj: { [d.predecessors]: { item_ids: n } },
              });
        }
      if (e.length) {
        const { errors: t } = await batchSetColumnValues(e, {
          onProgress: (e, t) =>
            S.update(`Linking dependencies… ${e}/${t}`),
        });
        E.push(...t);
        for (const row of e) {
          importTouchedIds.add(String(row.itemId));
          rememberImportExpected(row.itemId, row.valuesObj, row.name);
        }
      }
    }
    n.phase("Notes → Updates");
    const s = [],
      o = new Set();
    for (const e of C)
      for (const t of e) c[t.msProjectId] || o.add(t.uid);
    for (const e of C)
      for (const t of e) {
        const e = D[t.uid];
        e &&
          t.notes &&
          s.push({
            itemId: String(e),
            name: t.name,
            body: t.notes,
            isNew: o.has(t.uid),
          });
      }
    if (s.length && !apiHardStop) {
      S.update(`Checking ${s.length} note(s)…`);
      let t = s.filter((e) => e.isNew);
      const a = s.filter((e) => !e.isNew);
      if (a.length)
        try {
          const e = await fetchLatestUpdateTexts(a.map((e) => e.itemId));
          t = t.concat(a.filter((t) => e[t.itemId] !== t.body));
        } catch (e) {
          E.push({
            name: "(notes)",
            message:
              "Couldn't read existing updates, so notes on existing tasks were skipped: " +
              e.message,
          });
        }
      if (t.length) {
        const { errors: e } = await batchPostUpdates(t, {
          onProgress: (e, t) => S.update(`Posting notes… ${e}/${t}`),
        });
        E.push(...e);
        for (const row of t) importTouchedIds.add(String(row.itemId));
      }
    }
    // A changed leaf can alter calculated dates on every ancestor.
    // Refresh those parents too, including changes to existing tasks.
    for (const node of Object.values(v)) {
      const id = D[node.uid];
      if (!id || !importTouchedIds.has(String(id))) continue;
      let parent = node.parent;
      while (parent) {
        if (D[parent.uid]) importTouchedIds.add(String(D[parent.uid]));
        parent = parent.parent;
      }
    }
    S.close();
    const r = !!apiHardStop;
    if (r) await h();
    else if (E.length)
      (await h(), console.error("Batched import errors:", E));
    else
      try {
        await monday.storage.instance.setItem(
          u,
          JSON.stringify({ savedAt: Date.now(), map: {} }),
        );
      } catch (e) {}
    if (
      (showImportReport({
        stopped: r,
        total: T,
        createdCount: g,
        updatedCount: f,
        unchangedCount: y,
        depsUnchanged: k,
        allErrors: E,
        timing: n,
      }),
      r || (await saveProgrammeCalendar(e.calendar)),
      r || appendImportReport(baselineImportNote(e)),
      !r)
    ) {
      appendImportReport(
        "\nAFTER IMPORT (verified refresh and snapshot status):",
      );
      const importMadeChanges = !!apiStats.importWrites;
      let e = performance.now();
      let verifiedForSnapshot = false;
      if (apiStats.importWrites) {
        try {
          if (E.length)
            throw new Error("Import had unresolved write errors");
          const result = await reconcileImportView({
            touchedIds: importTouchedIds,
            createdIds: importCreatedIds,
            removedIds: w,
            expected: importExpected,
            uidMap: D,
            fileNodes: v,
          });
          verifiedForSnapshot = true;
          appendImportReport(
            `- Verified targeted refresh: ${result.read} changed/new item(s), ` +
              `${result.count} total board items checked, ` +
              `${((performance.now() - e) / 1e3).toFixed(1)}s — ` +
              `${(state.tasks || []).length} lowest-level tasks on screen`,
          );
        } catch (err) {
          appendImportReport(
            `- Targeted refresh not trusted (${err.message}); falling back to full-board verification.`,
          );
          e = performance.now();
          try {
            const lastRead = state.lastBoardRead;
            await loadTasks(!0, true);
            if (
              state.lastBoardRead === lastRead ||
              !state.lastBoardRead ||
              state.lastBoardRead.stillMissing
            )
              throw new Error("Full-board refresh incomplete");
            const liveCount = await getLiveItemCount();
            if (
              liveCount == null ||
              liveCount !== Object.keys(state.byId).length
            )
              throw new Error("Full-board item count mismatch");
            verifyImportHierarchy(state.byId, D, v);
            verifyImportValues(importExpected, state.byId);
            verifiedForSnapshot = E.length === 0;
            appendImportReport(
              `- Full-board reload ${verifiedForSnapshot ? "VERIFIED" : "unresolved write errors"}: ` +
                `${((performance.now() - e) / 1e3).toFixed(1)}s — ` +
                `${boardReadSummary()} (${(state.tasks || []).length} lowest-level tasks on screen)`,
            );
          } catch (verificationError) {
            appendImportReport(
              `- Full-board verification FAILED (${verificationError.message}); no automatic snapshot.`,
            );
          }
        }
      } else {
        verifiedForSnapshot = E.length === 0;
        appendImportReport("- Board reload: skipped — no changes made.");
      }
      e = performance.now();
      if (verifiedForSnapshot) {
        try {
          (await takeSnapshot(),
            appendImportReport(
              `- Snapshot: done in ${((performance.now() - e) / 1e3).toFixed(1)}s`,
            ));
        } catch (t) {
          appendImportReport(
            `- Snapshot: FAILED after ${((performance.now() - e) / 1e3).toFixed(1)}s — ${t.message}`,
          );
        }
      } else {
        if (state.lastImportReport) {
          state.lastImportReport.title = "Import needs integrity review";
          state.lastImportReport.text =
            state.lastImportReport.text.replace(
              /^IMPORT .*$/m,
              "IMPORT — INTEGRITY REVIEW REQUIRED",
            );
          saveImportReport();
        }
        appendImportReport(
          "- INTEGRITY REVIEW REQUIRED: not all imported values were verified. " +
            "No automatic snapshot was taken; inspect the board and rerun the same XML.",
        );
        toast(
          "Import needs integrity review. Open Last import report before relying on the programme.",
          !0,
        );
      }
      appendImportReport(
        verifiedForSnapshot
          ? "- Finished and verified."
          : "- Finished with integrity review required.",
      );
      if (importMadeChanges) {
        const stamp = await stampProjectsBoardImport();
        appendImportReport(
          "set" === stamp.state
            ? `- Projects board: Last Import updated on item ${stamp.id} (notification automation triggered).`
            : `- Projects board: Last Import NOT updated — ${stamp.message}. No notification was sent.`,
        );
      } else
        appendImportReport(
          "- Projects board: Last Import not updated — the import made no changes.",
        );
    }
  } catch (e) {
    (S.close(),
      await h(),
      E.push({
        name: "(import)",
        message: "Import failed partway through: " + e.message,
      }),
      console.error("Import failed partway through:", e),
      apiHardStop !== "Stopped by you" &&
        AM.reportLoadFailure(e, "Import failed partway through"),
      showImportReport({
        stopped: !!apiHardStop,
        failed: e.message,
        total: T,
        createdCount: g,
        updatedCount: f,
        unchangedCount: y,
        depsUnchanged: k,
        allErrors: E,
        timing: n,
      }),
      apiHardStop || loadTasks(!0));
  } finally {
    state.importRunning = !1;
    try {
      if ("off" !== $.state) {
        ((apiHardStop = null),
          (apiRejectStreakStart = null),
          (apiHardStopArmed = !1));
        const e = await clearImportSigns();
        appendImportReport(
          "set" === $.state
            ? "cleared" === e.state
              ? "- Import status sign: put up at the start, taken down at the end."
              : `- Import status sign: put up, but COULDN'T be taken down (${e.message}). n8n will treat it as stale after 2 hours, or delete the item named ${state.boardId} on the Import status board.`
            : `- Import status sign: couldn't be put up (${$.message}) — the import ran without it.`,
        );
      }
    } catch (e) {}
    ((apiBusyNotice = null),
      (apiHardStopArmed = !1),
      (apiHardStop = null),
      (apiRejectStreakStart = null));
  }
}
function baselineImportNote(e) {
  const t = state.columnMap,
    a = importBaselineTally,
    n = e.baselineCount || 0;
  return t.baselineOrig || t.baselineLatest
    ? `\nBASELINE: the file has a Baseline on ${n.toLocaleString()} of ${(e.taskCount || 0).toLocaleString()} tasks. Original baseline set for ${a.orig.toLocaleString()} task(s); latest baseline set or updated for ${a.latest.toLocaleString()} task(s)` +
        (a.latest
          ? ` (${a.latestFromFile.toLocaleString()} from the file's baseline, ${(a.latest - a.latestFromFile).toLocaleString()} from the task dates)`
          : "") +
        ". Tasks that already had a baseline and none in the file were left as they were."
    : `\nBASELINE: not saved — this board has no "Original Baseline" / "Latest Baseline" timeline columns${n ? ` (the file has a baseline on ${n.toLocaleString()} tasks)` : ""}. Add them, or pick them in "Fix column mapping", and import again.`;
}
function appendImportReport(e) {
  if (!state.lastImportReport) return;
  state.lastImportReport.text += "\n" + e;
  const t = document.getElementById("syncReportText");
  (t && (t.value = state.lastImportReport.text),
    console.log("[Import report] " + e),
    saveImportReport());
}
let importReportSaveTimer = null;
function saveImportReport() {
  (clearTimeout(importReportSaveTimer),
    (importReportSaveTimer = setTimeout(async () => {
      if (state.lastImportReport && state.boardId)
        try {
          await monday.storage.instance.setItem(
            `lastimportreport_${state.boardId}`,
            JSON.stringify(state.lastImportReport),
          );
        } catch (e) {
          console.warn(
            "Couldn't save the import report to app storage:",
            e,
          );
        }
    }, 300)));
}
function showLastImportReportButton() {
  const e = document.getElementById("lastImportReportBtn");
  if (!e || !state.lastImportReport) return;
  const t = state.lastImportReport.savedAt
    ? new Date(state.lastImportReport.savedAt)
    : null;
  ((e.textContent =
    "📋 Last import report" +
    (t
      ? ` (${t.toLocaleDateString(void 0, { day: "2-digit", month: "short" })} ${t.toLocaleTimeString(void 0, { hour: "2-digit", minute: "2-digit" })})`
      : "")),
    (e.style.display = ""));
}
async function loadSavedImportReport() {
  try {
    const e = await monday.storage.instance.getItem(
      `lastimportreport_${state.boardId}`,
    );
    if (e && e.data && e.data.value) {
      const t = JSON.parse(e.data.value);
      t &&
        t.text &&
        !state.lastImportReport &&
        ((state.lastImportReport = t), showLastImportReportButton());
    }
  } catch (e) {
    console.warn("Couldn't load the saved import report:", e);
  }
}
function friendlyIssue(e) {
  const t = String(e.message || "");
  if (/^Created without its dependency link/i.test(t))
    return `"${e.name}" — imported, but monday refused its dependency link`;
  if (/Parent task wasn't created/i.test(t))
    return `"${e.name}" — not imported because the task above it couldn't be imported`;
  if (/placeholder/i.test(t)) return null;
  const a = t
    .replace(/ — code .*/, "")
    .replace(/^Not sent — .*/, "")
    .slice(0, 90);
  return a
    ? `"${e.name}" — couldn't be imported (monday said: ${a})`
    : null;
}
function showImportSummary({
  stopped: e,
  byUser: t,
  failed: a,
  total: n,
  createdCount: s,
  updatedCount: o,
  unchangedCount: r,
  allErrors: i,
  seconds: l,
}) {
  const d = s + o,
    c = Math.max(1, Math.round(l)),
    u =
      l >= 90
        ? `${Math.round(l / 60)} minutes`
        : `${c} second${1 === c ? "" : "s"}`,
    m = Math.max(0, o - (r || 0)),
    p = (i || [])
      .filter((e) => !/^Not sent — /.test(String(e.message || "")))
      .map(friendlyIssue)
      .filter(Boolean);
  let h, g, f;
  if (e)
    ((h = "⏸️"),
      (g = t ? "Import stopped" : "Import paused"),
      (f = `<p>${d.toLocaleString()} of ${n.toLocaleString()} tasks are in. Import the same file again to ${t ? "continue" : "finish"}.</p>`));
  else if (a)
    ((h = "⚠️"),
      (g = "Import didn't finish"),
      (f =
        "<p>Import the same file again to continue. If it keeps failing, send the import report to your admin.</p>"));
  else {
    ((h = p.length ? "⚠️" : "✅"),
      (g = p.length
        ? `Import finished with ${p.length} issue${1 === p.length ? "" : "s"}`
        : "Import complete"));
    const e = [`${s.toLocaleString()} created`];
    (o &&
      e.push(
        `${m.toLocaleString()} updated`,
        `${(r || 0).toLocaleString()} unchanged`,
      ),
      (f =
        `<p>${n.toLocaleString()} tasks — ${e.join(", ")}<br>Took ${u}</p>` +
        (p.length
          ? `<ul style="margin:6px 0 0 18px;padding:0;">${p
                    .slice(0, 5)
                    .map((e) => `<li>${escapeHtml(e)}</li>`)
                    .join("")}</ul>` +
            (p.length > 5
              ? `<p style="margin-top:4px;">…and ${p.length - 5} more — see details.</p>`
              : "")
          : "")));
  }
  const y = document.createElement("div");
  ((y.className = "modal-backdrop"),
    (y.innerHTML = `<div class="modal" id="importSummary"><h3>${h} ${escapeHtml(g)}</h3>${f}\n    <div class="modal-actions"><button class="btn" id="isDetails">View details</button>\n      <button class="btn" id="isOk" style="background:var(--office-blue);color:#fff;border-color:var(--office-blue)">OK</button></div></div>`),
    document.body.appendChild(y),
    (y.querySelector("#isOk").onclick = () => y.remove()),
    (y.querySelector("#isDetails").onclick = () => {
      (y.remove(),
        state.lastImportReport &&
          showSyncReportModal(
            state.lastImportReport.title,
            state.lastImportReport.text,
          ));
    }));
}
function showImportReport({
  stopped: e,
  failed: t,
  total: a,
  createdCount: n,
  updatedCount: s,
  unchangedCount: o = 0,
  depsUnchanged: r = 0,
  depsSentOnCreate: i = new Set(),
  allErrors: l,
  timing: d,
}) {
  const c = apiHardStop || t,
    u = Math.max(0, a - n - s);
  let m, p;
  e
    ? ((m = /^Stopped by/.test(apiHardStop || "")
        ? "STOPPED — you stopped it"
        : "PAUSED — monday.com kept refusing requests"),
      (p =
        "Some requests may have completed before the import stopped. Review the report and refresh the board before re-importing; existing tasks should be reconciled by MS Project ID."))
    : t
      ? ((m = "FAILED partway through"),
        (p =
          "Review and refresh the board first. Re-importing the same XML should match existing tasks by MS Project ID, but ambiguous writes require integrity review."))
      : l.length
        ? ((m = `COMPLETE WITH ${l.length} ERROR(S)`),
          (p =
            "Review failed tasks before re-importing the same XML; existing UIDs must be checked for duplicates."))
        : ((m = "COMPLETE"), (p = ""));
  const h = {};
  l.forEach((e) => {
    const t = String(e.message || "unknown").slice(0, 200);
    (h[t] = h[t] || []).push(e.name);
  });
  const g = [
    `IMPORT ${m}`,
    c && e ? c : "",
    `Tasks in file: ${a} | created: ${n} | matched existing: ${s}${s ? ` (already up to date: ${o}, changed: ${s - o})` : ""}${u ? ` | not imported: ${u}` : ""}`,
    `Dependencies: ${i.size} linked with the create${r ? `, ${r} already up to date` : ""}`,
    p ? "\nNEXT STEP: " + p : "",
    "",
  ].filter((e, t) => "" !== e || 4 === t);
  (Object.keys(h).length &&
    (g.push("ERRORS (grouped by cause):"),
    Object.entries(h).forEach(([e, t]) =>
      g.push(
        `- ${t.length} × ${e}\n    e.g. ${t.slice(0, 3).join(", ")}${t.length > 3 ? ", …" : ""}`,
      ),
    ),
    g.push("")),
    g.push("─".repeat(60), d.report(a, l.length)));
  const f = e
    ? "Import stopped — monday.com refusing requests"
    : t
      ? "Import failed"
      : l.length
        ? "Import finished with errors"
        : "Import complete";
  ((state.lastImportReport = {
    title: f,
    text: g.join("\n"),
    savedAt: Date.now(),
  }),
    console.log("[Import report]\n" + state.lastImportReport.text),
    showLastImportReportButton(),
    saveImportReport(),
    showImportSummary({
      stopped: e,
      byUser: /^Stopped by/.test(apiHardStop || ""),
      failed: t,
      total: a,
      createdCount: n,
      updatedCount: s,
      unchangedCount: o,
      allErrors: l,
      seconds: (performance.now() - d.started) / 1e3,
    }));
}
function showImportPreview(e, t, a) {
  const n = state.columnMap,
    s = "timeline" === n.dateMode ? !!n.start : !!n.start && !!n.finish,
    o = (a || []).some((e) => "error" === e.severity),
    r = document.createElement("div");
  r.className = "modal-backdrop";
  ((r.innerHTML = `<div class="modal">\n    <h3>Import "${escapeHtml(t)}"</h3>\n    ${s ? "" : '<p style="color:#c0392b;font-weight:600;">This board isn\'t set up for imports yet. Ask your admin.</p>'}\n    ${(a || []).map((e) => `<p style="color:${"error" === e.severity ? "#c0392b" : "#9a7d0a"};font-weight:${"error" === e.severity ? "600" : "500"};">${"error" === e.severity ? "⛔" : "⚠️"} ${escapeHtml(e.message)}</p>`).join("")}\n    <p>${e.taskCount.toLocaleString()} tasks will be imported into the <b id="ipGroupName">Plan</b> group.\n    Existing tasks are matched by MS Project ID; new tasks are created and linked by hierarchy. Keep this tab open until verification completes.</p>\n    <div id="ipGroupRow" style="display:none;">\n      <label style="display:block;margin:10px 0 4px;font-weight:600;">Import into group</label>\n      <select id="ipGroup" style="width:100%;padding:6px;"></select>\n    </div>\n    <p style="font-size:12px;color:var(--text-dim);margin-top:8px;">Do not start a second import while another import is running. Existing board data outside the programme group is retained.</p>\n    <div class="modal-actions"><button class="btn" id="ipCancel">Cancel</button>\n      <button class="btn" id="ipOk" ${o || !s ? "disabled" : ""} style="background:var(--office-blue);color:#fff;border-color:var(--office-blue)">Import / update</button></div></div>`),
    document.body.appendChild(r),
    (r.querySelector("#ipCancel").onclick = () => r.remove()));
  const l = r.querySelector("#ipGroup"),
    d = r.querySelector("#ipOk");
  ((d.disabled = !0),
    fetchGroups()
      .then((e) => {
        const t = e.find((e) => "plan" === e.title.trim().toLowerCase());
        ((l.innerHTML = e
          .map(
            (e) =>
              `<option value="${escapeHtml(e.id)}"${t && e.id === t.id ? " selected" : ""}>${escapeHtml(e.title)}</option>`,
          )
          .join("")),
          t
            ? (r.querySelector("#ipGroupName").textContent = t.title)
            : ((r.querySelector("#ipGroupRow").style.display = ""),
              (r.querySelector("#ipGroupName").textContent = "chosen")),
          !o && s && (d.disabled = !1));
      })
      .catch((e) => {
        (console.error("fetchGroups failed:", e),
          (r.querySelector("#ipGroupName").textContent = "Plan"),
          toast(
            "monday.com is busy. Nothing was changed. Try again in a few minutes.",
            !0,
          ));
      }),
    (d.onclick = () => {
      if (o || d.disabled) return;
      const t = l.value;
      (r.remove(), runImport(e, { targetGroupId: t }));
    }));
}
function validateParsedProject(e) {
  const t = [];
  let a = 0;
  const n = [];
  (!(function e(t, s) {
    t.forEach((t) => {
      (s > a && (a = s),
        s > 5 && n.length < 5 && n.push(`"${t.name}" (level ${s})`),
        e(t.children, s + 1));
    });
  })(e.roots, 1),
    a > 5 &&
      t.push({
        severity: "error",
        message: `This programme has ${a} levels; monday allows 5. Please flatten it in MS Project (e.g. ${n.slice(0, 2).join(", ")}).`,
      }));
  let s = 0,
    o = 0;
  (!(function e(t) {
    t.forEach((t) => {
      (t.start || t.finish || s++,
        (t.name && t.name.trim() && "(untitled)" !== t.name) || o++,
        e(t.children));
    });
  })(e.roots),
    s > 0 &&
      t.push({
        severity: "warning",
        message: `${s} task${1 === s ? " has" : "s have"} no dates and will import without a timeline.`,
      }),
    o > 0 &&
      t.push({
        severity: "warning",
        message: `${o} task${1 === o ? " has" : "s have"} no name.`,
      }));
  const r = e.roots.map((e) => e.name),
    i = [...new Set(r.filter((e, t) => r.indexOf(e) !== t))];
  return (
    i.length &&
      console.info(
        "[Import] top-level phases sharing a name (they share one Group dropdown value):",
        i,
      ),
    t
  );
}
document
  .getElementById("importBtn")
  .addEventListener("click", () =>
    document.getElementById("importFile").click(),
  );
document
  .getElementById("importFile")
  .addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const parsed = parseProjectXML(await file.text());
      const validation = validateParsedProject(parsed);
      showImportPreview(parsed, file.name, validation);
    } catch (error) {
      console.error("Couldn't read file:", error);
      toast(
        "This file couldn't be read. Export it again from MS Project as XML.",
        true,
      );
    } finally {
      event.target.value = "";
    }
  });
