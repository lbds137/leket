// What a save left out because Discord's record of it wasn't in a form the collector could
// read (attachments_unread, embeds_unread), in words: one phrase each, none where nothing
// was. Takes a message, a forwarded copy or the export itself, which counts the whole save.
import { plural } from "./plural.js";

export const unread = (x) => [
  x?.attachments_unread ? plural(x.attachments_unread, "attachment") : "",
  x?.embeds_unread ? `${plural(x.embeds_unread, "embed")} or embed ${x.embeds_unread === 1 ? "field" : "fields"}` : "",
].filter(Boolean);
