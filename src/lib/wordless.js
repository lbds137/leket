// What a reply points at when that message has no words: "poll", "poll result", "sticker" or
// "attachment". Shared by the readable page and `leket convert discord`.
import { POLL_RESULT, isPollResult } from "./poll-result.js";

export const wordless = (m) => (m.poll ? "poll"
  : m.type === POLL_RESULT || (m.embeds || []).some(isPollResult) ? "poll result"
    : (m.stickers || []).length && !(m.attachments || []).length ? "sticker" : "attachment");
