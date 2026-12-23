// The Play Books driver: small functions that run IN the library tab, each injected on
// its own by the module's page (src/modules/playbooks/page.js) through
// chrome.scripting.executeScript({ func }). Chrome serializes a func with toString(), so
// each must stand entirely on its own: no imports, no references outside its body
// (test/playbooks-driver.test.js pins that). Each does one small thing and returns: a
// single long in-page loop over the whole library once froze the tab's renderer, so
// the page holds the loop and the tab only ever answers one step.
//
// What they read follows probes of a signed-in library:
// a book is a div.card holding an empty div#title-<volume id>, a.title, div.author and
// its menu trigger button.overflow; "show all" is button.pagination-toggle-button inside
// div.page-controls. The UI is localized and the menu items carry no icon, so the one
// place a label is read is the upload Export, and there it fails closed: see
// exportUpload.

// every book on the current filter page, after pressing "show all" when the page shows
// only its first hundred
export async function listLibrary(opts) {
  opts = opts && typeof opts === "object" ? opts : {};
  const waitMs = opts.waitMs || 30000;
  // the smoke harness's library carries a faster-poll hint; it can only hurry the run
  const stepMs = opts.stepMs
    || Math.min(Number(document.querySelector('meta[name="leket-poll-ms"]')?.content) || Infinity, 250);
  const pageSize = opts.pageSize || 100;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const bidi = /[\u202a-\u202e\u200e\u200f\u2066-\u2069]/g;
  const clean = (s) => (s == null ? "" : String(s)).replace(bidi, "").replace(/\s+/g, " ").trim();
  const cards = () => document.querySelectorAll('div.card [id^="title-"]');

  // the cards arrive after the page's own scripts run; a library with nothing under this
  // filter never shows one, so a quiet wait ends in an empty list
  const until = Date.now() + waitMs;
  while (cards().length === 0 && Date.now() < until) await sleep(stepMs);
  if (cards().length === 0) return { books: [], note: "no-cards" };

  // settle: the first batch can still be growing
  let n = cards().length;
  for (let quiet = 0; quiet < 4 && Date.now() < until; ) {
    await sleep(stepMs);
    const m = cards().length;
    quiet = m === n ? quiet + 1 : 0;
    n = m;
  }

  // "show all" toggles: pressed on a page already showing everything it would show
  // fewer. A full page (a multiple of the page size) is the only one it can grow, and a
  // press that shrinks the list is pressed back
  let note = "";
  const toggle = document.querySelector("div.page-controls button.pagination-toggle-button");
  if (toggle && n > 0 && n % pageSize === 0) {
    const before = n;
    toggle.click();
    // the full list can take a while to start arriving: wait the whole window for the
    // count to move, and only then for it to settle
    const growUntil = Date.now() + (opts.growMs || 120000);
    while (Date.now() < growUntil && cards().length === before) await sleep(stepMs * 2);
    let last = cards().length;
    let quiet = 0;
    while (last !== before && Date.now() < growUntil && quiet < 8) {
      await sleep(stepMs * 2);
      const m = cards().length;
      quiet = m === last ? quiet + 1 : 0;
      last = m;
    }
    if (last < before) {
      const again = document.querySelector("div.page-controls button.pagination-toggle-button");
      if (again) again.click();
      const backUntil = Date.now() + (opts.backMs || 30000);
      while (cards().length < before && Date.now() < backUntil) await sleep(stepMs * 2);
      note = cards().length < before ? "show-all-stuck" : "show-all-was-on";
    } else if (last === before) note = "show-all-no-growth";
  }

  const seen = new Set();
  const books = [];
  for (const marker of cards()) {
    const id = marker.id.slice("title-".length);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const card = marker.closest("div.card");
    books.push({
      id,
      title: clean(card && card.querySelector("a.title") ? card.querySelector("a.title").textContent : ""),
      author: clean(card && card.querySelector("div.author") ? card.querySelector("div.author").textContent : ""),
    });
  }
  return { books, note };
}

