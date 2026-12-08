import type { SelfHostedMedia } from "../../sanity.types";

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
