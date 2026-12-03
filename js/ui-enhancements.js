/* Programme Planner — ui-enhancements.js
 * Toolbar layout behaviour and monday.com theme following (UI only).
 */
/* UI-only enhancement: existing controls, state and API calls are unchanged. */

// Toolbar behaviour. The toolbar itself is laid out in the HTML above.
(() => {
  const advanced = document.getElementById("uiAdvancedTools");
  const more = document.querySelector("#ribbonTabTask .ui-more");
  const ribbon = document.getElementById("programmeToolbar");
  const sections = document.createDocumentFragment();

  function addMoreSection(title, ids, collapsible = false) {
    const section = document.createElement(collapsible ? "details" : "section");
    section.className = "ux-more-section";
    if (title) {
      const heading = document.createElement(collapsible ? "summary" : "div");
      if (!collapsible) heading.className = "ux-more-heading";
      heading.textContent = title;
      section.appendChild(heading);
    }
    ids.forEach((id) => {
      const control = document.getElementById(id);
      if (!control) return;
      if (id === "revisionSelect") {
        const label = document.createElement("label");
        label.className = "ux-more-select";
        label.htmlFor = id;
        label.append("Revision history");
        label.appendChild(control);
        section.appendChild(label);
      } else section.appendChild(control);
    });
    sections.appendChild(section);
  }
  addMoreSection("View & display", ["columnsBtn", "groupFilterBtn", "uxIds", "uxZoomReset"]);
  addMoreSection("Programme management", ["refreshBtn", "revisionSelect", "takeSnapshotBtn", "syncTimelineBtn"]);
  addMoreSection("Import & export", ["importBtn", "importFile", "exportPdfBtn", "lastImportReportBtn"]);
  addMoreSection("Administration", ["importSettingsBtn", "remapBtn"], true);
  addMoreSection("", ["uiHelp"]);
  advanced.replaceChildren(sections);
  ribbon.insertAdjacentElement("afterend", advanced);
  more.textContent = "More ▾";

  function closeMore(restoreFocus = false) {
    if (!advanced.classList.contains("open")) return;
    advanced.classList.remove("open");
    more.setAttribute("aria-expanded", "false");
    if (restoreFocus && more.getClientRects().length) more.focus({ preventScroll: true });
  }
  function positionMore() {
    if (!advanced.classList.contains("open")) return;
    if (!more.getClientRects().length) return closeMore();
    const rect = more.getBoundingClientRect();
    const top = rect.bottom + 6;
    advanced.style.top = `${top}px`;
    advanced.style.maxHeight = `${Math.max(0, window.innerHeight - top - 8)}px`;
    advanced.style.left = `${Math.max(8, Math.min(rect.right - advanced.offsetWidth, window.innerWidth - advanced.offsetWidth - 8))}px`;
  }
  more.addEventListener("click", () => {
    if (advanced.classList.contains("open")) return closeMore(true);
    if (document.body.classList.contains("planner-loading")) return;
    const isGantt = state.activeView === "gantt";
    document.getElementById("columnsBtn").hidden = !isGantt;
    document.getElementById("uxIds").hidden = !isGantt;
    document.getElementById("syncTimelineBtn").hidden = isReadOnly();
    advanced.querySelector("details")?.removeAttribute("open");
    advanced.classList.add("open");
    more.setAttribute("aria-expanded", "true");
    positionMore();
    const first = [...advanced.querySelectorAll("button:not(:disabled), select:not(:disabled), summary")].find((el) => el.getClientRects().length);
    first?.focus({ preventScroll: true });
  });
  advanced.addEventListener("click", (event) => {
    const action = event.target.closest("button");
    if (action && !action.disabled) closeMore(advanced.contains(document.activeElement));
  });
  advanced.addEventListener("change", (event) => {
    if (event.target.id === "revisionSelect") closeMore(advanced.contains(document.activeElement));
  });
  document.addEventListener("pointerdown", (event) => {
    if (!advanced.contains(event.target) && !more.contains(event.target)) closeMore();
  }, true);
  document.addEventListener("focusin", (event) => {
    if (!advanced.contains(event.target) && !more.contains(event.target)) closeMore();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && advanced.classList.contains("open")) {
      event.preventDefault(); event.stopImmediatePropagation(); closeMore(true);
    }
  }, true);
  document.addEventListener("planner:view-changed", () => closeMore());
  window.addEventListener("resize", positionMore);
  document.getElementById("ribbonTabTask").addEventListener("scroll", () => closeMore());
  new MutationObserver(() => {
    if (document.body.matches(".on-overview, .planner-loading")) closeMore();
  }).observe(document.body, { attributes: true, attributeFilter: ["class"] });        for (const v of document.querySelectorAll(
    ".viewrail .vitem[data-view]",
  )) {
    v.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        v.click();
      }
    });
  }
  document.getElementById("uiHelp").addEventListener("click", () => {
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-label="Programme workspace help"><h3>Using the programme</h3><p><b>1.</b> Choose Gantt Chart to review live dates, or Marked-up to see actual installation progress against the live programme, with the baseline shown as a separate grey reference.</p><p><b>2.</b> Search any area, scope or task at the top. Select a result to expand the hierarchy and open task details.</p><p><b>3.</b> Use Today or Fit to area to navigate the timeline. In Marked-up, Behind plan only isolates delayed activities; selecting an alert opens its task.</p><p><b>4.</b> Edit permitted fields in Gantt, then Save. Refresh retrieves current board data and does not save changes.</p><p><b>5.</b> More tools contains snapshots, package sync, XML import, PDF export and administration.</p><p><b>Shortcuts:</b> Ctrl+K to find a task; Ctrl+S to save staged edits; Escape to close menus; Ctrl+mouse wheel over the programme to zoom the workspace without shrinking the toolbar. Gantt interval is separate.</p><div class="modal-actions"><button class="btn ui-primary" id="uiHelpClose">Close</button></div></div>';
    document.body.appendChild(overlay);
    overlay
      .querySelector("#uiHelpClose")
      .addEventListener("click", () => overlay.remove());
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) overlay.remove();
    });
  });
})();
uxInitNavigation();

