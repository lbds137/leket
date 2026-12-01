// The Rename section's list (TASK-76): the listing as rows, a search over them, and the
// edits turned into the same [id, title] pairs the paste box takes — so a list rename
// runs through parseRenames' id checks, orderRenames' first-real-change rule and
// renameAll's read-back exactly like a pasted one. Pure: page.js owns the DOM.

// listing Map → rows, newest activity first. An untitled session stays in the list but
// can't be edited: the rename run reads every target's current title first and stops
// on one it can't read as a string (currentTitles), so its edit would stop the whole run.
export function listRows(sessions) {
  return [...sessions.values()]
    .map((s) => ({ id: s.id, title: typeof s.title === "string" ? s.title : null, last: String(s.last_event_at ?? "") }))
    .sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
}

// the search: every word must appear in the title or the id, case-insensitively. An
// empty query shows every row. It only narrows what shows — edits on hidden rows still
// count (editedPairs reads the edits, not the visible rows).
export function filterRows(rows, query) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const hay = `${r.title ?? ""} ${r.id}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// text typed back to the title is no edit, whether exactly (a title with its own
// leading or trailing spaces, restored) or but for the spaces around it. One rule for
// the marker, the count, the pairs and the prune, so they never disagree.
export const unedited = (text, title) => text === title || text.trim() === title;

// edits (Map id → the typed text) → the pairs to send, trimmed. A blank title is
// refused, naming the session, rather than dropped: a silently skipped edit would read
// as done.
export function editedPairs(rows, edits) {
  const pairs = [];
  for (const r of rows) {
    if (r.title === null || !edits.has(r.id)) continue;
    if (unedited(edits.get(r.id), r.title)) continue;
    const text = edits.get(r.id).trim();
    if (!text) throw new Error(`The new title for "${r.title}" is blank. Type a title, or put the old one back.`);
    pairs.push([r.id, text]);
  }
  return pairs;
}

// after a run re-lists, drop the edits that are done (the title now matches) or whose
// session is gone; a failed rename keeps its edit, so a second click retries only it
export function pruneEdits(edits, rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const [id, text] of edits) {
    const r = byId.get(id);
    if (!r || r.title === null || unedited(text, r.title)) edits.delete(id);
  }
  return edits;
}
