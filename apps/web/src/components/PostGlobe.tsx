"use client";

import GlobeSection, { type GlobeLocation } from "@/components/GlobeSection";
import { useMediaVisibility } from "@/hooks/useMediaVisibility";
import { useRef } from "react";

/** The globe turned to where an email is from, with the places before it. Only exists near the screen, only spins on it. */
export default function PostGlobe({ place, trail }: { place: GlobeLocation; trail: GlobeLocation[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const { isVisible, shouldLoad } = useMediaVisibility(ref);
  return (
    <div ref={ref} aria-hidden className="size-36 shrink-0 overflow-hidden rounded-full shadow-[0_0_1.5rem_rgb(255_255_255/0.12)] lg:size-72">
      {/* The div is for unmounting: cobe moves the canvas into its own wrapper, so React can't remove it directly */}
      {shouldLoad && (
        <div className="size-full">
          <GlobeSection focusLocation={place} trail={trail} paused={!isVisible} />
        </div>
      )}
    </div>
  );
}
