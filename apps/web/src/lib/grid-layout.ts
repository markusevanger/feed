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

/** Deterministic 0..1 noise, so server and client agree */
const noise = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * "Organic" layout: scatter the items along a meandering spine, then relax. Each step every item is
 * pulled up and towards the spine (portrait pairs: towards their own side), and overlapping pairs are pushed apart, like bubbles settling.
 * Positions are % of the column width; the column gets aspect-ratio 100 / height (globals.css).
 * On mobile the same items just wander down one column: --ox is the horizontal position as 0..1.
 */
export function organicLayout(
  items: Spannable[],
  seed: number,
  /** Character count of each tag label (people's @handles) to place in free spots */
  tagLengths: number[] = [],
): { height: number; styles: CSSProperties[]; tags: CSSProperties[] } {
  const GAP = 2;
  const ratios = items.map((media) =>
    media.mediaType === "image" ? media.aspectRatio || 1 : media.orientation === "horizontal" ? 16 / 9 : 9 / 16
  );
  // Two portraits in a row share the full width, unevenly; pairedWith is the other one
  const pairedWith: (number | undefined)[] = [];
  ratios.forEach((ar, i) => {
    if (i > 0 && ar <= 1 && ratios[i - 1] <= 1 && pairedWith[i - 1] === undefined) {
      pairedWith[i] = i - 1;
      pairedWith[i - 1] = i;
    }
  });
  const PAIR = 100 - GAP - 0.5; // a hair under, so rounding never makes them collide
  const boxes = ratios.map((ar, i) => {
    const n = seed * 101 + i;
    const other = pairedWith[i];
    let w: number, spine: number; // spine: centre x it drifts to
    if (other !== undefined) {
      const first = Math.min(i, other);
      const firstW = PAIR * (0.42 + noise(seed * 101 + first) * 0.16);
      w = i === first ? firstW : PAIR - firstW;
      const left = noise(seed * 101 + first + 7) < 0.5 === (i === first);
      spine = left ? w / 2 : 100 - w / 2;
    } else {
      w = ar > 1 ? 66 + noise(n) * 32 : 56 + noise(n) * 16;
      spine = 50 + Math.sin(i * 0.9 + seed) * 28 + (noise(n + 7) - 0.5) * 20;
    }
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

  let height = Math.max(...boxes.map((b) => b.y + b.h), 1);

  // Tags (people's @handles) go in empty spots, spread down the post: search outwards from evenly
  // spaced heights for a free spot. Sizes in % of column width, sized for the narrowest desktop
  // column (~460px, half the screen on /live): text-xs mono is ~7.2px a character, one line ~16px.
  // No free spot: a line of its own under the media.
  const TAG_H = 3.5;
  const mediaHeight = height;
  const taken = boxes.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
  const free = (x: number, y: number, w: number) =>
    !taken.some((b) => x < b.x + b.w + 1 && b.x < x + w + 1 && y < b.y + b.h + 1 && b.y < y + TAG_H + 1);
  const tags = tagLengths.map((length, k) => {
    const TAG_W = Math.min(100, length * 1.6 + 1);
    const target = ((k + 0.5) / tagLengths.length) * mediaHeight;
    let spot: { x: number; y: number } | null = null;
    search: for (let step = 0; step < 60; step++) {
      const y = target + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 1.5;
      if (y < 0 || y + TAG_H > mediaHeight) continue;
      for (const fx of [noise(seed * 53 + k), 0, 1, 0.5, 0.25, 0.75]) {
        const x = fx * (100 - TAG_W);
        if (free(x, y, TAG_W)) {
          spot = { x, y };
          break search;
        }
      }
    }
    if (!spot) {
      spot = { x: noise(seed * 53 + k) * (100 - TAG_W), y: height + 1 };
      height = spot.y + TAG_H;
    }
    taken.push({ ...spot, w: TAG_W, h: TAG_H });
    return spot;
  });

  return {
    height,
    tags: tags.map((t) => ({ "--tl": `${t.x}%`, "--tt": `${(t.y / height) * 100}%` }) as CSSProperties),
    styles: boxes.map((b) => ({
      "--ar": b.ar,
      "--ox": b.x / Math.max(1, 100 - b.w),
      "--ol": `${b.x}%`,
      "--ot": `${(b.y / height) * 100}%`,
      "--ow": `${b.w}%`,
    }) as CSSProperties),
  };
}
