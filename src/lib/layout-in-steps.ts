/**
 * Work that can stop for breath. The prompt of a long film takes some hundred milliseconds: a server
 * works it out at once, and the studio bit by bit, so that nobody's hand on a camera waits for it.
 * Each `yield` is a place to stop at.
 */
export type InSteps<T> = Generator<undefined, T, undefined>;

/** All of it now, or what is left of it. */
export function allAtOnce<T>(work: InSteps<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
