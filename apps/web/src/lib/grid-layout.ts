import type { SelfHostedMedia } from "../../sanity.types";

type MediaItem = { _key: string } & SelfHostedMedia;

export interface GridItem {
  media: MediaItem;
  colSpan: 1 | 2 | 3;
}

export interface GridRow {
  items: GridItem[];
  totalSpan: number;
}

/**
 * Calculate the natural column span for a media item
 * Horizontal images/videos span 2, vertical span 1
 */
function getNaturalSpan(media: SelfHostedMedia): 1 | 2 {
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
export function packIntoRows(items: MediaItem[], targetColumns = 3): GridRow[] {
  const queue = items.map((media) => ({ media, colSpan: getNaturalSpan(media) as GridItem["colSpan"] }));
  const rows: GridRow[] = [];
  let row: GridItem[] = [];
  let span = 0;

  const closeRow = () => {
    const last = row[row.length - 1];
    last.colSpan = (last.colSpan + targetColumns - span) as GridItem["colSpan"];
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
