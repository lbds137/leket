// The reddit save's prepare half, and the only code the offscreen document runs: fetches
// the post's .json with the browser's own login riding along, follows collapsed "more"
// comment branches up to REDDIT_MAX_MORE_FETCHES extra signed-in .json fetches, validates,
// renders to Markdown (md.js) and makes three blobs: the json, its .md, and the .md headed
// by the note that the save is not finished, which is on disk until the rest is (download.js).
// chrome.runtime is the only extension API an offscreen document gets, so
// this file must never reach for the downloads API — a test pins that — and the worker
// downloads the blob it returns (same extension origin). The document stays open until
// the worker asks it to revoke a settled blob; closing it could kill a download still
// reading one. old.reddit advice stays advice in the error text — never an auto-retry.
import { POST_PATHNAME } from "../registry.js";
import { render, notFetched, postOf, images, imageFileName, unfinishedNote } from "./md.js";
import {
  MEDIA_CAP_MB, MAX_MEDIA_BYTES,
  REDDIT_JSON_CAP_MB, REDDIT_MAX_MORE_FETCHES, REDDIT_MORE_PAUSE_MS, REDDIT_MORE_BUDGET_MS,
  REDDIT_MORE_SORTS,
} from "../../lib/limits.js";

// the manifest's image host_permissions
const REDDIT_IMAGE_HOSTS = new Set(["i.redd.it", "preview.redd.it", "external-preview.redd.it"]);
const VALID_ID = /^[a-z0-9]+$/i;
// Exact post-level permalink only (no trailing comment segment), so appending <cid>.json
// always targets a comment on this post rather than nesting under another comment id.
const POST_PERMALINK = /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/([a-z0-9]+)(?:\/[^/]+)?\/$/i;
const MAX_JSON_BYTES = REDDIT_JSON_CAP_MB * 1048576;
const MAX_TREE_DEPTH = 200;
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const defaultNow = () => (typeof performance !== "undefined" && typeof performance.now === "function"
  ? performance.now()
  : Date.now());

class ResponseTooLargeError extends Error {
  constructor(maxBytes) {
    super(`reddit response exceeded ${maxBytes} bytes`);
    this.name = "ResponseTooLargeError";
  }
}

// Stream-read a response body up to maxBytes of UTF-8 bytes so an oversized initial or
// branch response is aborted before buffering or JSON.parse(). Falls back to .text()
// for minimal mock responses without a ReadableStream body.
async function readTextWithByteLimit(response, maxBytes) {
  const cl = Number(response.headers && typeof response.headers.get === "function" && response.headers.get("content-length"));
  if (cl > maxBytes) {
    if (response.body && typeof response.body.cancel === "function") response.body.cancel().catch(() => {});
    throw new ResponseTooLargeError(maxBytes);
  }
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parts = [];
    let bytesRead = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        bytesRead += chunk.byteLength;
        if (bytesRead > maxBytes) throw new ResponseTooLargeError(maxBytes);
        parts.push(decoder.decode(chunk, { stream: true }));
      }
      parts.push(decoder.decode());
      return parts.join("");
    } catch (err) {
      if (typeof reader.cancel === "function") reader.cancel().catch(() => {});
      throw err;
    } finally {
      if (typeof reader.releaseLock === "function") reader.releaseLock();
    }
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new ResponseTooLargeError(maxBytes);
  }
  return text;
}

function t1ParentId(d) {
  if (typeof d.parent_id !== "string" || !d.parent_id.startsWith("t1_")) return null;
  const id = d.parent_id.slice(3);
  return VALID_ID.test(id) ? id : null;
}

function getRepliesChildren(node) {
  const replies = node && node.data && node.data.replies;
  const children = replies && typeof replies === "object" && replies.data && replies.data.children;
  return Array.isArray(children) ? children : [];
}

function ensureRepliesChildren(node) {
  const replies = node.data.replies;
  if (replies && typeof replies === "object" && replies.data && Array.isArray(replies.data.children)) {
    return replies.data.children;
  }
  const children = [];
  node.data.replies = { kind: "Listing", data: { children } };
  return children;
}

function indexAttached(children, attachedById) {
  const visited = new Set();
  const stack = [{ list: children, depth: 0 }];
  while (stack.length > 0) {
    const { list, depth } = stack.pop();
    if (!Array.isArray(list) || visited.has(list) || depth > MAX_TREE_DEPTH) continue;
    visited.add(list);
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i];
      if (!c || c.kind !== "t1" || !c.data || typeof c.data !== "object") continue;
      if (typeof c.data.id === "string" && c.data.id && !attachedById.has(c.data.id)) {
        attachedById.set(c.data.id, c);
      }
      const kids = getRepliesChildren(c);
      if (kids.length) stack.push({ list: kids, depth: depth + 1 });
    }
  }
}

function findCommentById(children, targetId) {
  const visited = new Set();
  const stack = [{ list: children, depth: 0 }];
  while (stack.length > 0) {
    const { list, depth } = stack.pop();
    if (!Array.isArray(list) || visited.has(list) || depth > MAX_TREE_DEPTH) continue;
    visited.add(list);
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i];
      if (!c || c.kind !== "t1" || !c.data || typeof c.data !== "object") continue;
      if (c.data.id === targetId) return c;
      const kids = getRepliesChildren(c);
      if (kids.length) stack.push({ list: kids, depth: depth + 1 });
    }
  }
  return null;
}

