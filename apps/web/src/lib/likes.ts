import { nanoid } from "nanoid";
import { useSyncExternalStore } from "react";

/**
 * Likes, optimistic: a click only changes what's in this browser, instantly. The server is told later,
 * in one batch, once the clicking stops; tapping the same heart ten times sends one request or none.
 * What isn't delivered (offline, server down, tab closed) stays in localStorage and is sent again.
 */

const KEY = "feed-likes";
const SEND_AFTER_MS = 800;
const RETRY_MS = { min: 2_000, max: 60_000 };
const MAX_FILES = 50; // per request, same as the API

/** `liked` is what the visitor sees; `sent` is what the server has confirmed. A difference is still to be sent. */
let visitor = "";
let liked = new Set<string>();
let sent = new Set<string>();
/** Totals the server gave when it took this visitor's likes. The list of counts is cached (90 s at most), so
 *  for a while these are the ones to trust; in localStorage, so a reload and other tabs know them too. */
let confirmed: Record<string, { count: number; at: number }> = {};
const TRUST_MS = 120_000;
let counts: Record<string, number> | null = null; // the server's totals, null until loaded

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function readStorage() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!saved) return;
    visitor = saved.visitor;
    liked = new Set(saved.liked);
    sent = new Set(saved.sent);
    confirmed = saved.confirmed ?? {};
  } catch { /* blocked or broken storage: likes last until the page closes */ }
}
function writeStorage() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ visitor, liked: [...liked], sent: [...sent], confirmed }));
  } catch { /* as above */ }
}

/** Drops confirmed totals that are old enough for the cached list to have caught up, and applies the rest. */
function applyConfirmed(base: Record<string, number>) {
  confirmed = Object.fromEntries(Object.entries(confirmed).filter(([, c]) => Date.now() - c.at < TRUST_MS));
  return { ...base, ...Object.fromEntries(Object.entries(confirmed).map(([file, c]) => [file, c.count])) };
}

const unsent = () => [...new Set([...liked, ...sent])].filter((f) => liked.has(f) !== sent.has(f)).slice(0, MAX_FILES);

let timer: ReturnType<typeof setTimeout> | undefined;
let sending = false;
let retryMs = RETRY_MS.min;

function sendIn(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(send, ms);
}

async function send() {
  clearTimeout(timer);
  const files = unsent();
  if (sending || !files.length || !counts) return; // send() runs again when either finishes
  sending = true;
  const batch = Object.fromEntries(files.map((f) => [f, liked.has(f)]));
  let wait = SEND_AFTER_MS;
  try {
    const res = await fetch("/api/likes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitor, likes: batch }),
      keepalive: true, // finishes even if the tab is closed
    });
    // 400 means the server will never take it: count it as delivered instead of retrying forever
    if (!res.ok && res.status !== 400) throw new Error(`likes: ${res.status}`);
    if (res.ok) {
      for (const [file, count] of Object.entries<number>((await res.json()).counts)) confirmed[file] = { count, at: Date.now() };
      counts = applyConfirmed(counts);
    }
    for (const [file, on] of Object.entries(batch)) {
      if (on) sent.add(file);
      else sent.delete(file);
    }
    retryMs = RETRY_MS.min;
    writeStorage();
    notify();
  } catch {
    wait = retryMs;
    retryMs = Math.min(RETRY_MS.max, retryMs * 2);
  }
  sending = false;
  if (unsent().length) sendIn(wait);
}

let started = false;
function start() {
  if (started) return;
  started = true;
  readStorage();
  visitor ||= nanoid();
  fetch("/api/likes")
    .then((res) => (res.ok ? res.json() : { counts: {} }))
    .catch(() => ({ counts: {} }))
    .then((data) => {
      counts = applyConfirmed(data.counts);
      notify();
      if (unsent().length) sendIn(SEND_AFTER_MS);
    });
  // Leaving the page: don't wait for the pause
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") send();
  });
  // Another tab
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    readStorage();
    if (counts) counts = applyConfirmed(counts);
    notify();
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (!started) {
    start();
    queueMicrotask(notify); // localStorage is read now, after hydration
  }
  return () => void listeners.delete(listener);
};

/** The server's total with this visitor's own unsent click already in it. */
function countOf(file: string) {
  const mine = Number(liked.has(file));
  return Math.max(mine, (counts?.[file] ?? 0) - Number(sent.has(file)) + mine);
}

export const likeKey = (url: string) => url.split("/").pop() ?? url;

export function useLike(file: string) {
  const isLiked = useSyncExternalStore(subscribe, () => liked.has(file), () => false);
  const count = useSyncExternalStore(subscribe, () => countOf(file), () => 0);
  const toggle = () => {
    if (liked.has(file)) liked.delete(file);
    else liked.add(file);
    writeStorage();
    notify();
    sendIn(SEND_AFTER_MS);
  };
  return { isLiked, count, toggle };
}
