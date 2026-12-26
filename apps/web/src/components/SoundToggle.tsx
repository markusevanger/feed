"use client";

import { isSoundOn, onSoundChange, setSoundOff, uiSound, wakeSound } from "@/lib/sounds";
import { track } from "@/lib/track";
import { Volume2, VolumeX } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

// Only when moving between items in a list: the inbox and the days in an email
const LIST_ITEM = "main li, main nav a";
let mouse = "";
const onHover = (e: PointerEvent) => {
  const at = `${e.clientX},${e.clientY}`;
  const moved = at !== mouse; // otherwise the page scrolled or changed under a still mouse
  mouse = at;
  if (e.type !== "pointerover" || !moved || e.pointerType !== "mouse" || !(e.target instanceof Element)) return;
  const target = e.target.closest(LIST_ITEM);
  if (!target || target.contains(e.relatedTarget as Node | null)) return;
  uiSound("move");
};

/**
 * Turns the site's small sounds on and off. Also plays the hover sound in lists.
 * Shows muted until the browser lets the page make sound, which the first click anywhere does.
 */
export default function SoundToggle() {
  const on = useSyncExternalStore(onSoundChange, isSoundOn, () => false);

  useEffect(() => {
    wakeSound();
    window.addEventListener("click", wakeSound, true);
    window.addEventListener("keydown", wakeSound, true);
    window.addEventListener("pointerover", onHover);
    window.addEventListener("pointermove", onHover, { passive: true });
    return () => {
      window.removeEventListener("pointerover", onHover);
      window.removeEventListener("pointermove", onHover);
      window.removeEventListener("click", wakeSound, true);
      window.removeEventListener("keydown", wakeSound, true);
    };
  }, []);

  const Icon = on ? Volume2 : VolumeX;
  return (
    <button
      type="button"
      title={on ? "Slå av lyd" : "Slå på lyd"}
      aria-label={on ? "Slå av lyd" : "Slå på lyd"}
      onClick={() => {
        setSoundOff(on);
        track(on ? "sound-off" : "sound-on");
        uiSound("toggle"); // only heard when turning on
      }}
      className="cursor-pointer p-3 text-muted-foreground transition-colors hover:text-foreground"
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}