/* Expandable toolbar that pushes the workspace down */
(() => {
  const ribbon = document.getElementById("programmeToolbar");
  const button = document.getElementById("toolbarToggle");

  if (!ribbon || !button) return;

  let isOpen = false;

  const mainBar = document.getElementById("ribbonTabTask");
  ribbon
    .querySelector(".toolbar-close")
    .addEventListener("click", () => button.click());

  const updateHeight = () => {
    if (!isOpen) return;

    const mainHeight = mainBar
      ? mainBar.getBoundingClientRect().height
      : 0;

    const borderHeight = 1;

    ribbon.style.height = `${Math.ceil(mainHeight + borderHeight)}px`;
  };

  const syncButtonPosition = () => {
    document.documentElement.style.setProperty(
      "--planner-toolbar-height",
      `${ribbon.getBoundingClientRect().height}px`,
    );
  };

  new ResizeObserver(syncButtonPosition).observe(ribbon);

  const setOpen = (open) => {
    isOpen = open;

    ribbon.classList.toggle("is-open", open);
    button.classList.toggle("is-open", open);

    button.textContent = open ? "Close toolbar ↑" : "Open toolbar ↓";

    button.setAttribute("aria-expanded", String(open));
    button.title = open
      ? "Close programme toolbar"
      : "Open programme toolbar";

    if (open) {
      updateHeight();
    } else {
      ribbon.style.height = "0px";
    }
  };

  button.addEventListener("click", () => {
    setOpen(!isOpen);
  });

  /* Track toolbar content without observing
     the animated ribbon itself */
  const observer = new ResizeObserver(() => {
    requestAnimationFrame(updateHeight);
  });

  Array.from(ribbon.children).forEach((child) => {
    observer.observe(child);
  });

  window.addEventListener("resize", updateHeight);

  // The command bar is always shown; More still expands below it.
  setOpen(true);
})();

