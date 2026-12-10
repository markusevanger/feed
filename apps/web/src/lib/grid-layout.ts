import type { SelfHostedMedia } from "../../sanity.types";
import type { CSSProperties } from "react";

type MediaItem = { _key: string } & SelfHostedMedia;
/** The fields the packer needs: shared by the feed and the Studio grid preview */
type Spannable = { mediaType?: string; aspectRatio?: number; orientation?: string };

export interface GridItem<T = MediaItem> {
  media: T;
  colSpan: 1 | 2 | 3;
}

export interface GridRow<T = MediaItem> {
  items: GridItem<T>[];
  totalSpan: number;
}

/**
 * Calculate the natural column span for a media item
 * Horizontal images/videos span 2, vertical span 1
 */
function getNaturalSpan(media: Spannable): 1 | 2 {
  if (media.mediaType === "image") {
    const aspectRatio = media.aspectRatio || 1;
    return aspectRatio > 1 ? 2 : 1;
  }
  // Video
  return media.orientation === "horizontal" ? 2 : 1;
}

/** How far ahead to look for an item that fills a gap (keeps the order roughly chronological) */
const LOOKAHEAD = 4;

/**
 * Pack media items into rows that fill exactly 3 columns each.
 *
 * Items keep their Sanity order, except: when the next item doesn't fit the space left in a row,
 * the nearest item within LOOKAHEAD that does fit is pulled forward. If none fits, the row's last
 * item is widened to close the gap (e.g. a lone horizontal becomes full width).
 */
export function packIntoRows<T extends Spannable = MediaItem>(items: T[], targetColumns = 3): GridRow<T>[] {
  const queue = items.map((media): GridItem<T> => ({ media, colSpan: getNaturalSpan(media) }));
  const rows: GridRow<T>[] = [];
  let row: GridItem<T>[] = [];
  let span = 0;

  const closeRow = () => {
    const last = row[row.length - 1];
    last.colSpan = (last.colSpan + targetColumns - span) as GridItem<T>["colSpan"];
    rows.push({ items: row, totalSpan: targetColumns });
    row = [];
    span = 0;
  };

  while (queue.length > 0) {
    const free = targetColumns - span;
    const idx = queue.slice(0, LOOKAHEAD + 1).findIndex((q) => q.colSpan <= free);
    if (idx === -1) {
      closeRow();
      continue;
    }
    const [item] = queue.splice(idx, 1);
    row.push(item);
    span += item.colSpan;
    if (span === targetColumns) closeRow();
  }
  if (row.length > 0) closeRow();

  return rows;
}

/**
 * Get the Tailwind class for a column span
 */
export function getColSpanClass(span: number): string {
  switch (span) {
    case 1:
      return "lg:col-span-1";
    case 2:
      return "lg:col-span-2";
    case 3:
      return "lg:col-span-3";
    default:
      return "lg:col-span-1";
  }
}

/** Deterministic 0..1 noise, so server and client agree */
const noise = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * CSS vars for the "float" layout (globals.css, [data-layout="float"]). Ignored by the grid layout.
 *
 * Items wander side to side with varied sizes, and each is pulled up as far as it can go without
 * hitting an earlier item it overlaps horizontally, so small pictures tuck in beside bigger ones.
 * All units are % of the column width: that's what CSS margin percentages resolve against.
 */
