"use client";

import { onSoundChange, parseSettings, playSound, saveSettings, savedSettings, SOUND_NAMES, type Sound, type SoundName, type SoundSet } from "@/lib/sounds";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";

const USE: Record<SoundName, string> = {
  move: "hover or arrow keys",
  open: "opening something",
  back: "going back",
  toggle: "sorting, marking as unread",
  like: "the heart",
  unlike: "taking the heart back",
};
const percent = (v: number) => `${Math.round(v * 100)}%`;
const SLIDERS: { key: Exclude<keyof Sound, "notes">; label: string; min: number; max: number; step: number; show: (v: number) => string }[] = [
  { key: "pitch", label: "Pitch", min: 150, max: 2000, step: 10, show: (v) => `${v} Hz` },
  { key: "step", label: "Second note", min: -12, max: 12, step: 1, show: (v) => (v ? `${v > 0 ? "+" : ""}${v}` : "off") },
  { key: "length", label: "Length", min: 20, max: 1200, step: 10, show: (v) => `${v} ms` },
  { key: "gap", label: "Note gap", min: 0, max: 200, step: 5, show: (v) => `${v} ms` },
  { key: "fade", label: "Fade in", min: 0, max: 80, step: 1, show: (v) => (v ? `${v} ms` : "off") },
  { key: "drop", label: "Tick", min: -24, max: 24, step: 1, show: (v) => (v ? `${v}` : "off") },
  { key: "bright", label: "Brightness", min: 0, max: 1, step: 0.01, show: percent },
  { key: "air", label: "Air", min: 0, max: 1, step: 0.01, show: percent },
  { key: "level", label: "Loudness", min: 0, max: 1, step: 0.01, show: percent },
];
const MENU = ["Photos", "Music", "Videos", "Friends", "Settings"];

const TEXT_BUTTON = "cursor-pointer py-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground";
const pick = (on: boolean) =>
  `cursor-pointer py-2 underline-offset-8 transition-colors ${on ? "underline" : "text-muted-foreground hover:text-foreground"}`;

function Slider({ label, value, text, onChange, onDone, ...range }: {
  label: string; value: number; text: string; min: number; max: number; step: number;
  onChange: (value: number) => void;
  onDone: () => void;
}) {
  return (
    <label className="grid grid-cols-[7rem_1fr_4rem] items-center gap-4 py-2 font-mono text-xs">
      <span className="text-muted-foreground">{label}</span>
      <input
        type="range"
        {...range}
        value={value}
        aria-valuetext={text}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onDone}
        onKeyUp={(e) => { if (/^(Arrow|Page|Home|End)/.test(e.key)) onDone(); }}
        className="h-6 w-full cursor-pointer accent-foreground"
      />
      <span className="text-right tabular-nums">{text}</span>
    </label>
  );
}

/** A small menu to hear the sounds in use. Arrow keys, Enter and Esc work like on a console. */
function DemoMenu({ play }: { play: (name: SoundName) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const [on, setOn] = useState(false);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const backButton = useRef<HTMLButtonElement>(null);
  const last = useRef<number | null>(null);

  useEffect(() => {
    if (open !== null) {
      last.current = open;
      backButton.current?.focus({ preventScroll: true });
    } else if (last.current !== null) rows.current[last.current]?.focus({ preventScroll: true });
  }, [open]);

  const back = () => { play("back"); setOpen(null); };
  const onArrows = (e: KeyboardEvent, i: number) => {
    const next = i + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0);
    if (next === i) return;
    e.preventDefault();
    if (!MENU[next]) return;
    rows.current[next]?.focus();
    play("move");
  };

  return (
    <div className="min-h-64">
      {open === null ? (
        <ul>
          {MENU.map((name, i) => (
            <li key={name}>
              <button
                ref={(el) => { rows.current[i] = el; }}
                type="button"
                onPointerEnter={(e) => { if (e.pointerType === "mouse") play("move"); }}
                onKeyDown={(e) => onArrows(e, i)}
                onClick={() => { play("open"); setOpen(i); }}
                className="-mx-3 w-[calc(100%+1.5rem)] cursor-pointer rounded-lg px-3 py-3 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted"
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div onKeyDown={(e) => { if (e.key === "Escape") back(); }}>
          <button ref={backButton} type="button" onClick={back} className={TEXT_BUTTON}>back</button>
          <p className="my-6 font-array text-3xl">{MENU[open]}</p>
          <button type="button" aria-pressed={on} onClick={() => { play("toggle"); setOn(!on); }} className={TEXT_BUTTON}>
            toggle: {on ? "on" : "off"}
          </button>
        </div>
      )}
    </div>
  );
}

export default function SoundLab() {
  const json = useSyncExternalStore(onSoundChange, savedSettings, () => null);
  const set = useMemo(() => parseSettings(json), [json]);
  const [name, setName] = useState<SoundName>("move");
  const [copied, setCopied] = useState("");

  const play = (sound: SoundName) => playSound(sound, set);
  const change = (changes: Partial<SoundSet>) => {
    setCopied("");
    saveSettings({ ...set, ...changes });
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(set, null, 2));
      setCopied("copied");
    } catch { setCopied("could not copy"); }
  };

  return (
    <main className="container mx-auto max-w-5xl px-4 py-16 sm:px-6 lg:py-32">
      <h1 className="font-array text-4xl">Sound</h1>
      <div className="mt-16 grid gap-20 lg:grid-cols-[2fr_3fr] lg:gap-28">
        <section>
          <h2 className="mb-2 font-array text-xl">Try it</h2>
          <p className="mb-6 font-mono text-xs text-muted-foreground">Click once first, browsers block sound until then.</p>
          <DemoMenu play={play} />
        </section>

        <section>
          <h2 className="mb-4 font-array text-xl">Tweak it</h2>
          <div className="flex flex-wrap gap-x-6" role="group" aria-label="Sound">
            {SOUND_NAMES.map((n) => (
              <button key={n} type="button" aria-pressed={n === name} onClick={() => { setName(n); play(n); }} className={pick(n === name)}>
                {n}
              </button>
            ))}
          </div>
          <p className="mt-2 mb-6 font-mono text-xs text-muted-foreground">{USE[name]}</p>
          {SLIDERS.filter(({ key }) => set[name].notes ? key !== "step" : key !== "gap" || set[name].step).map(({ key, show, ...slider }) => (
            <Slider
              key={key}
              {...slider}
              value={set[name][key] ?? (key === "gap" ? 70 : 0)}
              text={show(set[name][key] ?? (key === "gap" ? 70 : 0))}
              onChange={(value) => change({ [name]: { ...set[name], [key]: value } })}
              onDone={() => play(name)}
            />
          ))}

          <h3 className="mt-10 mb-2 font-mono text-xs">All sounds</h3>
          {(["volume", "echo"] as const).map((key) => (
            <Slider
              key={key}
              label={key === "volume" ? "Volume" : "Echo"}
              min={0} max={1} step={0.01}
              value={set[key]}
              text={percent(set[key])}
              onChange={(value) => change({ [key]: value })}
              onDone={() => play(name)}
            />
          ))}
          <div className="mt-8 flex gap-8">
            <button type="button" onClick={copy} className={TEXT_BUTTON}><span aria-live="polite">{copied || "copy settings"}</span></button>
            <button type="button" onClick={() => { setCopied(""); saveSettings(null); }} className={TEXT_BUTTON}>reset</button>
          </div>
        </section>
      </div>
    </main>
  );
}
