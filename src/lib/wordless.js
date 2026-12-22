// What a reply points at when that message has no words: "poll", "sticker" or
// "attachment". Shared by the readable page and `leket convert discord`.
export const wordless = (m) => (m.poll ? "poll"
  : (m.stickers || []).length && !(m.attachments || []).length ? "sticker" : "attachment");
