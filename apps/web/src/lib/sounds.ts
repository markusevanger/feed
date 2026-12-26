/** Small menu sounds, made in the browser (Web Audio), so there are no audio files to load. */
export interface Sound {
  pitch: number; // Hz
  step: number; // semitones up or down to a second note, 0 = one note
  length: number; // ms
  bright: number; // 0-1, overtones
  air: number; // 0-1, a breath of noise at the start
  level: number; // 0-1
  fade?: number; // ms to fade in, 0 = straight in
  drop?: number; // semitones it falls from in the first instant, gives a tick. Below 0 it swoops up instead
  gap?: number; // ms between the notes, 70 if not set
  notes?: number[]; // a little tune, in semitones from the pitch. Replaces `step`
}
export const SOUND_NAMES = ["move", "open", "back", "toggle", "like", "unlike"] as const;
export type SoundName = (typeof SOUND_NAMES)[number];
export type SoundSet = Record<SoundName, Sound> & { volume: number; echo: number };

/** Dark and glassy, like a console menu at night: low, muffled, with a deep echo. Built around A, so they go together. */
export const SOUNDS: SoundSet = {
  volume: 0.35, echo: 0.55,
  move: { pitch: 660, step: 0, length: 50, bright: 0.12, air: 0.12, level: 0.32, drop: 3 },
  open: { pitch: 440, step: 7, length: 300, bright: 0.18, air: 0.15, level: 0.48, fade: 4, gap: 45 },
  back: { pitch: 440, step: -5, length: 220, bright: 0.12, air: 0.15, level: 0.48, fade: 4, gap: 45 },
  toggle: { pitch: 520, step: 0, length: 110, bright: 0.15, air: 0.1, level: 0.42 },
  // The heart: a bubbly run up a major chord, and slowly down a minor one when taken back
  like: { pitch: 440, step: 0, notes: [0, 4, 7, 12], gap: 55, length: 220, bright: 0.25, air: 0.1, level: 0.45, drop: -12 },
  unlike: { pitch: 440, step: 0, notes: [0, -4, -7], gap: 120, length: 300, bright: 0.12, air: 0.05, level: 0.5, fade: 10, drop: 2 },
};

let audio: { ctx: AudioContext; room: ConvolverNode; noise: AudioBuffer } | null = null;

function noiseBuffer(ctx: AudioContext, seconds: number, channels: number, fade: (progress: number) => number) {
  const buffer = ctx.createBuffer(channels, ctx.sampleRate * seconds, ctx.sampleRate);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * fade(i / data.length);
  }
  return buffer;
}

function start() {
  const ctx = new AudioContext({ latencyHint: "interactive" });
  const room = new ConvolverNode(ctx, { buffer: noiseBuffer(ctx, 1.6, 2, (p) => (1 - p) ** 4) });
  room.connect(new BiquadFilterNode(ctx, { type: "lowpass", frequency: 1600 })).connect(ctx.destination);
  ctx.onstatechange = () => listeners.forEach((notify) => notify());
  return { ctx, room, noise: noiseBuffer(ctx, 1, 1, () => 1) };
}

export function playSound(name: SoundName, set: SoundSet) {
  audio ??= start();
  const { ctx } = audio;
  if (ctx.state === "running") return schedule(audio, name, set);
  // Browsers keep a page silent until the first click or key press
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  // The clock stands still until it runs, so sounds started now would pile up and all play at once later
  const asked = performance.now();
  ctx.resume().then(() => {
    if (audio && performance.now() - asked < 300) schedule(audio, name, set);
  }, () => {});
}

