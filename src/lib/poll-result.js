// The message Discord posts when a poll closes (type 46). Its embed carries the outcome in
// fields named for programs (poll_question_text, victor_answer_votes, …), listed in Discord's
// API docs under "Poll Result Embed Fields". Shared by the readable page and
// `leket convert discord`, which put it in words, for saves of any age.
import { plural } from "./plural.js";

export const POLL_RESULT = 46;
export const isPollResult = (e) => e?.type === "poll_result";

// {question, winner, votes, total} of a poll-result embed; winner is shaped like a poll's
// answer ({text, emoji, emoji_id}), or null where no answer won alone. What the embed
// doesn't give, or gives as something else than a count, is null.
export function pollResult(e) {
  const f = new Map((e?.fields || []).map((x) => [x?.name, x?.value]));
  const words = (k) => f.get(k) || null;
  const count = (k) => (/^\d+$/.test(f.get(k) ?? "") ? Number(f.get(k)) : null);
  const text = words("victor_answer_text"), emoji = words("victor_answer_emoji_name"), emojiId = words("victor_answer_emoji_id");
  const won = words("victor_answer_id") || text || emoji || emojiId;
  return {
    question: words("poll_question_text"),
    winner: won ? { text, emoji, ...(emojiId ? { emoji_id: emojiId } : {}) } : null,
    votes: count("victor_answer_votes"),
    total: count("total_votes"),
  };
}

// The outcome as one line. answer: the winner as its caller writes and escapes it.
export function outcome({ winner, votes, total }, answer) {
  const inAll = total === null ? "" : `${plural(total, "vote")} in all`;
  if (winner) {
    const its = votes === null ? "" : plural(votes, "vote");
    return `Winner: ${answer}${its || inAll ? ` (${[its, inAll].filter(Boolean).join(", ")})` : ""}`;
  }
  if (total === 0) return "No votes";
  if (votes === null && total === null) return "The result isn't in this save";
  return `No single winner (${[votes === null ? "" : `the most any answer got: ${plural(votes, "vote")}`, inAll].filter(Boolean).join(", ")})`;
}
