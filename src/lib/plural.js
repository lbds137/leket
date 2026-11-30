// "1 message", "3 messages": a count with its noun in the right number (TASK-64). The
// plural is the noun plus "s"; pass `many` for any other ("stretch", "stretches"). A count
// that arrives as a string ("1" from a JSON field) reads as its number. Scripts injected
// into a page can't import this: Messenger's read.js carries its own copy (a test pins the
// two to the same answers), and Discord's collector and the YouTube driver spell theirs inline.
export function plural(n, one, many = `${one}s`) {
  return `${n} ${Number(n) === 1 ? one : many}`;
}

// The verb that goes with a count: were(1) → "was", were(2) → "were".
export const were = (n) => (Number(n) === 1 ? "was" : "were");
