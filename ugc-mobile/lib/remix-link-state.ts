import { useSyncExternalStore } from 'react';

/**
 * What a press on a post's remix link is doing, for every place that draws the post at once: the
 * reel's rail and the post's Details page, side by side on a wide window. Each with a state of its
 * own left the other's button live while a press ran, and one post's answer cleared another's
 * spinner (review of #1209).
 */
const running = new Set<string>();
/** The post whose Details page is asked to lead to its remix link, and which asking it is. */
let lead: { itemId: string; at: number } | null = null;
/** How long an asking waits for its page. A reader who left before the page could answer is not led there on a later visit. */
export const REMIX_LINK_LEAD_MS = 30_000;
let leads = 0;

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Runs one press on a post at a time: a second one while the first is out is not started, and answers null. */
export async function runRemixLinkPress<T>(itemId: string, press: () => Promise<T>): Promise<T | null> {
  if (running.has(itemId)) return null;
  running.add(itemId);
  changed();
  return press().finally(() => {
    running.delete(itemId);
    changed();
  });
}

/** Whether a press on this post's remix link is out. */
export function useRemixLinkRunning(itemId: string) {
  const read = () => running.has(itemId);
  return useSyncExternalStore(subscribe, read, read);
}

/** Asks the post's Details page to lead to its remix link; the caller brings the page into view. */
export function leadToRemixLink(itemId: string) {
  leads += 1;
  const at = leads;
  lead = { itemId, at };
  changed();
  setTimeout(() => answerRemixLinkLead(at), REMIX_LINK_LEAD_MS);
}

/** The asking the post's Details page has yet to answer, or 0. */
export function useRemixLinkLead(itemId: string) {
  const read = () => (lead?.itemId === itemId ? lead.at : 0);
  return useSyncExternalStore(subscribe, read, read);
}

/** The page has led to the link, once: a page opened again later starts at its top. */
export function answerRemixLinkLead(at: number) {
  if (lead?.at !== at) return;
  lead = null;
  changed();
}
