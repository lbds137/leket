// The export tab's decisions, kept apart from the page so the tests can run them: what a
// click on a part's link does, and the summary drawn from where the save stands.

import { plural } from "./plural.js";
import { STOP_ERROR, isPicture, pictureWord } from "./files.js";

// a click on a part's link, before Chrome is asked anything. "ignore": saved, or a click
// is already being answered; "starting" / "downloading": a tracked download is under way
// (its id not back yet, or back); "ask": ask Chrome about the last one first; "retry":
// there is none to ask about, so download again
export function clickStep({ busy, saved, inFlight, lastId }) {
  if (busy || saved) return "ignore";
  if (inFlight) return lastId == null ? "starting" : "downloading";
  return lastId == null ? "retry" : "ask";
}

// what Chrome's answer about the last tracked download means for the click: saved, still
// downloading, (interrupted, or erased from Chrome's list) download it again, or
// "unavailable": Chrome couldn't be asked, so nothing is known — the click says so and
// leaves the next click to retry
export function stateStep(state) {
  if (state === "complete") return "saved";
  if (state === "in_progress") return "downloading";
  if (state === "unavailable") return "unavailable";
  return "retry";
}

// how one try's download came out, in time or late: ok is true (finished), false
// (interrupted or refused) or null (no word within the wait). "save": the part is saved,
// whichever try it was; "keep": already saved, its label stands; "didnt-finish" /
// "no-word": the latest try says so, once no newer try is running; "ignore": an older
// try's failure, or one while a newer try runs, says nothing
export function endStep({ ok, saved, latest, inFlight }) {
  if (ok === true) return "save";
  if (saved) return "keep";
  if (!latest || inFlight) return "ignore";
  return ok === false ? "didnt-finish" : "no-word";
}

// what a save's files are called: "attachment", or "file" once a sticker's, emoji's or profile
// picture is among them (it is no attachment)
export const thingWord = (records) => (records.some(isPicture) ? "file" : "attachment");

// The line above the list of what wasn't saved. A stop the user chose reads differently
// from a failure: the links under a stop are fine (they were just not fetched), so the
// expiry warning doesn't apply. Nor does it to a sticker, emoji or profile picture, whose address isn't a
// dated link.
const lostText = (lost, allLeftOut, thing) => {
  if (allLeftOut) return `You stopped the save, so ${plural(lost.length, thing)} ${lost.length === 1 ? "was" : "were"} left out. Reload this tab to save again and fetch them.`;
  if (lost.every(isPicture)) {
    // one whose part was built but didn't download needs only that part again
    const how = lost.every((r) => r.failedPart) ? "click the part above that didn't finish" : "save again";
    const one = lost.length === 1;
    const gone = lost.some((r) => r.emoji && !r.failedPart) ? " An emoji its server has deleted may be gone for good." : "";
    const count = `${plural(lost.length, pictureWord(lost))} could not be saved.`;
    // the page never names a profile picture: it shows the person's initial there
    if (lost.every((r) => r.avatar)) return `${count} The page shows ${one ? "an initial in its" : "initials in their"} place; ${how} to retry.`;
    if (lost.some((r) => r.avatar)) return `${count} ${how[0].toUpperCase()}${how.slice(1)} to retry.${gone}`;
    const names = lost.every((r) => r.sticker) ? (one ? "that sticker" : "those stickers")
      : lost.every((r) => r.emoji) ? (one ? "that emoji" : "those emoji") : "them";
    return `${count} The save still names ${names}; ${how} to retry.${gone}`;
  }
  return `${plural(lost.length, thing)} could not be saved. Links Discord gives out expire after about a day: reload the Discord tab and save again to retry them.`;
};

