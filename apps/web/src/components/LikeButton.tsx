"use client";

import { likeKey, useLike } from "@/lib/likes";
import { uiSound } from "@/lib/sounds";
import { track } from "@/lib/track";
import { cn } from "@/lib/utils";
import { useRef } from "react";

/** Heart in the corner of a photo or video. The red heart fills the outline from below. */
export default function LikeButton({ url }: { url: string }) {
  const { isLiked, count, toggle } = useLike(likeKey(url));
  const heartRef = useRef<HTMLSpanElement>(null);

  const onClick = () => {
    toggle();
    track(isLiked ? "unlike" : "like", { file: likeKey(url) });
    uiSound(isLiked ? "unlike" : "like");
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Restarts on every click, so fast tapping keeps popping
    heartRef.current?.getAnimations().forEach((a) => a.cancel());
    heartRef.current?.animate(
      { transform: isLiked ? ["scale(1)", "scale(0.85)", "scale(1)"] : ["scale(0.7)", "scale(1.35)", "scale(1)"] },
      { duration: isLiked ? 160 : 320, easing: "cubic-bezier(0.23,0.82,0.38,1.01)" }
    );
  };

  return (
    // The button is a 44px+ touch target; the pill inside is what's seen
    <button
      type="button"
      onClick={onClick}
      aria-pressed={isLiked}
      aria-label={count ? `Lik, ${count} så langt` : "Lik"}
      className="group/like absolute top-0 right-0 z-40 flex min-h-[44px] min-w-[44px] cursor-pointer touch-manipulation select-none items-start justify-end p-2 focus:outline-none"
    >
      <span className="flex items-center gap-1.5 rounded-md bg-secondary p-1.5 font-mono text-xs text-secondary-foreground group-focus-visible/like:ring-2 group-focus-visible/like:ring-ring">
        <span ref={heartRef} aria-hidden className="relative grid size-4 place-items-center text-base leading-none">
          {/* Traced from Apple's heart emoji, so the red one fills it edge to edge */}
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            className={cn("size-4 transition-opacity duration-200", isLiked && "opacity-0")}
          >
            <path d="M8 13.8C5.2 10.7 1.1 7.7 1.1 4.1C1.1 2 2.6 .55 4.5 .55C6.1 .55 7.4 1.6 8 3.2C8.6 1.6 9.9 .55 11.5 .55C13.4 .55 14.9 2 14.9 4.1C14.9 7.7 10.8 10.7 8 13.8Z" />
          </svg>
          <span
            className={cn(
              "absolute inset-0 grid place-items-center transition-[clip-path] duration-200 ease-out motion-reduce:transition-none",
              isLiked ? "[clip-path:inset(0)]" : "[clip-path:inset(100%_0_0_0)]"
            )}
          >
            ❤️
          </span>
        </span>
        {count > 0 && <span className="pr-0.5 leading-none tabular-nums">{count}</span>}
      </span>
    </button>
  );
}