/* v125.4 interaction improvements. No API calls or business logic changed. */
(() => {
  const main = document.getElementById("ribbonTabTask");
  const ribbon = document.getElementById("programmeToolbar");
  const toggle = document.getElementById("toolbarToggle");
  if (!main || !ribbon || !toggle) return;

  // First-class Save feedback when the toolbar is closed: use the actual
  // staged change count; do not claim that an operation has succeeded.
  function syncToolbarFeedback() {
    const count =
      typeof pendingChangeCount === "function" ? pendingChangeCount() : 0;
    toggle.dataset.unsaved = count ? String(count) : "";
    const isOpen = toggle.getAttribute("aria-expanded") === "true";
    toggle.textContent = `${isOpen ? "Close toolbar ↑" : "Open toolbar ↓"}${count ? ` · ${count} unsaved` : ""}`;
    toggle.title = `${toggle.getAttribute("aria-expanded") === "true" ? "Close" : "Open"} programme toolbar${count ? ` · ${count} unsaved change(s)` : ""}`;
    // Keep the persistent tab short, even on narrow screens.
    if (count)
      toggle.setAttribute(
        "aria-label",
        `Programme toolbar, ${count} unsaved changes`,
      );
    else toggle.setAttribute("aria-label", "Programme toolbar");
  }
  const saveBtn = document.getElementById("saveBtn");
  if (saveBtn)
    new MutationObserver(syncToolbarFeedback).observe(saveBtn, {
      attributes: true,
      attributeFilter: ["disabled"],
      childList: true,
      subtree: true,
    });
  toggle.addEventListener("click", syncToolbarFeedback);
  toggle.addEventListener("click", () => {
    if (
      toggle.getAttribute("aria-expanded") === "false" &&
      document
        .getElementById("uiAdvancedTools")
        ?.classList.contains("open")
    )
      main.querySelector(".ui-more")?.click();
  });
  syncToolbarFeedback();

  // Distinguish timeline interval from Ctrl+wheel workspace magnification.
  const zoomControl = document.getElementById("uxZoomReset");
  const advanced = document.getElementById("uiAdvancedTools");
  function syncZoom() {
    const z = typeof workspaceZoom !== "undefined" ? workspaceZoom : 1;
    zoomControl.textContent = `Workspace ${Math.round(z * 100)}%`;
    zoomControl.setAttribute(
      "aria-label",
      `Reset workspace zoom from ${Math.round(z * 100)} percent to 100 percent`,
    );
    zoomControl.disabled = Math.abs(z - 1) < 0.001;
  }
  zoomControl.addEventListener("click", () => {
    const anchor = uxCaptureProgrammeViewport();
    const markupRoot = document.getElementById("mkRoot");
    const pageScrollTop = markupRoot ? markupRoot.scrollTop : null;
    workspaceZoom = 1;
    workspaceZoomByView[state.activeView] = 1;

    const workspaceEl = document.getElementById("workspace");
    workspaceEl?.style.setProperty("--workspace-zoom", "1");
    workspaceEl?.style.setProperty("--markup-gantt-zoom", "1");
    if (anchor) uxApplyProgrammeViewport(anchor);
    if (markupRoot && pageScrollTop !== null) {
      markupRoot.scrollTop = pageScrollTop;
    }
    syncZoom();
  });
  document.addEventListener(
    "wheel",
    (ev) => {
      if (
        ev.ctrlKey &&
        document.getElementById("workspace")?.contains(ev.target)
      )
        requestAnimationFrame(syncZoom);
    },
    { passive: true },
  );
  document.addEventListener("planner:view-changed", syncZoom);
  function syncViewAria() {
    main.querySelectorAll(".viewrail .vitem[data-view]").forEach((el) => {
      el.setAttribute(
        "aria-pressed",
        String(el.dataset.view === state.activeView),
      );
    });
  }
  document.addEventListener("planner:view-changed", syncViewAria);
  syncViewAria();
  syncZoom();

  // Keyboard access for the most frequent actions without adding more UI.
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === "k") {
      event.preventDefault();
      if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
      const searchInput = document.getElementById("uxSearch");
      requestAnimationFrame(() => searchInput?.focus());
    } else if ((event.ctrlKey || event.metaKey) && key === "s") {
      event.preventDefault();
      if (document.activeElement?.isContentEditable)
        document.activeElement.blur();
      requestAnimationFrame(() => {
        if (saveBtn && !saveBtn.disabled) saveBtn.click();
      });
    }
  });

  // Make splitters adjustable without precise mouse dragging.
  // Event delegation works after render() replaces the grid/markup DOM.
  document.addEventListener("keydown", (event) => {
    const splitter = event.target.closest?.(
      ".pane-resizer, #mkHeightResizer",
    );
    if (!splitter || event.altKey || event.ctrlKey || event.metaKey)
      return;
    const isHeight = splitter.id === "mkHeightResizer";
    const step = event.shiftKey ? 50 : 20;
    const delta = isHeight
      ? event.key === "ArrowDown"
        ? step
        : event.key === "ArrowUp"
          ? -step
          : 0
      : event.key === "ArrowRight"
        ? step
        : event.key === "ArrowLeft"
          ? -step
          : 0;
    if (!delta) return;
    event.preventDefault();
    if (isHeight) {
      const panel = splitter.previousElementSibling;
      if (!panel?.classList.contains("mk-main")) return;
      const next = Math.max(
        220,
        Math.min(window.innerHeight * 1.5, panel.offsetHeight + delta),
      );
      state.mkMainHeight = next;
      panel.style.height = next + "px";
    } else {
      const grid = splitter.previousElementSibling;
      const wrapper = splitter.parentElement;
      if (!grid || !wrapper) return;
      const zoom =
        typeof getWorkspaceZoom === "function" ? getWorkspaceZoom() : 1;
      const width = parseFloat(grid.style.width) || grid.offsetWidth;
      const maxWidth = Math.max(260, wrapper.clientWidth - 180);
      const next = Math.max(
        240,
        Math.min(maxWidth, width + delta / zoom),
      );
      setPaneWidth(next, true);
    }
  });

  // Consistent placement of all existing fixed popups (including those
  // created after an edit), and improved dialog/popup keyboard behaviour.
  let lastDialogTrigger = null;
  let lastPopupTrigger = null;
  function fitPopup(el) {
    if (!el.isConnected) return;
    const margin = 8;
    const width = Math.min(
      el.getBoundingClientRect().width,
      innerWidth - margin * 2,
    );
    const height = Math.min(
      el.getBoundingClientRect().height,
      innerHeight - margin * 2,
    );
    const originalLeft = parseFloat(el.style.left);
    const originalTop = parseFloat(el.style.top);
    if (Number.isFinite(originalLeft))
      el.style.left =
        Math.max(
          margin,
          Math.min(originalLeft, innerWidth - width - margin),
        ) + "px";
    if (Number.isFinite(originalTop))
      el.style.top =
        Math.max(
          margin,
          Math.min(originalTop, innerHeight - height - margin),
        ) + "px";
  }
  const popups = new Set();
  const additions = new MutationObserver((records) => {
    for (const record of records)
      for (const el of record.addedNodes) {
        if (!(el instanceof HTMLElement)) continue;
        if (el.matches(".datepicker-popup")) {
          lastPopupTrigger = document.activeElement;
          popups.add(el);
          requestAnimationFrame(() => {
            fitPopup(el);
            el.querySelector("#scopeSearch")?.focus({
              preventScroll: true,
            });
          });
        }
        if (el.matches(".toast")) {
          el.setAttribute(
            "role",
            el.classList.contains("error") ? "alert" : "status",
          );
        }
        if (el.matches(".modal-backdrop")) {
          const panel = el.querySelector(".modal");
          if (!panel) continue;
          lastDialogTrigger = document.activeElement;
          panel.setAttribute("role", "dialog");
          panel.setAttribute("aria-modal", "true");
          panel.setAttribute("tabindex", "-1");
          const heading = panel.querySelector("h3");
          if (heading) {
            if (!heading.id)
              heading.id =
                "ux-dialog-heading-" +
                Math.random().toString(36).slice(2, 8);
            panel.setAttribute("aria-labelledby", heading.id);
          }
          requestAnimationFrame(() => {
            const firstControl = panel.querySelector(
              "button, input, select, textarea",
            );
            if (firstControl) firstControl.focus();
            else panel.focus();
          });
        }
      }
  });
  additions.observe(document.body, { childList: true });
  window.addEventListener("resize", () => {
    for (const popup of popups) {
      if (!popup.isConnected) popups.delete(popup);
      else fitPopup(popup);
    }
  });
  document.addEventListener(
    "keydown",
    (event) => {
      const backdrop = [
        ...document.querySelectorAll(".modal-backdrop"),
      ].at(-1);
      if (backdrop && event.key === "Tab") {
        const focusable = [
          ...backdrop.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
          ),
        ].filter((el) => el.getClientRects().length);
        if (focusable.length) {
          const first = focusable[0],
            last = focusable[focusable.length - 1];
          if (
            event.shiftKey &&
            (document.activeElement === first ||
              !backdrop.contains(document.activeElement))
          ) {
            event.preventDefault();
            last.focus();
          } else if (
            !event.shiftKey &&
            (document.activeElement === last ||
              !backdrop.contains(document.activeElement))
          ) {
            event.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (event.key !== "Escape") return;
      if (backdrop) {
        const cancel = backdrop.querySelector(
          "#cmCancel, #pmCancel, #uiHelpClose, [data-modal-cancel]",
        );
        if (cancel) {
          event.preventDefault();
          event.stopImmediatePropagation();
          cancel.click();
          lastDialogTrigger?.focus?.();
        }
        return;
      }
      if (typeof openPicker !== "undefined" && openPicker) {
        event.preventDefault();
        closeDatePicker();
        if (lastPopupTrigger?.isConnected) lastPopupTrigger.focus();
        return;
      }
      if (document.getElementById("uxTaskPanel")) {
        const close = document.getElementById("uxClosePanel");
        if (close) {
          close.click();
          return;
        }
      }
      if (advanced?.classList.contains("open"))
        main.querySelector(".ui-more")?.click();
    },
    true,
  );
})();
/* Marked-up: Overview / Programme tabs. Only the active tab is visible;
   both stay laid out so the Gantt keeps its size and scroll position. */