// How many comments a "more" marker says it stands for; 0 when it doesn't say.
function markerCount(d) {
  return Number.isFinite(d.count) && d.count > 0 ? d.count : 0;
}

function moreChildIds(d) {
  const seen = new Set();
  const ids = [];
  if (Array.isArray(d.children)) {
    for (const id of d.children) {
      if (typeof id === "string" && VALID_ID.test(id) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  }
  return ids;
}

// What the sibling "more" placeholders already cover: their child ids are taken as
// covered, and a parent-matched empty one means the branch's depth is already cut.
// Both dedupe scans share this shape — dedupePath1Mores over the fetched list,
// mergeMoreIntoList over the target kids — so this is its one owner. excludeIdx skips
// the candidate's own slot in the source list; mergeMoreIntoList passes nothing.
function siblingCoverage(list, expectedParent, excludeIdx = -1) {
  const coveredIds = new Set();
  let hasDepthCut = false;
  for (let i = 0; i < list.length; i++) {
    if (i === excludeIdx) continue;
    const k = list[i];
    if (!k || k.kind !== "more") continue;
    const kd = (k.data && typeof k.data === "object") ? k.data : {};
    const kcids = moreChildIds(kd);
    if (kcids.length > 0) {
      for (const id of kcids) coveredIds.add(id);
    } else if (t1ParentId(kd) && kd.parent_id === expectedParent) {
      hasDepthCut = true;
    }
  }
  return { coveredIds, hasDepthCut };
}

function dedupePath1Mores(candidates, list, excludeIdx, expectedParent, attachedById) {
  let { coveredIds, hasDepthCut } = siblingCoverage(list, expectedParent, excludeIdx);
  const deduped = [];
  for (const m of candidates) {
    const md = (m && m.data && typeof m.data === "object") ? m.data : {};
    const cids = moreChildIds(md);
    if (cids.length > 0) {
      const fresh = cids.filter((id) => !attachedById.has(id) && !coveredIds.has(id));
      if (fresh.length === 0) continue;
      for (const id of fresh) coveredIds.add(id);
      const origCount = markerCount(md);
      deduped.push(makeResidualMore(m, md, fresh, origCount, cids.length - fresh.length));
    } else if (t1ParentId(md) && (!expectedParent || md.parent_id === expectedParent)) {
      if (hasDepthCut) continue;
      hasDepthCut = true;
      deduped.push(m);
    }
  }
  return { fetchedMores: deduped, coveredIds };
}

function countSubtree(node) {
  let t1Count = 0;
  let moreCount = 0;
  const stack = [{ node, depth: 0 }];
  while (stack.length > 0) {
    const { node: c, depth } = stack.pop();
    if (!c || typeof c !== "object" || depth > MAX_TREE_DEPTH) continue;
    if (c.kind === "more") {
      const d = (c.data && typeof c.data === "object") ? c.data : {};
      if (Number.isFinite(d.count) && d.count > 0) moreCount += d.count;
      else if (t1ParentId(d)) moreCount += 1;
      continue;
    }
    if (c.kind !== "t1") continue;
    t1Count += 1;
    const kids = getRepliesChildren(c);
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i], depth: depth + 1 });
  }
  return { t1Count, moreCount };
}

function countMoreNodes(mores) {
  let total = 0;
  for (const m of mores) {
    const d = (m && m.data && typeof m.data === "object") ? m.data : {};
    if (Number.isFinite(d.count) && d.count > 0) total += d.count;
    else if (t1ParentId(d)) total += 1;
  }
  return total;
}

// The "more" left standing when a placeholder gives up some of its ids — a fetch that
// loaded part of it, or a dedupe pass handing the uncovered ids to one surviving copy:
// it keeps the remaining ids, its count lowered by the ids it no longer carries (never
// below the id count — Reddit's estimate stays a lower bound). The one owner of that
// count contract; every residual "more" in the save is built here.
function makeResidualMore(node, d, remainingIds, origCount, deducted) {
  const remainingCount = origCount > 0
    ? Math.max(remainingIds.length, origCount - deducted)
    : remainingIds.length;
  return {
    ...node,
    data: {
      ...d,
      id: remainingIds[0],
      ...(typeof d.name === "string" ? { name: `t1_${remainingIds[0]}` } : {}),
      count: remainingCount,
      children: remainingIds,
    },
  };
}

// Validate the post's permalink before appending a comment id to it so a malformed,
// comment-level, or foreign permalink in JSON can never steer a credentialed fetch
// off-origin or to another post; fall back to Reddit's canonical short branch path.
function branchBasePath(postId, permalink) {
  if (typeof permalink === "string" && permalink.startsWith("/") && !permalink.startsWith("//")
      && !permalink.includes("?") && !permalink.includes("#") && !permalink.includes("\\")) {
    try {
      const u = new URL(permalink, "https://www.reddit.com");
      const m = u.pathname.match(POST_PERMALINK);
      if (u.origin === "https://www.reddit.com" && !u.search && !u.hash
          && m && m[1].toLowerCase() === postId.toLowerCase()) {
        return u.pathname;
      }
    } catch { /* fall back */ }
  }
  return `/comments/${postId}/_/`;
}