// Press one upload's own Export: its card's menu, the menu's Export item, then the
// dialog's PDF or EPUB action. The upload menu also holds "delete upload", and nothing
// but its label tells the two apart (no icon, no data attribute), so this fails CLOSED:
//   - the item clicked is the one whose label is a known Export label (labels.export);
//     no such item — a language Leket doesn't know yet — presses nothing;
//   - in the dialog, only a primary button whose label names PDF or EPUB is pressed (a
//     delete confirm names neither); otherwise the dialog is closed with Escape, never
//     by pressing one of its buttons;
//   - a menu or dialog already open before the card's own is refused, so a stale one is
//     never read as this book's.
// Returns { ok: true } once the action was pressed, else { ok: false, reason }.
export async function exportUpload(id, opts) {
  opts = opts && typeof opts === "object" ? opts : {};
  const stepMs = opts.stepMs || 150;
  const exportLabels = new Set(opts.exportLabels || ["Export", "ייצוא"]);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const bidi = /[\u202a-\u202e\u200e\u200f\u2066-\u2069]/g;
  const clean = (s) => (s == null ? "" : String(s)).replace(bidi, "").replace(/\s+/g, " ").trim();
  const waitFor = async (find, ms) => {
    const until = Date.now() + ms;
    for (;;) {
      const found = find();
      if (found) return found;
      if (Date.now() >= until) return null;
      await sleep(stepMs);
    }
  };
  // the overlay's keyboard listener sits on the body, so the key starts below it
  const escape = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
  const visible = (el) => !!el && el.getClientRects().length > 0;
  const overlays = () => [...document.querySelectorAll('[role="menu"], [role="dialog"], mat-dialog-container')].filter(visible);

  const marker = document.getElementById(`title-${id}`);
  const card = marker && marker.closest("div.card");
  const trigger = card && (card.querySelector("button.overflow")
    || card.querySelector(`button[aria-describedby="title-${CSS.escape(id)}"]`));
  if (!trigger) return { ok: false, reason: "the book's card isn't on the page" };
  // a menu or dialog left open (by an earlier book, or by hand) would be read as this
  // book's: close it once, and press nothing if it stays
  if (overlays().length) {
    escape();
    if (!(await waitFor(() => (overlays().length ? null : true), opts.closeMs || 5000))) {
      return { ok: false, reason: "a menu or dialog was already open over the library and didn't close" };
    }
  }
  trigger.scrollIntoView({ block: "center" });
  trigger.click();

  const menu = await waitFor(() => [...document.querySelectorAll('[role="menu"]')].find(visible), opts.menuMs || 5000);
  if (!menu) return { ok: false, reason: "the book's menu didn't open" };
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  const item = items.find((el) => exportLabels.has(clean(el.textContent)));
  if (!item) {
    escape();
    const lang = clean(document.documentElement && document.documentElement.lang);
    const unknownLang = !!lang && !/^(en|he|iw)(?:-|$)/i.test(lang);
    // a filled menu in a language whose Export label is known: the book has no Export at
    // all. The labels go in the record, so a renamed Export would show there.
    const labels = items.map((el) => clean(el.textContent)).filter(Boolean);
    const notOffered = !!lang && !unknownLang && labels.length > 0;
    return {
      ok: false,
      noExportLabel: true,
      ...(lang ? { lang } : {}),
      ...(unknownLang ? { unknownLang: true } : {}),
      ...(notOffered ? { notOffered: true } : {}),
      reason: notOffered
        ? `the book's menu has no Export in a language Leket knows (it has: ${labels.map((l) => `"${l}"`).join(", ")})`
        : `no menu item reads as Export in a language Leket knows (the last reads "${clean(items.length ? items[items.length - 1].textContent : "")}")`,
    };
  }
  item.click();

  const formatOf = (b) => {
    const t = clean(b.textContent);
    return /\bEPUB\b/i.test(t) ? "epub" : /\bPDF\b/i.test(t) ? "pdf" : null;
  };
  const actions = () => [...document.querySelectorAll('.cdk-overlay-container button[mat-flat-button][color="primary"]')].filter(visible);
  const shown = await waitFor(() => (actions().length ? actions() : null), opts.dialogMs || 8000);
  if (!shown) return { ok: false, reason: "the Export dialog didn't open" };
  const pick = shown.find((b) => formatOf(b) === "epub") || shown.find((b) => formatOf(b) === "pdf");
  if (!pick) {
    // no button is pressed to leave it: which one cancels can't be told without reading
    // its label, so the dialog gets the Escape key instead
    escape();
    return { ok: false, reason: "the dialog offered no PDF or EPUB action, so nothing was pressed" };
  }
  pick.click();
  // the dialog closes once the download is under way; a dialog that stays is closed here
  const gone = await waitFor(() => (actions().length ? null : true), opts.closeMs || 5000);
  if (!gone) escape();
  return { ok: true, format: formatOf(pick) };
}

// a pause that runs in the Books tab, which is in front: the page's own timers sit in a
// background tab, where Chrome throttles them
// (the smoke harness serves its library with a leket-poll-ms hint, which can only shorten
// the pause; a real page never carries it)
export async function pauseInTab(ms) {
  const want = Math.max(0, Number(ms) || 0);
  const hint = typeof document !== "undefined"
    ? Number(document.querySelector('meta[name="leket-poll-ms"]')?.content) || Infinity : Infinity;
  const wait = Math.min(want, hint);
  await new Promise((resolve) => setTimeout(resolve, wait));
  return { waited: true, capped: wait < want };
}
