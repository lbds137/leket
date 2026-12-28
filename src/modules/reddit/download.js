// The reddit save's download half, and it runs in the worker only: the downloads API
// lives there, not in the offscreen document whose blob it reads.
import { trackDownload } from "../../lib/download.js";

// Saves { draft, json, md }, each a { url, name }, one after another: the draft (the .md
// headed by md.js's note that the save is not finished, under the .md's own name), the
// json, the post's images, then the finished .md over the draft. Chrome can stop the
// worker at any point, and then nothing here gets to say so: the note is on disk before
// anything else, and only the last step takes it away, so whatever cuts the save short,
// the .md in Downloads says it is not whole.
//
// A draft, json or final .md that is refused, interrupted or without word throws: the
// later files are not attempted (their blobs freed: nothing will read them), and a
// re-click re-saves the lot (overwrite makes that clean). When opts.images is given, the
// post's images are fetched and downloaded one at a time into opts.images.folder between
// the json and the .md (a failed image is noted and skipped without stopping the save),
// and when at least one image saved, renderMd(saved) re-renders the .md with relative
// links and replaces md (freeing its unlinked blob; a renderMd failure keeps the prepared
// .md). onSettled fires per file or image, with its { url, name }, once its own download
// is over for good (a download with no word yet may still be reading the blob, so it
// fires only then, however late — the worker uses it to ask the document to revoke that
// blob). The message is followed by the images sentence (when images.list is non-empty)
// and the unfetched-comments note (when notFetched.count > 0).
export async function downloadPrepared(downloads, { draft, json, md }, { timeout, onSettled = () => {}, notFetched, images } = {}) {
  // saveAs is pinned off so the save never raises a prompt of its own; Chrome's own
  // "ask where to save each file" setting still asks when it is on — the API flag
  // can't suppress the user's setting (runtime-confirmed 11-04) — and the save lands
  // under the CLI's expected name once it is answered. conflictAction is pinned to
  // overwrite so a re-save of the same post updates that one file — with Chrome's
  // default (uniquify) a re-save would land as reddit-<id> (1).json and the CLI would
  // go on reading the stale original — and so the finished .md replaces its draft.
  // Returns trackDownload's true, false or null, or "refused" when Chrome threw at once.
  const download = async (file, filename = file.name) => {
    let saved;
    try {
      saved = await trackDownload(downloads, { url: file.url, filename, saveAs: false, conflictAction: "overwrite" },
        { timeout, onLate: () => onSettled(file) });
    } catch {
      saved = "refused";
    }
    if (saved !== null) onSettled(file);
    return saved;
  };
  // a file the save can't do without: anything but a finished download ends the save, and
  // `rest`, which nothing will read now, is freed rather than left in the document
  const need = async (file, rest = []) => {
    const saved = await download(file);
    if (saved === true) return;
    for (const r of rest) onSettled(r);
    const { name } = file;
    if (saved === null) {
      // it may still land after this: as the draft it brings the note, as the last .md it
      // completes the save
      const late = file === draft ? ` If it lands after all, it says the save isn't finished.`
        : file === json ? ` Until then, ${md.name} says the save isn't finished.`
          : ` If it lands after all, the save is finished; until then, ${name} says it isn't finished.`;
      throw new Error(`No word from Chrome on ${name} for a long while, so the save stopped there — check Chrome's downloads, then click Save again.${late}`);
    }
    throw new Error(`Chrome didn't complete the save of ${name} — check Chrome's downloads, then click Save again.`
      + (file === draft ? "" : ` Until then, ${md.name} says the save isn't finished.`));
  };

  await need(draft, [json, md]);
  await need(json, [md]);

  const list = images && Array.isArray(images.list) ? images.list : [];
  const savedImages = {};
  const failedImages = [];
  for (const row of list) {
    let r;
    try {
      r = await images.fetchImage(row.n);
    } catch (e) {
      r = { ok: false, error: (e && e.message) || String(e) };
    }
    if (!r || !r.ok) {
      failedImages.push({ n: row.n, why: (r && r.error) || "no answer" });
      continue;
    }
    const saved = await download({ url: r.url, name: r.name }, `${images.folder}/${r.name}`);
    if (saved === true) savedImages[row.n] = r.name;
    else {
      failedImages.push({
        n: row.n,
        why: saved === "refused" ? "Chrome refused the download"
          : saved === false ? "Chrome didn't complete the save" : "no word from Chrome yet",
      });
    }
  }

  let last = md;
  let renderFailed = false;
  if (Object.keys(savedImages).length > 0) {
    // the fallback helps when the save page is alive but the render failed; if the
    // save page is gone, the prepared .md's blob went with it, so its download is
    // interrupted and need() reports it
    try {
      last = await images.renderMd(savedImages);
    } catch (e) {
      // the reason stays out of the popup (one is a whole sentence of its own) but not
      // out of reach: the worker's console keeps it
      console.warn("leket: the .md re-render failed; saving the prepared .md", e);
      renderFailed = true;
    }
    if (!renderFailed) onSettled(md);
  }
  await need(last);

  let message = `Saved ${json.name} and ${last.name} to Downloads.`;
  if (list.length > 0) {
    const k = Object.keys(savedImages).length;
    const m = list.length;
    const why = failedImages.map((f) => `image ${f.n}: ${f.why}`).join("; ");
    if (k === m) {
      message += ` The post's ${m === 1 ? "image is" : `${m} images are`} in ${images.folder}.`;
    } else if (k > 0) {
      // with renderFailed, the sentence below says where the .md links them all
      message += ` ${k} of ${m} images saved in ${images.folder}${renderFailed ? "" : "; the .md links the rest where they're hosted"} (${why}).`;
    } else {
      message += ` The post's ${m === 1 ? "image wasn't" : "images weren't"} saved; the .md links ${m === 1 ? "it where it's" : "them where they're"} hosted (${why}).`;
    }
    if (renderFailed) {
      message += " The .md couldn't be rewritten to link the saved images, so it links every image where it's hosted.";
    }
  }
  const n = notFetched && Number.isFinite(notFetched.count) ? notFetched.count : 0;
  if (n > 0) {
    const howMany = notFetched.atLeast ? `At least ${n}` : `${n}`;
    message += ` ${howMany} more comment${n === 1 ? " wasn't" : "s weren't"} fetched — the .md links to them on reddit.`;
  }
  return { message };
}
