import type { LayoutItem } from '../appointments/layout';

export type Laned = { item: LayoutItem; lane: number; lanes: number };

/**
 * Side-by-side lanes for blocks that overlap in time. Blocks that overlap, even through a chain of others, form one
 * cluster that shares its width; inside it each block takes the first lane that is free at its top. Blocks that only
 * touch do not overlap. The result is ordered by top.
 */
export function lanesOf(items: LayoutItem[]): Laned[] {
  const sorted = [...items].sort((a, b) => a.top - b.top || b.height - a.height);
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
    if (item.top >= clusterEnd) close();
    let lane = laneEnds.findIndex((end) => end <= item.top);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = item.top + item.height;
    clusterEnd = Math.max(clusterEnd, item.top + item.height);
    cluster.push({ item, lane, lanes: 1 });
  }
  close();
  return out;
}
