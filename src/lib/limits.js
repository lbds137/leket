// The per-file cap on a picture or voice clip a save holds in memory (Reddit's images,
// Replika's media), so one oversized file can't exhaust the memory the save is built in.
export const MEDIA_CAP_MB = 50;
export const MAX_MEDIA_BYTES = MEDIA_CAP_MB * 1048576;

// `leket reddit`: the post's JSON (a 500-comment thread is a few MB), and how many
// images one save fetches and how much they may total on disk; past either, the rest
// keep their remote links.
export const REDDIT_JSON_CAP_MB = 64;
export const REDDIT_MAX_IMAGES = 100;
export const REDDIT_IMAGES_CAP_MB = 1024;

// The extension's Reddit save follows collapsed "more" comment branches up to this many
// extra signed-in .json fetches per post within an overall time budget, pausing briefly
// between consecutive fetches. Anything past the cap/budget (or that fails) stays in the
// tree as a "more" link.
export const REDDIT_MAX_MORE_FETCHES = 20;
export const REDDIT_MORE_PAUSE_MS = 250;
export const REDDIT_MORE_BUDGET_MS = 60_000;
// The sort orders a big thread is loaded in again before its branches are followed: on two
// threads (975 and 1,654 comments) the default page held 483 and 496; these three, in this
// order, brought that to at least 932 and 1,108. (/api/morechildren, 100 ids a call, is refused by
// reddit's network security even signed in, 12-23.)
export const REDDIT_MORE_SORTS = ["new", "old", "controversial"];
