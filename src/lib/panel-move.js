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

  // a move slides instead of jumping: the panel is placed at once (its edges, as above),
  // then drawn from where it was to there (FLIP). Web Animations, not style.transition,
  // so YouTube's fade-out transition on the same panel is left alone. Under reduced
  // motion, or where animate() is missing, it jumps as before
  const SLIDE_MS = 200;
  const still = () => {
    try { return globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
  };
  const slide = (panel, from) => {
    const to = panel.getBoundingClientRect();
    const dx = from.left - to.left, dy = from.top - to.top;
    if ((!dx && !dy) || typeof panel.animate !== "function" || still()) return null;
    return panel.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }],
      { duration: SLIDE_MS, easing: "ease-out" });
  };

  const storage = () => (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) || null;

  function attach(panel) {
    if (!panel || panel.querySelector("[data-leket-move]")) return;
    const detachedAtAttach = !panel.isConnected;
    let corner = valid(panel.dataset.leketCorner) ? panel.dataset.leketCorner : "top-right";
    // a move made before the stored corner arrives wins over it; a put-down is not a move
    let moved = false;

    const grip = document.createElement("button");
    grip.type = "button";
    grip.dataset.leketMove = "";
    grip.textContent = "Move";
    grip.title = "Drag to a corner, click for the next corner, or use the arrow keys";
    // the name starts with the visible word, so a voice command "click Move" finds it, and
    // stays static: a corner in the name is announced twice over with the live region below
    // and goes stale while Move holds focus — which is every keyboard move
    grip.setAttribute("aria-label", "Move panel");
    // YouTube's panel lets clicks through to the page; its Move button takes them. Sticky
    // keeps it in view while a long panel (Discord's, Messenger's) is scrolled
    grip.style.cssText = "float:right;position:sticky;top:0;z-index:1;margin:0 0 4px 8px;cursor:grab;touch-action:none;pointer-events:auto;"
      + "box-sizing:border-box;min-width:24px;min-height:24px;padding:2px 8px;font:inherit;font-size:12px;"
      + "border-radius:6px;background:#3f4147;color:#dbdee1;border:1px solid #9499a3";
    // inline styles can't express :focus-visible: the keyboard focus ring is a rule scoped
    // to this panel's Move button
    const ring = document.createElement("style");
    ring.textContent = `#${panel.id} [data-leket-move]:focus-visible{outline:2px solid #b6beff;outline-offset:2px}`;
    // visually hidden polite live region for user-initiated moves; <span> without role=status
    // so YouTube's [role="status"] log and Messenger's div:not([role]) status stay untouched
    const live = document.createElement("span");
    live.dataset.leketMoveLive = "";
    live.setAttribute("aria-live", "polite");
    live.setAttribute("aria-atomic", "true");
    live.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap";

    // the slide in flight, if any: a new move or a drag starts from where it is drawn now
    let sliding = null;
    const stopSlide = () => { if (sliding) { sliding.cancel(); sliding = null; } };
    // `animate`: a move she made (a click, a key, a drag let go or called off) slides;
    // the first placement and a stored corner arriving at load just land. `force`: the
    // initial placement and a stored corner resolving before insertion run while the
    // panel is not in the page yet (attach() can meet a panel before its collector
    // inserts it), so they place anyway
    const settle = (to, save = true, animate = save, force = false) => {
      if (!force && !panel.isConnected) { stopSlide(); return; }
      corner = to;
      // measured with any slide still applied, so the next one starts where the panel is seen
      const from = animate ? panel.getBoundingClientRect() : null;
      stopSlide();
      place(panel, corner);
      if (from) sliding = slide(panel, from);
      if (save) {
        moved = true;
        live.textContent = `Panel moved to ${words(corner)}`;
        storage()?.set({ [storageKey(panel)]: corner }).catch(() => {});
      }
    };
    settle(corner, false, false, true);

    grip.addEventListener("click", (e) => {
      // a keyboard press (Enter/Space: detail 0) is never a drag's trailing click
      if (suppressClick && e.detail !== 0) { suppressClick = false; return; }
      suppressClick = false;
      settle(next(corner));
    });
    grip.addEventListener("keydown", (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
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
    // the heading never holds focus, so Escape is heard on the document while a drag lasts;
    // the pointer end events are heard there too so a detached panel (which delivers
    // lostpointercapture to document) or a thrown setPointerCapture cannot leak listeners
    // or wedge `drag` non-null
    const DRAG_END_EVENTS = ["lostpointercapture", "pointerup", "pointercancel"];
    const listenDrag = (on) => {
      const fn = on ? "addEventListener" : "removeEventListener";
      document[fn]("keydown", cancelOnEscape, true);
      for (const type of DRAG_END_EVENTS) document[fn](type, end, true);
    };
    // the teardown every drag end shares; callers keep their own releasePointerCapture
    const stopDrag = () => {
      const was = drag;
      drag = null;
      listenDrag(false);
      if (was) grabbed(was.el, false);
      return was;
    };
    const start = (e) => {
      if (e.button !== 0 || drag) return;
      // a drag that ended without its click (a cancel) leaves no suppression behind
      suppressClick = false;
      // where the panel is picked up is read once the press becomes a drag (move, below)
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: 0, top: 0, on: false, el: e.currentTarget };
      try { drag.el.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      listenDrag(true);
    };
    const move = (e) => {
      if (!drag || e.pointerId !== drag.id || !panel.isConnected) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on && Math.hypot(dx, dy) < DRAG_PX) return;
      if (!drag.on) {
        // picked up where it is drawn now, a slide still running included, and only then
        // is the slide stopped: stopping it at the press would snap the panel to its
        // corner, and a press that stays a click lets the slide finish
        const rect = panel.getBoundingClientRect();
        stopSlide();
        drag.left = rect.left;
        drag.top = rect.top;
      }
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
      const was = stopDrag();
      try { was.el.releasePointerCapture(e.pointerId); } catch { /* released already */ }
      if (!was.on || !panel.isConnected) return;
      // the click that follows a drag on the Move button is the drag's, not a "next corner"
      if (was.el === grip) suppressClick = true;
      // a cancel, or capture lost (the panel left the page mid-drag), puts it back
      if (e.type !== "pointerup") { settle(corner, false, true); return; }
      // a drop in the corner quarter the panel started in is a put-down, not a move:
      // snap (animated) back, but save and announce only a real move. A put-down leaves
      // `moved` false, so a stored corner still to arrive — possibly a different corner,
      // from an earlier visit — still applies, landing without animation
      const to = nearest(panel.getBoundingClientRect(), innerWidth, innerHeight);
      settle(to, to !== corner, true);
    };
    function cancelOnEscape(e) {
      // a press that hasn't moved yet is still a click in the making: pointerup ends it
      if (e.key !== "Escape" || !drag) return;
      if (!panel.isConnected) { stopDrag(); return; }
      if (!drag.on) return;
      const was = stopDrag();
      e.preventDefault();
      e.stopPropagation();
      try { was.el.releasePointerCapture(was.id); } catch { /* released already */ }
      if (was.el === grip) suppressClick = true;
      settle(corner, false, true);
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
    panel.appendChild(live);
    panel.appendChild(ring);

    const store = storage();
    if (store) {
      store.get(storageKey(panel)).then((got) => {
        const saved = got && got[storageKey(panel)];
        // not over a move already made, nor mid-drag (the drag settles where it's let go).
        // A panel detached at attach() takes its stored corner before insertion (without an
        // observer to distinguish never-inserted from inserted-then-removed, only inline
        // style/dataset update since save and animate are false); one connected at attach()
        // and later removed stays untouched
        if (moved || drag || !valid(saved)) return;
        const connected = panel.isConnected;
        if (!connected && !detachedAtAttach) return;
        settle(saved, false, false, !connected);
      }, () => { /* no stored corner: the default stays */ });
    }
  }

  globalThis.LeketPanelMove = { attach, nearest, next, toward, CORNERS };
  for (const id of PANEL_IDS) attach(document.getElementById(id));
})();
