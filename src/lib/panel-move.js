// Leket panel mover: lets an in-page control panel (Discord, Messenger, YouTube) be moved
// out of the way to one of the viewport's corners, and remembers the corner per panel —
// so per site — in chrome.storage.local.
//
// It runs in the extension's isolated world (a content script's), which shares the page's
// DOM but not its globals: the Discord and Messenger collectors build their panels in the
// page's own world, and this file is injected after them (background.js LAUNCH) and finds
// the panel by its id. The YouTube driver runs in this same isolated world and calls
// globalThis.LeketPanelMove.attach(panel) itself once its panel exists. A collector never
// calls this file, so a console copy of a collector runs without it.
//
// Three ways to move a panel: drag it by its header (its "Leket: …" line, where it has
// one) or by the Move button, and it settles on the nearest corner; click
// Move (or press Enter/Space on it) for the next corner clockwise; or, with Move focused,
// press an arrow key for the corner that way.
(() => {
  // clockwise from the default; the order is what a click on Move walks through
  const CORNERS = ["top-right", "bottom-right", "bottom-left", "top-left"];
  // the top corners sit below a site's own header bar, as the panels always have
  const TOP_PX = 64;
  const EDGE_PX = 12;
  // a press that moves less than this is a click, not a drag
  const DRAG_PX = 4;
  const PANEL_IDS = ["leket-panel", "leket-messenger-panel", "leket-youtube-panel"];

  const words = (corner) => corner.replace("-", " ");
  const storageKey = (panel) => `panelCorner:${panel.id}`;
  const valid = (corner) => CORNERS.includes(corner);

  // the corner whose quarter of the viewport holds the panel's centre
  const nearest = (rect, width, height) =>
    `${rect.top + rect.height / 2 < height / 2 ? "top" : "bottom"}-${rect.left + rect.width / 2 < width / 2 ? "left" : "right"}`;

  const next = (corner) => CORNERS[(CORNERS.indexOf(corner) + 1) % CORNERS.length];

  // an arrow key keeps the other axis: ArrowLeft from bottom-right is bottom-left
  const toward = (corner, key) => {
    const [v, h] = corner.split("-");
    return { ArrowUp: `top-${h}`, ArrowDown: `bottom-${h}`, ArrowLeft: `${v}-left`, ArrowRight: `${v}-right` }[key] || null;
  };

  // anchored by its edges (not a transform), so a panel whose status line grows stays on screen
  const place = (panel, corner) => {
    const [v, h] = corner.split("-");
    panel.style.top = v === "top" ? `${TOP_PX}px` : "auto";
    panel.style.bottom = v === "bottom" ? `${EDGE_PX}px` : "auto";
    panel.style.left = h === "left" ? `${EDGE_PX}px` : "auto";
    panel.style.right = h === "right" ? `${EDGE_PX}px` : "auto";
    panel.dataset.leketCorner = corner;
  };

  const storage = () => (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) || null;

  function attach(panel) {
    if (!panel || panel.querySelector("[data-leket-move]")) return;
    let corner = valid(panel.dataset.leketCorner) ? panel.dataset.leketCorner : "top-right";
    // a move made before the stored corner arrives wins over it
    let moved = false;

    const grip = document.createElement("button");
    grip.type = "button";
    grip.dataset.leketMove = "";
    grip.textContent = "Move";
    grip.title = "Drag to a corner, click for the next corner, or use the arrow keys";
    // YouTube's panel lets clicks through to the page; its Move button takes them. Sticky
    // keeps it in view while a long panel (Discord's, Messenger's) is scrolled
    grip.style.cssText = "float:right;position:sticky;top:0;z-index:1;margin:0 0 4px 8px;cursor:grab;touch-action:none;pointer-events:auto;"
      + "box-sizing:border-box;min-width:24px;min-height:24px;padding:2px 8px;font:inherit;font-size:12px;"
      + "border-radius:6px;background:#3f4147;color:#dbdee1;border:1px solid #9499a3";
    // inline styles can't express :focus-visible, so the focus ring is set by hand
    grip.addEventListener("focus", () => {
      if (typeof grip.matches === "function" && grip.matches(":focus-visible")) {
        grip.style.outline = "2px solid #b6beff";
        grip.style.outlineOffset = "2px";
      }
    });
    grip.addEventListener("blur", () => { grip.style.outline = ""; grip.style.outlineOffset = ""; });

    const settle = (to, save = true) => {
      corner = to;
      place(panel, corner);
      // the name starts with the visible word, so a voice command "click Move" finds it
      grip.setAttribute("aria-label", `Move panel, now ${words(corner)}`);
      if (save) {
        moved = true;
        storage()?.set({ [storageKey(panel)]: corner }).catch(() => {});
      }
    };
    settle(corner, false);

    grip.addEventListener("click", (e) => {
      // a keyboard press (Enter/Space: detail 0) is never a drag's trailing click
      if (suppressClick && e.detail !== 0) { suppressClick = false; return; }
      suppressClick = false;
      settle(next(corner));
    });
    grip.addEventListener("keydown", (e) => {
      const to = toward(corner, e.key);
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      if (to !== corner) settle(to);
    });

    // ---- drag, by the header line or the Move button ----
    let drag = null;
    let suppressClick = false;
    // the "Leket: …" heading line. A panel without one moves by Move alone: YouTube's (its
    // one <div> is its live region of phase lines) and Messenger's not-a-conversation panel,
    // whose instruction line must stay selectable rather than become a handle (TASK-65)
    const header = [...panel.children].find((c) => c.tagName === "DIV" && !c.hasAttribute("role")
      && /^Leket:/.test(c.textContent || "")) || null;
    // the cursor shows "grabbing" on whichever handle the drag started from
    const grabbed = (el, on) => { el.style.cursor = on ? "grabbing" : "grab"; };
    const start = (e) => {
      if (e.button !== 0 || drag) return;
      // a drag that ended without its click (a cancel) leaves no suppression behind
      suppressClick = false;
      const rect = panel.getBoundingClientRect();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, on: false, el: e.currentTarget };
      try { drag.el.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      // the heading never holds focus, so Escape is heard on the document while a drag lasts
      document.addEventListener("keydown", cancelOnEscape, true);
    };
    const move = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on && Math.hypot(dx, dy) < DRAG_PX) return;
      drag.on = true;
      grabbed(drag.el, true);
      const w = panel.offsetWidth, h = panel.offsetHeight;
      const left = Math.min(Math.max(drag.left + dx, 0), Math.max(innerWidth - w, 0));
      const top = Math.min(Math.max(drag.top + dy, 0), Math.max(innerHeight - h, 0));
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.right = "auto";
      panel.style.bottom = "auto";
    };
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const was = drag;
      drag = null;
      document.removeEventListener("keydown", cancelOnEscape, true);
      grabbed(was.el, false);
      try { was.el.releasePointerCapture(e.pointerId); } catch { /* released already */ }
      if (!was.on) return;
      // the click that follows a drag on the Move button is the drag's, not a "next corner"
      if (was.el === grip) suppressClick = true;
      // a cancel, or capture lost (the panel left the page mid-drag), puts it back
      if (e.type !== "pointerup") { settle(corner, false); return; }
      settle(nearest(panel.getBoundingClientRect(), innerWidth, innerHeight));
    };
    function cancelOnEscape(e) {
      // a press that hasn't moved yet is still a click in the making: pointerup ends it
      if (e.key !== "Escape" || !drag || !drag.on) return;
      const was = drag;
      drag = null;
      document.removeEventListener("keydown", cancelOnEscape, true);
      e.preventDefault();
      e.stopPropagation();
      grabbed(was.el, false);
      try { was.el.releasePointerCapture(was.id); } catch { /* released already */ }
      if (was.el === grip) suppressClick = true;
      settle(corner, false);
    }
    for (const el of [grip, header].filter(Boolean)) {
      el.addEventListener("pointerdown", start);
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);
      // fires after a pointerup too, by when the drag is already over and this returns
      el.addEventListener("lostpointercapture", end);
    }
    if (header) {
      header.style.cursor = "grab";
      header.style.touchAction = "none";
      header.style.userSelect = "none";
    }
    panel.insertBefore(grip, panel.firstChild);

    const store = storage();
    if (store) {
      store.get(storageKey(panel)).then((got) => {
        const saved = got && got[storageKey(panel)];
        // not over a move already made, nor mid-drag (the drag settles where it's let go)
        if (!moved && !drag && valid(saved) && panel.isConnected) settle(saved, false);
      }, () => { /* no stored corner: the default stays */ });
    }
  }

  globalThis.LeketPanelMove = { attach, nearest, next, toward, CORNERS };
  for (const id of PANEL_IDS) attach(document.getElementById(id));
})();