function mkSetTab(tab, focusTab) {
  tab = tab === "programme" ? "programme" : "overview";
  state.mkTab = tab;
  try {
    localStorage.setItem("planner_mk_tab", tab);
  } catch (_) {}
  const root = document.getElementById("mkRoot");
  if (!root) return;
  root.classList.toggle("mk-tab-overview", tab === "overview");
  root.classList.toggle("mk-tab-programme", tab === "programme");
  root.querySelectorAll(".mk-tabbtn[data-mktab]").forEach((b) => {
    const on = b.dataset.mktab === tab;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    if (on && focusTab) b.focus();
  });
  if (tab === "programme" && typeof uxVirtualRowsUpdate === "function")
    requestAnimationFrame(() => uxVirtualRowsUpdate());
  syncViewTabs();
}
// Command-bar tabs: Overview / Programme (Marked-up) and Gantt.
function syncViewTabs() {
  document
    .querySelectorAll(".viewrail .vitem[data-view]")
    .forEach((el) => {
      const on =
        el.dataset.view === state.activeView &&
        (!el.dataset.mktab || el.dataset.mktab === state.mkTab);
      el.classList.toggle("active", on);
      el.setAttribute("aria-pressed", String(on));
    });
  // The Overview is a read-only report: show only the view tabs there.
  document.body.classList.toggle(
    "on-overview",
    state.activeView === "markup" && state.mkTab === "overview",
  );
}
// Capture phase: pick the Marked-up tab before the view switch renders it.
document.addEventListener(
  "click",
  (ev) => {
    const tab = ev.target.closest?.(".viewrail .vitem[data-mktab]");
    if (tab && !isReadOnly()) mkSetTab(tab.dataset.mktab);
  },
  true,
);
document.addEventListener("planner:view-changed", syncViewTabs);
document.addEventListener("click", (ev) => {
  const b = ev.target.closest?.(".mk-tabbtn[data-mktab]");
  if (b) mkSetTab(b.dataset.mktab);
});
document.addEventListener("keydown", (ev) => {
  const b = ev.target.closest?.(".mk-tabbtn[data-mktab]");
  if (!b || (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight")) return;
  ev.preventDefault();
  mkSetTab(
    b.dataset.mktab === "overview" ? "programme" : "overview",
    true,
  );
});
// Timeline controls act on the Gantt, so bring the Programme tab forward first.
document.addEventListener(
  "click",
  (ev) => {
    if (state.activeView !== "markup" || state.mkTab === "programme")
      return;
    if (
      ev.target.closest?.(
        "#uxToday, #uxFit, #mkOnlyBehindBtn, #intervalSelect",
      )
    )
      mkSetTab("programme");
  },
  true,
);
/* Follow monday.com appearance. No manual theme controls. */
(() => {
  const applyTheme = (result) => {
    const theme = result?.data?.theme ?? result?.theme;
    if (["light", "dark", "black"].includes(theme)) {
      document.documentElement.setAttribute("data-theme", theme);
    }
  };
  if (!monday) return;
  monday
    .get("context")
    .then(applyTheme)
    .catch(() => {});
  monday.listen("context", applyTheme);
})();