export function floatLayout(items: Spannable[], seed: number): CSSProperties[] {
  const placed: { l: number; r: number; t: number; b: number }[] = [];
  let flow = 0; // block-flow position: bottom of the previous item
  let lowest = 0;

  const styles = items.map((media, i) => {
    const ar =
      media.mediaType === "image" ? media.aspectRatio || 1 : media.orientation === "horizontal" ? 16 / 9 : 9 / 16;
    const n = seed * 101 + i;
    const w = ar > 1 ? 40 + noise(n) * 38 : 26 + noise(n) * 22;
    const x = Math.min(1, Math.max(0, (Math.sin(i * 1.3 + seed) + 1) / 2 + (noise(n + 7) - 0.5) * 0.3));
    const l = (100 - w) * x;
    const h = w / ar;
    const gap = -3 + noise(n + 13) * 7; // slightly negative now and then: a little overlap

    // Highest top clear of every earlier item that overlaps horizontally, never above the previous top
    let t = placed.length ? placed[placed.length - 1].t : 0;
    for (const p of placed) if (p.l < l + w && l < p.r) t = Math.max(t, p.b + gap);

    const mt = i === 0 ? 0 : t - flow;
    placed.push({ l, r: l + w, t, b: t + h });
    flow = t + h;
    lowest = Math.max(lowest, flow);

    return {
      "--ar": ar,
      "--fw": `${w}%`,
      "--fx": x,
      "--fg": `${mt}%`,
    } as CSSProperties;
  });

  // An earlier item can reach below the last one: pad so the next post doesn't run into it
  if (styles.length) (styles[styles.length - 1] as Record<string, string>)["--fmb"] = `${lowest - flow}%`;
  return styles;
}

/**
 * "Organic" layout: scatter the items along a meandering spine, then relax. Each step every item is
 * pulled up and towards the spine, and overlapping pairs are pushed apart, like bubbles settling.
 * Positions are % of the column width; the column gets aspect-ratio 100 / height (globals.css).
 */
export function organicLayout(items: Spannable[], seed: number): { height: number; styles: CSSProperties[] } {
  const GAP = 2;
  const boxes = items.map((media, i) => {
    const ar =
      media.mediaType === "image" ? media.aspectRatio || 1 : media.orientation === "horizontal" ? 16 / 9 : 9 / 16;
    const n = seed * 101 + i;
    const w = ar > 1 ? 40 + noise(n) * 38 : 26 + noise(n) * 22;
    const spine = 50 + Math.sin(i * 0.9 + seed) * 28 + (noise(n + 7) - 0.5) * 20; // centre x it drifts to
    return { ar, w, h: w / ar, spine, x: spine - w / 2, y: i * 18 + noise(n + 13) * 10 };
  });

  for (let step = 0; step < 400; step++) {
    const settle = step < 300; // the last steps only resolve overlaps, so none are left
    for (const b of boxes) {
      if (settle) {
        b.y -= 0.25;
        b.x += (b.spine - b.w / 2 - b.x) * 0.02;
      }
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + GAP;
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + GAP;
        if (ox <= 0 || oy <= 0) continue;
        // Push apart along the shallower axis, away from each other's centres
        if (ox < oy) {
          const d = (a.x + a.w / 2 < b.x + b.w / 2 ? -1 : 1) * (ox / 2);
          a.x += d;
          b.x -= d;
        } else {
          const d = (a.y + a.h / 2 < b.y + b.h / 2 ? -1 : 1) * (oy / 2);
          a.y += d;
          b.y -= d;
        }
      }
    }
    for (const b of boxes) {
      b.x = Math.min(100 - b.w, Math.max(0, b.x));
      b.y = Math.max(0, b.y);
    }
  }

  // Relaxation can leave jams against the walls: top to bottom, drop each item below anything it still hits
  const placed: typeof boxes = [];
  for (const b of [...boxes].sort((p, q) => p.y - q.y)) {
    let hit;
    while ((hit = placed.find((p) => p.x < b.x + b.w + GAP && b.x < p.x + p.w + GAP && p.y < b.y + b.h + GAP && b.y < p.y + p.h + GAP))) {
      b.y = hit.y + hit.h + GAP;
    }
    placed.push(b);
  }

  const height = Math.max(...boxes.map((b) => b.y + b.h), 1);
  return {
    height,
    styles: boxes.map((b) => ({
      "--ol": `${b.x}%`,
      "--ot": `${(b.y / height) * 100}%`,
      "--ow": `${b.w}%`,
    }) as CSSProperties),
  };
}