// Follow collapsed "more" comment nodes in [post, comments] using signed-in .json branch
// fetches, merging fetched subtrees in place up to maxFetches and maxDurationMs. Failures
// and anything past the cap or budget stay in the tree as "more" nodes so notFetched()
// and md.js's links stay accurate (note: Reddit's "more" count is an estimate, so adjusted
// residual counts remain lower-bound estimates).
// A thread that needs more branch fetches than the cap allows is first loaded again in
// each of `sorts`: reddit fills its page differently per sort order, so each one can bring
// hundreds of comments the others left out. They count toward maxFetches too.
export async function followMore(data, {
  origin,
  postId,
  permalink,
  fetch: doFetch = fetch,
  maxFetches = REDDIT_MAX_MORE_FETCHES,
  pauseMs = REDDIT_MORE_PAUSE_MS,
  maxDurationMs = REDDIT_MORE_BUDGET_MS,
  maxJsonBytes = MAX_JSON_BYTES,
  sleep = defaultSleep,
  now = defaultNow,
  timeoutMs = 30_000,
  sorts = [],
} = {}) {
  const topChildren = data && data[1] && data[1].data && data[1].data.children;
  if (!Array.isArray(topChildren)) return { merged: false, fetches: 0, stopReason: "done" };
  if (maxFetches <= 0) return { merged: false, fetches: 0, stopReason: "cap" };

  const deadline = now() + maxDurationMs;
  const basePath = branchBasePath(postId, permalink);
  const attachedById = new Map();
  indexAttached(topChildren, attachedById);
  const fetchedParentIds = new Set();
  const fetchedCommentIds = new Set();

  let fetches = 0;
  let merged = false;
  const markMerged = () => { merged = true; };
  let stopped = false;
  let stopReason = null;
  let hitCap = false;
  let consecutiveErrors = 0;

  const stopWith = (reason) => {
    stopped = true;
    if (!stopReason) stopReason = reason;
  };

  const recordError = () => {
    consecutiveErrors++;
    if (consecutiveErrors >= 2) stopWith("errors");
  };

  function mergeMoreIntoList(targetKids, incomingMore, expectedParent) {
    const md = (incomingMore && incomingMore.data && typeof incomingMore.data === "object") ? incomingMore.data : {};
    if (expectedParent && typeof md.parent_id === "string" && md.parent_id !== expectedParent) return false;
    const { coveredIds: existingMoreIds, hasDepthCut } = siblingCoverage(targetKids, expectedParent);
    const cids = moreChildIds(md);
    if (cids.length > 0) {
      const fresh = cids.filter((id) => !attachedById.has(id) && !existingMoreIds.has(id));
      if (fresh.length === 0) return false;
      // The marker's count takes in the replies under ids we already have, and how many
      // isn't known here: once any id is dropped it claims only the ids it still names.
      const origCount = fresh.length === cids.length ? markerCount(md) : 0;
      const copy = makeResidualMore(incomingMore, md, fresh, origCount, 0);
      targetKids.push(copy);
      markMerged();
      queue.push({ list: targetKids, node: copy, expectedParent });
      return true;
    }
    const mp = t1ParentId(md);
    if (!mp || expectedParent !== `t1_${mp}` || hasDepthCut || fetchedParentIds.has(mp)) return false;
    const copy = { ...incomingMore, data: { ...md } };
    targetKids.push(copy);
    markMerged();
    queue.push({ list: targetKids, node: copy, expectedParent });
    return true;
  }

  // Merge any newly discovered t1 descendants and continuation "more" markers from an
  // incoming duplicate comment into the already-attached comment node so a shallower saved
  // branch (a -> b) gains deeper replies or continuation markers from a later branch fetch.
  function mergeIntoExisting(existing, incoming, ancestry = new Set(), depth = 0) {
    if (depth > MAX_TREE_DEPTH) return false;
    const existingId = existing && existing.data && typeof existing.data.id === "string" && existing.data.id
      ? existing.data.id
      : null;
    const expectedParent = existingId ? `t1_${existingId}` : null;
    let changed = false;
    if (existingId) ancestry.add(existingId);
    try {
      for (const child of getRepliesChildren(incoming)) {
        if (!child || typeof child !== "object") continue;
        if (child.kind === "t1" && child.data && typeof child.data === "object") {
          if (expectedParent && typeof child.data.parent_id === "string" && child.data.parent_id !== expectedParent) {
            continue;
          }
          const cid = typeof child.data.id === "string" && child.data.id ? child.data.id : null;
          if (cid && ancestry.has(cid)) continue;
          if (cid && attachedById.has(cid)) {
            if (mergeIntoExisting(attachedById.get(cid), child, ancestry, depth + 1)) {
              changed = true;
            }
            continue;
          }
          const attached = attachSubtree(child, ancestry, depth + 1);
          if (attached) {
            const targetKids = ensureRepliesChildren(existing);
            const firstMore = targetKids.findIndex((k) => k && k.kind === "more");
            if (firstMore === -1) targetKids.push(attached);
            else targetKids.splice(firstMore, 0, attached);
            markMerged();
            enqueueMores([attached], expectedParent);
            changed = true;
          }
        } else if (child.kind === "more") {
          const targetKids = ensureRepliesChildren(existing);
          if (mergeMoreIntoList(targetKids, child, expectedParent)) {
            changed = true;
          }
        }
      }
    } finally {
      if (existingId) ancestry.delete(existingId);
    }
    return changed;
  }

  function attachSubtree(node, ancestry = new Set(), depth = 0) {
    if (depth > MAX_TREE_DEPTH) return null;
    if (!node || node.kind !== "t1" || !node.data || typeof node.data !== "object") return null;
    const id = typeof node.data.id === "string" && node.data.id ? node.data.id : null;
    if (id && (attachedById.has(id) || ancestry.has(id))) return null;
    const replies = node.data.replies;
    const kids = replies && typeof replies === "object" && replies.data && Array.isArray(replies.data.children)
      ? replies.data.children
      : null;
    const nextKids = kids ? [] : null;
    const copy = { ...node, data: { ...node.data } };
    if (kids) {
      copy.data.replies = { ...replies, data: { ...replies.data, children: nextKids } };
    }
    if (id) {
      attachedById.set(id, copy);
      ancestry.add(id);
    }
    const childExpectedParent = id ? `t1_${id}` : null;
    try {
      if (!kids) return copy;
      for (const child of kids) {
        if (child && child.kind === "t1") {
          if (childExpectedParent && child.data && typeof child.data.parent_id === "string"
              && child.data.parent_id !== childExpectedParent) {
            continue;
          }
          const cid = child.data && typeof child.data.id === "string" && child.data.id ? child.data.id : null;
          if (cid && ancestry.has(cid)) continue;
          if (cid && attachedById.has(cid)) {
            mergeIntoExisting(attachedById.get(cid), child, ancestry, depth + 1);
          } else {
            const attached = attachSubtree(child, ancestry, depth + 1);
            if (attached) nextKids.push(attached);
          }
        } else if (child && child.kind === "more") {
          const md = (child.data && typeof child.data === "object") ? child.data : {};
          if (!childExpectedParent || typeof md.parent_id !== "string" || md.parent_id === childExpectedParent) {
            nextKids.push({ ...child, data: { ...md } });
          }
        }
      }
    } finally {
      if (id) ancestry.delete(id);
    }
    return copy;
  }

  // One paced, credentialed fetch of this post's json (a branch, or the page in another
  // sort order): { kind: "ok", children }, or how it failed.
  async function fetchComments(url) {
    const remainingBeforePause = deadline - now();
    if (remainingBeforePause <= 0) {
      stopWith("budget");
      return { kind: "stop" };
    }
    if (fetches > 0 && pauseMs > 0) {
      await sleep(Math.min(pauseMs, remainingBeforePause));
      if (deadline - now() <= 0) {
        stopWith("budget");
        return { kind: "stop" };
      }
    }
    fetches++;
    const reqTimeout = Math.min(timeoutMs, Math.max(1, deadline - now()));
    let r;
    try {
      r = await doFetch(url, { credentials: "include", signal: AbortSignal.timeout(reqTimeout) });
    } catch (e) {
      if (e && (e.name === "TimeoutError" || e.name === "AbortError")) {
        stopWith("timeout");
        return { kind: "stop" };
      }
      recordError();
      return { kind: stopped ? "stop" : "error" };
    }
    if (r.status === 403 || r.status === 429) {
      if (r.body && typeof r.body.cancel === "function") r.body.cancel().catch(() => {});
      stopWith("rate_limit");
      return { kind: "stop" };
    }
    if (!r.ok) {
      if (r.body && typeof r.body.cancel === "function") r.body.cancel().catch(() => {});
      if (r.status >= 500) {
        recordError();
        return { kind: stopped ? "stop" : "error" };
      }
      consecutiveErrors = 0;
      return { kind: "missing" };
    }
    let bodyText;
    try {
      bodyText = await readTextWithByteLimit(r, maxJsonBytes);
    } catch (e) {
      if (e instanceof ResponseTooLargeError) {
        recordError();
        return { kind: stopped ? "stop" : "invalid" };
      }
      if (e && (e.name === "TimeoutError" || e.name === "AbortError")) {
        stopWith("timeout");
        return { kind: "stop" };
      }
      recordError();
      return { kind: stopped ? "stop" : "error" };
    }
    let parsed;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      recordError();
      return { kind: stopped ? "stop" : "invalid" };
    }
    let branchPost;
    try {
      branchPost = postOf(parsed);
    } catch {
      recordError();
      return { kind: stopped ? "stop" : "invalid" };
    }
    if (typeof branchPost.id !== "string" || branchPost.id.toLowerCase() !== postId.toLowerCase()) {
      recordError();
      return { kind: stopped ? "stop" : "invalid" };
    }
    const children = parsed[1] && parsed[1].data && parsed[1].data.children;
    if (!Array.isArray(children)) {
      recordError();
      return { kind: stopped ? "stop" : "invalid" };
    }
    consecutiveErrors = 0;
    return { kind: "ok", children };
  }

  const fetchBranch = (commentId) => fetchComments(`${origin}${basePath}${commentId}.json?raw_json=1&limit=500`);

  const queue = [];
  let qHead = 0;
  function enqueueMores(children, expectedParent) {
    const visited = new Set();
    const stack = [{ list: children, idx: 0, parent: expectedParent, depth: 0 }];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (!Array.isArray(frame.list) || frame.depth > MAX_TREE_DEPTH) {
        stack.pop();
        continue;
      }
      if (frame.idx === 0) {
        if (visited.has(frame.list)) {
          stack.pop();
          continue;
        }
        visited.add(frame.list);
      }
      if (frame.idx >= frame.list.length) {
        stack.pop();
        continue;
      }
      const c = frame.list[frame.idx++];
      if (!c || typeof c !== "object") continue;
      if (c.kind === "more") {
        queue.push({ list: frame.list, node: c, expectedParent: frame.parent });
      } else if (c.kind === "t1") {
        const cid = c.data && typeof c.data.id === "string" && c.data.id ? c.data.id : null;
        const kids = getRepliesChildren(c);
        if (kids.length) {
          stack.push({ list: kids, idx: 0, parent: cid ? `t1_${cid}` : null, depth: frame.depth + 1 });
        }
      }
    }
  }

  const postName = `t3_${postId}`;

  // The branch fetches the waiting markers would take: one per named id at the top level,
  // one per marker under a comment.
  const branchFetchesNeeded = () => queue.reduce((n, { list, node }) => {
    const ids = moreChildIds((node.data && typeof node.data === "object") ? node.data : {});
    return n + (list === topChildren ? ids.length : 1);
  }, 0);

  function requeueAll() {
    queue.length = 0;
    enqueueMores(topChildren, postName);
  }

  // Merge the post's whole comment page, fetched in another sort order, into the tree.
  function mergePage(children) {
    for (const c of children) {
      const d = c && c.data && typeof c.data === "object" ? c.data : null;
      if (!d || (typeof d.parent_id === "string" && d.parent_id !== postName)) continue;
      if (c.kind === "more") {
        mergeMoreIntoList(topChildren, c, postName);
      } else if (c.kind === "t1" && attachedById.has(d.id)) {
        mergeIntoExisting(attachedById.get(d.id), c);
      } else {
        const attached = attachSubtree(c);
        if (!attached) continue;
        const firstMore = topChildren.findIndex((k) => k && k.kind === "more");
        topChildren.splice(firstMore === -1 ? topChildren.length : firstMore, 0, attached);
        markMerged();
      }
    }
    // The markers that named what just arrived give those ids up.
    requeueAll();
    for (const { list, node } of queue) {
      const d = (node.data && typeof node.data === "object") ? node.data : {};
      const ids = moreChildIds(d);
      const remaining = ids.filter((id) => !attachedById.has(id));
      if (remaining.length === ids.length) continue;
      let loaded = 0;
      for (const id of ids) {
        if (!attachedById.has(id)) continue;
        const { t1Count, moreCount } = countSubtree(attachedById.get(id));
        loaded += t1Count + moreCount;
      }
      const origCount = markerCount(d);
      list.splice(list.indexOf(node), 1, ...(remaining.length ? [makeResidualMore(node, d, remaining, origCount, loaded)] : []));
    }
    requeueAll();
  }

  requeueAll();
  for (const sort of sorts) {
    if (stopped || fetches >= maxFetches || branchFetchesNeeded() <= maxFetches - fetches) break;
    const page = await fetchComments(`${origin}/comments/${postId}.json?raw_json=1&limit=500&sort=${sort}`);
    if (page.kind === "ok") mergePage(page.children);
  }

  while (qHead < queue.length && !stopped && fetches < maxFetches) {
    if (deadline - now() <= 0) {
      stopWith("budget");
      break;
    }
    const { list, node, expectedParent } = queue[qHead++];
    // Requeue this marker for another turn, or record the cap when the fetch budget is spent.
    const retryOrCap = (n = node) => {
      if (stopped) return;
      if (fetches < maxFetches) queue.push({ list, node: n, expectedParent });
      else hitCap = true;
    };
    const idx = list.indexOf(node);
    if (idx === -1) continue;

    const d = (node.data && typeof node.data === "object") ? node.data : {};
    const t1Pid = t1ParentId(d);
    const origCount = markerCount(d);
    const childIds = moreChildIds(d);
    if (childIds.length === 0 && !t1Pid) continue;
    // Refuse to expand a marker whose parent_id disagrees with the list that holds it.
    if (expectedParent && typeof d.parent_id === "string" && d.parent_id !== expectedParent) continue;

    // Path 1: fetch the t1 parent comment's branch JSON once. One request resolves both
    // depth cuts (count: 0) and most collapsed sibling batches under that comment.
    if (t1Pid && expectedParent === `t1_${t1Pid}` && !fetchedParentIds.has(t1Pid)) {
      fetchedParentIds.add(t1Pid);
      const outcome = await fetchBranch(t1Pid);
      if (outcome.kind === "stop") break;
      const target = outcome.kind === "ok" ? findCommentById(outcome.children, t1Pid) : null;
      if (!target) {
        // Non-terminal miss on the parent: fall back to direct child IDs if any remain.
        if (childIds.length > 0) retryOrCap();
        continue;
      }
      const fetchedReplies = getRepliesChildren(target);
      const newT1s = [];
      const rawFetchedMores = [];
      let mergedExisting = false;
      for (const c of fetchedReplies) {
        if (c && c.kind === "t1") {
          if (c.data && typeof c.data.parent_id === "string" && c.data.parent_id !== expectedParent) continue;
          const cid = c.data && typeof c.data.id === "string" && c.data.id ? c.data.id : null;
          if (cid && attachedById.has(cid)) {
            if (mergeIntoExisting(attachedById.get(cid), c)) {
              mergedExisting = true;
            }
          } else {
            const attached = attachSubtree(c);
            if (attached) newT1s.push(attached);
          }
        } else if (c && c.kind === "more") {
          const md = (c.data && typeof c.data === "object") ? c.data : {};
          if (typeof md.parent_id !== "string" || md.parent_id === expectedParent) {
            rawFetchedMores.push({ ...c, data: { ...md } });
          }
        }
      }
      const { fetchedMores, coveredIds } = dedupePath1Mores(rawFetchedMores, list, idx, expectedParent, attachedById);

      if (childIds.length > 0) {
        // Reconcile the original placeholder's named children against what is now attached
        // or covered by sibling/returned "more" nodes so unresolved IDs are never silently dropped.
        const unresolved = childIds.filter((cid) => !attachedById.has(cid));
        const uncovered = unresolved.filter((cid) => !coveredIds.has(cid));
        if (newT1s.length === 0 && uncovered.length === childIds.length) {
          retryOrCap();
          continue;
        }
        const replacement = [...newT1s, ...fetchedMores];
        let residualMore = null;
        if (uncovered.length > 0) {
          let loadedCount = 0;
          let nestedMoreCount = 0;
          for (const n of newT1s) {
            const stats = countSubtree(n);
            loadedCount += stats.t1Count;
            nestedMoreCount += stats.moreCount;
          }
          const fetchedMoreCount = countMoreNodes(fetchedMores);
          residualMore = makeResidualMore(node, d, uncovered, origCount, loadedCount + nestedMoreCount + fetchedMoreCount);
          replacement.push(residualMore);
        }
        list.splice(idx, 1, ...replacement);
        markMerged();
        enqueueMores(newT1s, expectedParent);
        for (const m of fetchedMores) queue.push({ list, node: m, expectedParent });
        if (residualMore) queue.push({ list, node: residualMore, expectedParent });
      } else if (newT1s.length > 0 || mergedExisting) {
        list.splice(idx, 1, ...newT1s, ...fetchedMores);
        markMerged();
        enqueueMores(newT1s, expectedParent);
        for (const m of fetchedMores) queue.push({ list, node: m, expectedParent });
      } else if (fetchedMores.length > 0) {
        // Depth cut returned only "more" nodes: accept if any carries an actionable target.
        const actionable = fetchedMores.some((m) => {
          const md = (m && m.data && typeof m.data === "object") ? m.data : {};
          const mp = t1ParentId(md);
          return moreChildIds(md).length > 0 || (mp && !fetchedParentIds.has(mp));
        });
        if (actionable) {
          list.splice(idx, 1, ...fetchedMores);
          markMerged();
          for (const m of fetchedMores) queue.push({ list, node: m, expectedParent });
        }
      }
      continue;
    }

    // Path 2: top-level "more" (parent_id t3_*) or a parent fetch that left named child
    // IDs unresolved — fetch one candidate per turn (round-robin across placeholders) and
    // reconcile remaining IDs against attachedById after each fetch.
    if (childIds.length === 0) continue;
    const alreadyAttached = [];
    const candidates = [];
    for (const cid of childIds) {
      if (attachedById.has(cid)) alreadyAttached.push(cid);
      else if (!fetchedCommentIds.has(cid)) candidates.push(cid);
    }

    if (candidates.length === 0) {
      if (alreadyAttached.length === childIds.length) {
        list.splice(idx, 1);
        merged = true;
      } else if (alreadyAttached.length > 0) {
        const remainingIds = childIds.filter((cid) => !attachedById.has(cid));
        list.splice(idx, 1, makeResidualMore(node, d, remainingIds, origCount, alreadyAttached.length));
        merged = true;
      }
      continue;
    }

    const cid = candidates[0];
    fetchedCommentIds.add(cid);
    const outcome = await fetchBranch(cid);
    let attachedNode = null;
    let loadedCount = 0;
    let nestedMoreCount = 0;
    if (outcome.kind === "ok") {
      const found = findCommentById(outcome.children, cid);
      const parentOk = Boolean(
        found
        && expectedParent
        && typeof found.data.parent_id === "string"
        && found.data.parent_id === expectedParent,
      );
      if (parentOk) {
        attachedNode = attachSubtree(found);
        if (attachedNode) {
          const stats = countSubtree(attachedNode);
          loadedCount = stats.t1Count;
          nestedMoreCount = stats.moreCount;
        }
      }
    }

    const remainingIds = childIds.filter((id) => !attachedById.has(id));
    if (!attachedNode && remainingIds.length === childIds.length) {
      if (remainingIds.some((id) => !fetchedCommentIds.has(id))) retryOrCap();
      continue;
    }

    merged = true;
    if (remainingIds.length === 0) {
      list.splice(idx, 1, ...(attachedNode ? [attachedNode] : []));
    } else {
      const restMore = makeResidualMore(node, d, remainingIds, origCount, loadedCount + nestedMoreCount + alreadyAttached.length);
      list.splice(idx, 1, ...(attachedNode ? [attachedNode] : []), restMore);
      if (remainingIds.some((id) => !fetchedCommentIds.has(id))) retryOrCap(restMore);
    }
    if (attachedNode) enqueueMores([attachedNode], expectedParent);
  }

  if (!stopReason && (hitCap || (fetches >= maxFetches && qHead < queue.length))) {
    stopReason = "cap";
  }
  return { merged, fetches, stopReason: stopReason || "done" };
}

