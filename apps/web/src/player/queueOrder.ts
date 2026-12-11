import type { RepeatMode } from "./types";

/**
 * Play order as indices into the queue. Unshuffled it is the identity; shuffled
 * it is a random permutation starting with `startIndex`, so the current track
 * stays current and every other track plays once before a wrap.
 */
export function buildOrder(length: number, startIndex: number, shuffle: boolean): number[] {
  const indices = Array.from({ length }, (_, i) => i);
  if (!shuffle || length < 2) return indices;
  const rest = indices.filter((i) => i !== startIndex);
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = rest[i]!;
    rest[i] = rest[j]!;
    rest[j] = tmp;
  }
  return startIndex >= 0 && startIndex < length ? [startIndex, ...rest] : rest;
}

export function isValidOrder(order: unknown, length: number): order is number[] {
  if (!Array.isArray(order) || order.length !== length) return false;
  const seen = new Set<number>();
  for (const v of order) {
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v >= length || seen.has(v)) return false;
    seen.add(v);
  }
  return true;
}

/** Queue index before/after `current` in play order, or -1. Wraps only with repeat "all". */
export function neighborIndex(
  order: readonly number[],
  current: number,
  direction: 1 | -1,
  repeat: RepeatMode,
): number {
  if (order.length < 2) return -1;
  const pos = order.indexOf(current);
  if (pos < 0) return -1;
  let target = pos + direction;
  if (target < 0 || target >= order.length) {
    if (repeat !== "all") return -1;
    target = (target + order.length) % order.length;
  }
  return order[target] ?? -1;
}