function schedule({ ctx, room, noise }: NonNullable<typeof audio>, name: SoundName, set: SoundSet) {
  const { pitch, step, length, bright, air, level, fade = 0, drop = 0, gap = 70, notes = step ? [0, step] : [0] } = set[name];
  const attack = 0.006 + fade / 1000;
  const out = new GainNode(ctx, { gain: set.volume * level * 0.5 });
  out.connect(ctx.destination);
  out.connect(new GainNode(ctx, { gain: set.echo })).connect(room);

  const now = ctx.currentTime + 0.005;
  // Quick soft attack, then fades out
  const envelope = (at: number, seconds: number, peak: number) => {
    const node = new GainNode(ctx, { gain: 0 });
    node.gain.setValueAtTime(0.0001, at);
    node.gain.linearRampToValueAtTime(peak, at + attack);
    node.gain.exponentialRampToValueAtTime(0.0001, at + attack + seconds);
    node.connect(out);
    return node;
  };

  notes.forEach((semitones, i) => {
    const frequency = pitch * 2 ** (semitones / 12);
    const at = now + (i * gap) / 1000;
    // Overtones are quieter and die sooner; 3.01 is slightly off, which gives the glassy shimmer
    for (const [ratio, peak, share] of [[1, 1, 1], [2, bright * 0.5, 0.6], [3.01, bright * 0.3, 0.35]]) {
      if (!peak) continue;
      const seconds = (length / 1000) * share;
      const osc = new OscillatorNode(ctx, { frequency: frequency * ratio });
      if (drop) {
        osc.frequency.setValueAtTime(frequency * ratio * 2 ** (drop / 12), at);
        osc.frequency.exponentialRampToValueAtTime(frequency * ratio, at + 0.02);
      }
      osc.connect(envelope(at, seconds, peak));
      osc.start(at);
      osc.stop(at + attack + seconds + 0.02);
    }
  });

  if (air) {
    const seconds = Math.min(0.08, length / 2000) + (fade * 3) / 1000;
    const source = new AudioBufferSourceNode(ctx, { buffer: noise });
    source.connect(new BiquadFilterNode(ctx, { type: "bandpass", frequency: pitch * 3, Q: 0.8 })).connect(envelope(now, seconds, air));
    source.start(now, Math.random() * 0.5);
    source.stop(now + attack + seconds + 0.02);
  }
}

// Kept in this browser: the tweaks from /sound, and whether the site's sounds are off
const SETTINGS_KEY = "sound-tweaks";
const OFF_KEY = "sound-off";
const memory: Record<string, string> = {}; // stands in where localStorage is blocked
const listeners = new Set<() => void>();
const get = (key: string) => {
  try { return localStorage.getItem(key) ?? memory[key] ?? null; } catch { return memory[key] ?? null; }
};
const put = (key: string, value: string) => {
  memory[key] = value;
  try { localStorage.setItem(key, value); } catch {}
  listeners.forEach((notify) => notify());
};
export const onSoundChange = (notify: () => void) => {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
};
export const savedSettings = () => get(SETTINGS_KEY);
export const saveSettings = (set: SoundSet | null) => put(SETTINGS_KEY, JSON.stringify(set));
export const parseSettings = (json: string | null): SoundSet => {
  try { return { ...SOUNDS, ...JSON.parse(json ?? "null") }; } catch { return SOUNDS; }
};
export const isSoundOff = () => get(OFF_KEY) === "1";
export const setSoundOff = (off: boolean) => put(OFF_KEY, off ? "1" : "0");

/** The site's own sounds: as tweaked on /sound, silent when turned off in the header. */
export function uiSound(name: SoundName) {
  if (isSoundOff()) return;
  playSound(name, parseSettings(savedSettings()));
}

/** Whether sound can be heard now: not turned off, and not still blocked by the browser. */
export const isSoundOn = () => !isSoundOff() && audio?.ctx.state === "running";

/** On load this works where the browser already trusts the site. Otherwise it takes a click or key press:
 * iPhones only let sound start inside one, not in what follows from it. */
export function wakeSound() {
  if (isSoundOff()) return;
  audio ??= start();
  if (audio.ctx.state !== "running" && navigator.userActivation?.hasBeenActive !== false) audio.ctx.resume().catch(() => {});
}
