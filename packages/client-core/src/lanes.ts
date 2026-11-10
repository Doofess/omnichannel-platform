import type { LayoutItem } from './layout.js';

export type Laned = { item: LayoutItem; lane: number; lanes: number };

/** Pixel tolerance: back-to-back blocks computed from minutes can differ by float rounding and must still only touch. */
const EPS = 1e-6;

/**
 * Side-by-side lanes for blocks that overlap in time. Blocks that overlap, even through a chain of others, form one
 * cluster that shares its width; inside it each block takes the first lane that is free at its top. Blocks that only
 * touch do not overlap. A tour is always laned at its true height. The result is ordered by top. `minHeight` is the shortest a block is drawn: lanes follow the
 * drawn height, so two short blocks that would overlap once drawn at that height sit side by side.
 */
export function lanesOf(items: LayoutItem[], minHeight = 0): Laned[] {
  const drawn = (i: LayoutItem) => (i.kind === 'tour' ? i.height : Math.max(i.height, minHeight));
  const sorted = [...items].sort((a, b) => a.top - b.top || drawn(b) - drawn(a));
  const out: Laned[] = [];
  let cluster: Laned[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;

  const close = () => {
    for (const l of cluster) l.lanes = laneEnds.length;
    out.push(...cluster);
    cluster = [];
    laneEnds = [];
    clusterEnd = -Infinity;
  };

  for (const item of sorted) {
    if (item.top >= clusterEnd - EPS) close();
    let lane = laneEnds.findIndex((end) => end <= item.top + EPS);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = item.top + drawn(item);
    clusterEnd = Math.max(clusterEnd, item.top + drawn(item));
    cluster.push({ item, lane, lanes: 1 });
  }
  close();
  return out;
}