export async function preparePostJson(tabUrl, {
  fetch: doFetch = fetch,
  maxMoreFetches = REDDIT_MAX_MORE_FETCHES,
  morePauseMs = REDDIT_MORE_PAUSE_MS,
  moreBudgetMs = REDDIT_MORE_BUDGET_MS,
  maxJsonBytes = MAX_JSON_BYTES,
  sleep = defaultSleep,
  now = defaultNow,
  branchTimeoutMs = 30_000,
  moreSorts = REDDIT_MORE_SORTS,
} = {}) {
  const here = new URL(tabUrl);
  // the pathname pattern alone would accept any host/scheme/port: pin the two HTTPS
  // origins the manifest covers, so a lookalike or non-https URL can't draw a
  // credentialed fetch
  if (here.protocol !== "https:" || here.port || !/^(www|old)\.reddit\.com$/.test(here.hostname)) {
    throw new Error("Not a reddit post page — open the post on www.reddit.com or old.reddit.com and click again.");
  }
  const id = here.pathname.match(POST_PATHNAME);
  if (!id) throw new Error("Not a post page: open the post itself (its address has /comments/ in it).");
  // the script fetches a relative path from the post's own page; the port fetches the
  // same origin the tab is on (www or old), so the same logged-in session answers.
  // A timeout, so a stalled reddit says "unreachable" instead of parking the popup.
  const unreachable = (e) => new Error(`Couldn't reach reddit to fetch this post's JSON — check the connection, then click Save again. (${(e && e.message) || e})`);
  let r;
  try {
    r = await doFetch(`${here.origin}/comments/${id[1]}.json?raw_json=1&limit=500`, { credentials: "include", signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    throw unreachable(e);
  }
  if (!r.ok) {
    if (r.body && typeof r.body.cancel === "function") r.body.cancel().catch(() => {});
    throw new Error(`reddit answered ${r.status}; try again from old.reddit.com/comments/${id[1]}`);
  }
  let text;
  try {
    text = await readTextWithByteLimit(r, maxJsonBytes);
  } catch (e) {
    if (e instanceof ResponseTooLargeError) {
      throw new Error(`reddit's answer for post ${id[1]} is over ${REDDIT_JSON_CAP_MB} MB`);
    }
    throw unreachable(e);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    // a 200 that isn't json is a login wall or a block page; saving it under the CLI's
    // name would only move the confusion to reddit-export. (The script saves blind;
    // this guard is for the popup flow, which has no console to see it fail in.)
    throw new Error(`reddit answered with a page, not this post's JSON — try again from old.reddit.com/comments/${id[1]}`);
  }
  // validate the post and comment listing shape before following branches or rendering:
  // a 200 that parses but isn't a post page (or has non-list children) refuses in the
  // CLI-voiced wrapper, so Chrome never writes an unreadable file or fetches bogus branches
  let post;
  try {
    post = postOf(data);
    notFetched(data);
  } catch (e) {
    throw new Error(`reddit answered with something that isn't this post's data — try again from old.reddit.com/comments/${id[1]} (${e && e.message || e})`);
  }
  const { merged } = await followMore(data, {
    origin: here.origin,
    postId: id[1],
    permalink: post.permalink,
    fetch: doFetch,
    maxFetches: maxMoreFetches,
    pauseMs: morePauseMs,
    maxDurationMs: moreBudgetMs,
    maxJsonBytes,
    sleep,
    now,
    timeoutMs: branchTimeoutMs,
    sorts: moreSorts,
  });
  let mdText, nf, imgs;
  try {
    nf = notFetched(data);
    mdText = render(data, {}, "", nf);
    imgs = images(postOf(data)).filter(([, u]) => u).map(([n, u, , ext]) => ({ n, u, ext }));
  } catch (e) {
    throw new Error(`reddit answered with something that isn't this post's data — try again from old.reddit.com/comments/${id[1]} (${e && e.message || e})`);
  }
  const jsonText = merged ? JSON.stringify(data) : text;
  return {
    id: id[1],
    data,
    images: imgs,
    url: URL.createObjectURL(new Blob([jsonText], { type: "application/json" })),
    name: `reddit-${id[1]}.json`,
    mdUrl: URL.createObjectURL(new Blob([mdText], { type: "text/markdown" })),
    mdName: `reddit-${id[1]}.md`,
    draftUrl: URL.createObjectURL(new Blob([unfinishedNote(id[1]), mdText], { type: "text/markdown" })),
    notFetched: nf,
  };
}

export function isPrivateHost(hostname) {
  const h = hostname.replace(/\.+$/, "");
  if (h.startsWith("[")) {
    // public only in global unicast (2000::/3), minus 6to4 (2002::/16), which carries an
    // IPv4 address that could be a private one, the IANA special-purpose block 2001::/23
    // (Teredo, benchmarking, ORCHID and the rest) and documentation (2001:db8::/32,
    // 3fff::/20)
    const [g0, g1] = h.slice(1, -1).split(":").map((g) => (g === "" ? 0 : parseInt(g, 16)));
    return !(g0 >= 0x2000 && g0 < 0x4000) || g0 === 0x2002
      || (g0 === 0x2001 && (g1 < 0x200 || g1 === 0xdb8))
      || (g0 === 0x3fff && g1 < 0x1000);
  }
  const ipv4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    const [a, b, c] = [Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3])];
    return a === 0
      || a === 10
      || (a === 100 && b >= 64 && b <= 127)
      || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0 && (c === 0 || c === 2))
      || (a === 192 && b === 88 && c === 99)
      || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113)
      || a >= 224;
  }
  // names: single-label, and *.localhost, *.localdomain, *.home.arpa (each bare too),
  // *.local, *.internal, *.lan
  return !h.includes(".") || /(^|\.)(localhost|localdomain|home\.arpa)$|\.(local|internal|lan)$/.test(h);
}

