"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const MAX_COLS = 160;
const DURATION_MS = 500;
/** Fade of the real media over the last frame; keep in sync with `duration-150` on it */
export const DEPIXELATE_FADE_MS = 150;

/** LQIP columns visible across a w×h box: the LQIP is ≤20px on its long side, shown background-size: cover */
function lqipCols(aspect: number, w: number, h: number) {
  const lw = aspect >= 1 ? 20 : Math.round(20 * aspect);
  const lh = aspect >= 1 ? Math.round(20 / aspect) : 20;
  return Math.max(1, Math.min(lw, (lh * w) / h));
}

/**
 * Depixelate on load. Call `start(el)` once an image loads or a video has its first frame: it
 * redraws the media on `canvasRef` as hard pixels that shrink from the LQIP's grid to MAX_COLS, then sets `revealed` so the real
 * media fades in over it. Call `reset()` when the media unloads so it animates again next time.
 * Any failure just reveals the media.
 */
export function useDepixelate() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [revealed, setRevealed] = useState(false);
  const cancelRef = useRef(() => {});

  useEffect(() => () => cancelRef.current(), []);

  const reset = useCallback(() => {
    cancelRef.current();
    const canvas = canvasRef.current;
    if (canvas) canvas.width = canvas.height = 0;
    setRevealed(false);
  }, []);

  const start = useCallback((source: HTMLImageElement | HTMLVideoElement) => {
    cancelRef.current();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setRevealed(true);
      return;
    }

    let cancelled = false;
    let raf = 0;
    let timer = 0;
    let bitmap: ImageBitmap | undefined;
    cancelRef.current = () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      bitmap?.close();
    };
    const finish = () => {
      bitmap?.close();
      setRevealed(true);
      // Free the canvas bitmap once the media has faded in over it
      timer = window.setTimeout(() => (canvas.width = canvas.height = 0), DEPIXELATE_FADE_MS + 50);
    };

    // Size is read inside rAF, where layout is computed for the frame anyway (no forced reflow in onLoad)
    raf = requestAnimationFrame(async () => {
      const { width: w, height: h } = canvas.getBoundingClientRect();
      const video = source instanceof HTMLVideoElement;
      const nw = video ? source.videoWidth : source.naturalWidth;
      const nh = video ? source.videoHeight : source.naturalHeight;
      if (!w || !h || !nw || !nh) return finish();
      const rowsFor = (cols: number) => Math.max(1, Math.round((cols * h) / w));
      // Same crop as object-cover, as fractions of the source. Only ratios: Chrome may report an
      // image's naturalWidth density-corrected (e.g. half its pixels), so pixel coordinates can't be trusted.
      const scale = Math.max(w / nw, h / nh);
      const fw = w / scale / nw;
      const fh = h / scale / nh;
      // The whole source downscaled so the cropped part ends up MAX_COLS wide
      const bw = Math.ceil(MAX_COLS / fw);
      const bh = Math.max(1, Math.round((bw * nh) / nw));
      try {
        // Decode and downscale off the main thread, once; frames then crop and sample this small copy
        bitmap = await createImageBitmap(source, { resizeWidth: bw, resizeHeight: bh, resizeQuality: "high" });
      } catch {
        return finish();
      }
      if (cancelled) return bitmap.close();

      const minCols = lqipCols(nw / nh, w, h);
      const t0 = performance.now();
      const frame = (now: number) => {
        const t = Math.min(1, (now - t0) / DURATION_MS);
        const eased = 1 - (1 - t) ** 3; // ease-out: big blocks resolve fast, fine detail settles
        // Geometric growth so each halving of the pixel size gets equal time
        const cols = Math.round(minCols * (MAX_COLS / minCols) ** eased);
        if (canvas.width !== cols) {
          canvas.width = cols; // resets the context, so quality is set after
          canvas.height = rowsFor(cols);
          ctx.imageSmoothingQuality = "high";
          const b = bitmap!;
          ctx.drawImage(b, ((1 - fw) / 2) * b.width, ((1 - fh) / 2) * b.height, fw * b.width, fh * b.height, 0, 0, canvas.width, canvas.height);
        }
        if (t < 1) raf = requestAnimationFrame(frame);
        else finish();
      };
      raf = requestAnimationFrame(frame);
    });
  }, []);

  return { canvasRef, revealed, start, reset };
}