// The summary, from where things stand now. results: one { index, ok } per part handed to
// a download; failed: the build's records with an error; leftBehind: records a stopped
// streamed save kept out of every part; records: all the build's records, where a small
// save's notes which part each file went into (part). userStopped: the build's own flag
// (the save was stopped by the Stop button, not by a refused part) — a stop that left
// records out is then worded as the user's choice, not as a failure. first: the build has
// just returned (later calls follow a click or a late finish that saved a part).
// Returns lost (the records still not saved), allLeftOut (every lost record was kept out
// by the user's stop — the lost box words those apart from failures), release (every part
// is down and nothing is left out, so the Discord tab can let go of the save), close (all
// done on the first draw), detail and status (the page's two lines) and warn (status is a
// warning).
export function summarize({ results, failed, leftBehind = 0, records = [], messages, attachments, streamed, first, userStopped }) {
  const badParts = results.filter((r) => !r.ok);
  const thing = thingWord([...records, ...failed]);
  // a streamed part's files are marked as in it until it downloads: once that part is
  // saved (by a click, or a download that finished late), they are saved after all
  const savedParts = new Set(results.filter((r) => r.ok && r.index).map((r) => r.index));
  const lost = failed.filter((r) => !(r.failedPart && savedParts.has(r.failedPart)));
  // a stop the user chose reads differently from a failure: when everything lost was
  // kept out by the stop (not a fetch that failed on its own), say so as the choice it
  // was (review #363 r3)
  const allLeftOut = !!userStopped && lost.every((r) => r.error === STOP_ERROR);
  // parts saved after the manifest was written: it still lists their files as unsaved
  const staleParts = [...new Set(failed.filter((r) => r.failedPart && savedParts.has(r.failedPart)).map((r) => r.failedPart))];
  const release = !badParts.length && !leftBehind;

  const intro = results.length > 1 ? `The save is in ${results.length} parts: unzip them all into the same folder, then open index.html. `
    : "Unzip it and open index.html to read it. ";
  const detail = intro + (badParts.length ? `${plural(badParts.length, "part")} above didn't finish — click ${badParts.length === 1 ? "it" : "them"} to try again. ` : "");
  // a small save's parts download after its build, so its files carry no failedPart: a
  // file in a part that isn't saved (yet) isn't saved either
  const waiting = records.filter((r) => r.part && !r.error && !savedParts.has(r.part)).length;
  const attachText = `${attachments - lost.length - waiting} of ${plural(attachments, thing)}`;
  // part 1 holds the messages and the readable page, in both kinds of save
  const savedText = savedParts.has(1)
    ? `Saved ${plural(messages, "message")}${attachments ? ` and ${attachText}` : ""}.`
    : `${Number(messages) === 1 ? "The 1 message is" : `The ${messages} messages are`} in ${streamed || results.length > 1 ? "part 1" : "the zip"}, which isn't saved yet${attachments ? `; saved ${attachText}` : ""}.`;
  const staleNote = !staleParts.length ? ""
    : ` discord-attachments.json was written before part ${staleParts.join(", ")} was saved, so it still lists that part's files as not downloaded: they are in the part.`;
  // a streamed save stops at its first failed part; whether anything was left out of
  // every part depends on how far it had got
  const stoppedNote = !streamed ? ""
    : leftBehind ? ` The save stopped there — ${plural(leftBehind, thing)} never got into a part (discord-attachments.json lists them as unsaved). If your disk is full, free up space first; then click the part above to try it again, and reload this tab to save the whole conversation again (the left-out ${thing}s with it).`
    : " If your disk is full, free up space first; then click the part above to try it again.";

  let status, warn = true, close = false;
  if (badParts.length) {
    status = `${savedText} ${plural(badParts.length, "part")} didn't finish — click ${badParts.length === 1 ? "it" : "them"} above to try again.${stoppedNote}${staleNote}`;
  } else if (!lost.length) {
    // the tab closes on a save that just finished clean; one saved by a click stays,
    // so the click gets an answer (and so does a manifest that no longer tells the truth)
    close = first && !staleNote;
    status = `${savedText} Every part is downloaded.${staleNote}`;
    warn = !!staleNote;
  } else {
    const stopped = leftBehind ? ` The save stopped early, so ${leftBehind} of them never got into a part: reload this tab to save the whole conversation again (those with it).` : "";
    // the retry needs no new collecting, though it downloads every file again: the Discord
    // tab holds the save and the links under a stop are fresh, so reloading this tab
    // rebuilds it (reloading the Discord tab would drop the held save)
    status = allLeftOut
      ? `${savedText} You stopped the save, so ${plural(lost.length, thing)} ${lost.length === 1 ? "was" : "were"} left out. Reload this tab to save again and fetch them.${staleNote}`
      : `${savedText} This tab stays open because ${plural(lost.length, thing)} could not be saved.${stopped}${staleNote}`;
  }
  return { lost, lostText: lostText(lost, allLeftOut, thing), release, close, detail, status, warn, allLeftOut, userStopped: !!userStopped };
}