// The extension's image fetch: fetchImageData's bytes as a blob URL the worker downloads.
export async function fetchImage(row, opts) {
  const { blob, name } = await fetchImageData(row, opts);
  return { url: URL.createObjectURL(blob), name };
}

// One post image, fetched under the guards below: { blob, name }, name as the CLI numbers
// it. Shared by the extension (fetchImage) and `leket reddit`, which writes the bytes.
export async function fetchImageData({ n, u, ext }, { fetch: doFetch = fetch } = {}) {
  // The post author picks the image URL: a GET to a non-https or private host leaks the
  // saver's IP and pokes their network even though CORS hides the reply. Known limit in
  // the extension: a public name that resolves by DNS to a private address is not caught
  // (an extension can't resolve names before fetching); the CLI passes guardedFetch
  // (src/lib/guarded-fetch.js), whose lookup refuses such an answer. Redirects are not
  // followed: the next hop could be any scheme or host, and fetch can't show it before
  // sending the request, so an image behind a redirect keeps its remote link.
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    throw new Error("not fetched: not a valid address");
  }
  // fetch refuses a URL with a login in it; saying so beats a vague "couldn't reach it"
  if (parsed.username || parsed.password) {
    throw new Error("not fetched: the address carries a login");
  }
  // older post data names reddit's own image hosts over http; those serve https too, so
  // they are upgraded rather than refused (the fetch itself stays https-only), on the
  // default port: an http port means nothing on https. A trailing dot on the host is the
  // same host, as isPrivateHost reads it too.
  const bareHost = parsed.hostname.replace(/\.+$/, "");
  if (parsed.protocol === "http:" && REDDIT_IMAGE_HOSTS.has(bareHost)) {
    parsed.protocol = "https:";
    parsed.port = "";
    parsed.hostname = bareHost;
  }
  if (parsed.protocol !== "https:") {
    throw new Error("not fetched: only https images are fetched");
  }
  if (isPrivateHost(parsed.hostname)) {
    throw new Error("not fetched: a local or private-network address");
  }
  const unreachable = (e) => new Error(`couldn't reach it (${(e && e.message) || e})`);
  let r;
  try {
    r = await doFetch(parsed.href, { credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(60_000) });
  } catch (e) {
    // guardedFetch's refusals (a private DNS answer, an encoding it can't decode) are
    // reasons of their own, not network failures
    if (e && (e.code === "EPRIVATEADDR" || e.code === "EENCODING")) throw new Error(e.message);
    throw unreachable(e);
  }
  // a browser hides a manual redirect as an opaque response; Node's fetch hands back the 3xx
  if (r.type === "opaqueredirect") throw new Error("not fetched: it redirects to another address");
  // a refused response's unread body is cancelled, so its connection closes now rather
  // than at the timeout
  const refuse = (why) => {
    if (r.body && typeof r.body.cancel === "function") r.body.cancel().catch(() => {});
    return new Error(why);
  };
  if (r.status >= 300 && r.status < 400) throw refuse("not fetched: it redirects to another address");
  if (!r.ok) throw refuse(`the server answered ${r.status}`);
  const rawType = (r.headers && typeof r.headers.get === "function" && r.headers.get("content-type")) || "";
  const ctype = rawType.split(";")[0].trim().toLowerCase();
  if (!ctype.startsWith("image/")) {
    throw refuse(`the server sent ${ctype || "no content type"}, not an image`);
  }
  // an SVG is a drawing in markup (it can carry script): saved under imageFileName's
  // raster name it opens as nothing, so it keeps its remote link instead (some servers
  // send the non-standard image/svg)
  if (/^image\/svg(\+xml)?$/.test(ctype)) throw refuse("not fetched: an SVG drawing, not a picture");
  const cl = Number(r.headers && typeof r.headers.get === "function" && r.headers.get("content-length"));
  if (cl > MAX_MEDIA_BYTES) throw refuse(`over ${MEDIA_CAP_MB} MB`);
  if (!r.body) throw new Error("the server sent no image data");
  const chunks = [];
  let total = 0;
  const reader = r.body.getReader();
  for (;;) {
    let step;
    try {
      step = await reader.read();
    } catch (e) {
      if (e && e.code === "EDECODE") {
        throw new Error(`couldn't read it (the server sent it encoded as ${e.coding}, but the body is corrupt: ${e.message})`);
      }
      throw unreachable(e);
    }
    const { done, value } = step;
    if (done) break;
    total += value.byteLength ?? value.length;
    if (total > MAX_MEDIA_BYTES) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new Error(`over ${MEDIA_CAP_MB} MB`);
    }
    chunks.push(value);
  }
  return {
    blob: new Blob(chunks, { type: ctype }),
    name: imageFileName(n, ctype, ext, u),
  };
}
