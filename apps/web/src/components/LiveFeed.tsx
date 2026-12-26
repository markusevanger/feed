"use client";

import PostGlobe from "@/components/PostGlobe";
import { livePhase, type LivePhase } from "@/lib/live";
import { uiSound } from "@/lib/sounds";
import { track } from "@/lib/track";
import { ArrowDownUp, ArrowRight, ArrowLeft, Mail, RotateCw } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { flushSync } from "react-dom";

const MINUTE = 60e3;
const everyMinute = (onTick: () => void) => {
  const id = setInterval(onTick, MINUTE);
  return () => clearInterval(id);
};
/** `?at=<ISO date>` pretends it's that moment. */
const pretendNow = () => Date.parse(new URLSearchParams(window.location.search).get("at") ?? "") || null;

// The welcome email, always the first one in the inbox: day -1, shown in runes
const WELCOME = "velkommen";

// The enchanting table's alphabet (Standard Galactic), as close as Unicode gets
const RUNES = [..."ᔑʖᓵ↸ᒷ⎓⊣⍑╎⋮ꖌꖎᒲリ∷ᓭ⚍⍊∴⨅"];
function Runes() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // One of them changes at a time. Straight to the DOM: nothing else has to render
    const id = setInterval(() => {
      const cells = ref.current?.children;
      if (cells) cells[Math.floor(Math.random() * cells.length)].textContent = RUNES[Math.floor(Math.random() * RUNES.length)];
    }, 70);
    return () => clearInterval(id);
  }, []);
  return (
    <span ref={ref} aria-hidden className="inline-flex font-sans font-normal text-sky-400">
      {RUNES.slice(0, 3).map((rune) => <span key={rune} className="inline-block h-[1lh] w-[1em] overflow-hidden text-center">{rune}</span>)}
    </span>
  );
}
const Day = ({ day }: { day: number }) => day < 0 ? <span className="inline-flex gap-[0.3em]">Dag <Runes /></span> : `Dag ${day}`;

// The newsletter sign-up (apps/mailer)
const MAILER = "https://epost.markusevanger.no/";

const UnreadDot = () => (
  <span className="block size-2 rounded-full bg-sky-400"><span className="sr-only">ulest</span></span>
);

const BUTTON = "inline-flex cursor-pointer items-center gap-2 py-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground";

/** `day`: counted from the day we left, which is 0. The welcome email is -1. `places`: where we had been by then, the last one is where it's from. */
interface LiveItem {
  slug: string;
  title: string;
  date: string;
  day: number;
  places: { name: string; lat: number; lon: number }[];
  content: ReactNode;
}

// The open post is in the address (#post-<slug>), so back, reload and shared links just work
const readHash = () => {
  const raw = window.location.hash.match(/^#post-(.+)/)?.[1] ?? "";
  try { return decodeURIComponent(raw); } catch { return raw; } // a cut-off link
};
// What's on screen. Follows the address only inside the transition: Next re-renders on back before
// that, and reading the address directly would swap the page before the old one is captured
let shown: string | null = null;
const hashSlug = () => (shown ??= readHash());
const onHash = (onShown: () => void) => {
  const notify = () => {
    shown = readHash();
    onShown();
  };
  let animated = false; // a swipe back on a phone is already animated by the browser
  const onPop = (e: PopStateEvent) => { animated = e.hasUAVisualTransition; };
  const onChange = (e: HashChangeEvent) => {
    // Which way it goes: into an email, back to the inbox, or between two
    const [from, to] = [e.oldURL, e.newURL].map((url) => url.includes("#post-"));
    uiSound(to ? "open" : "back");
    const skip = animated || !document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches;
    animated = false;
    if (skip) return notify();
    // Zooms (globals.css) from the row that was opened, and back to it: the inbox returns to the same scroll position
    const row = [...document.querySelectorAll<HTMLAnchorElement>("main li a")].find((a) => a.href === e.newURL)?.getBoundingClientRect();
    if (row) document.documentElement.style.setProperty("--nav-y", `${row.top + row.height / 2}px`);
    document.documentElement.dataset.nav = from === to ? "day" : to ? "open" : "back";
    document.startViewTransition(() => flushSync(notify)).ready.catch(() => {}); // cut short by the next one
  };
  window.addEventListener("popstate", onPop);
  window.addEventListener("hashchange", onChange);
  return () => {
    shown = null;
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("hashchange", onChange);
  };
};

// The posts this browser has opened, as a JSON list of slugs
const READ_KEY = "live-read";
let read = "[]"; // stands in where localStorage is blocked
const readListeners = new Set<() => void>();
const onRead = (notify: () => void) => {
  readListeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    readListeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
};
const getRead = () => {
  try { return localStorage.getItem(READ_KEY) ?? read; } catch { return read; }
};
const parseRead = (json: string): string[] => {
  try {
    const slugs = JSON.parse(json);
    return Array.isArray(slugs) ? slugs : [];
  } catch { return []; }
};
const setRead = (slug: string, isRead: boolean) => {
  const others = parseRead(getRead()).filter((s) => s !== slug);
  read = JSON.stringify(isRead ? [...others, slug] : others);
  try { localStorage.setItem(READ_KEY, read); } catch {}
  readListeners.forEach((notify) => notify());
};

/**
 * /live as an inbox: each post is an email.
 * `items` come newest first. `renderedAt` is the server's clock, used until the browser's takes over.
 * `demoAt` (local dev with demo posts) sets the clock when there is no `?at=`. On a pretend clock, later posts are left out.
 */
export default function LiveFeed({ items, intro, renderedAt, demoAt }: {
  items: LiveItem[];
  intro: Record<LivePhase, ReactNode>;
  renderedAt: number;
  demoAt: number | null;
}) {
  const now = useSyncExternalStore(
    everyMinute,
    () => pretendNow() ?? demoAt ?? Math.floor(Date.now() / MINUTE) * MINUTE,
    () => demoAt ?? renderedAt
  );
  const pretending = useSyncExternalStore(everyMinute, () => pretendNow() !== null, () => false);
  // The tab title types itself out like on the front page (IntroAnimation), without the intro on screen
  useEffect(() => {
    let length = 0;
    let timer = setTimeout(function type() {
      document.title = `(live)${"feed".slice(0, length)}_`;
      if (length++ < 4) timer = setTimeout(type, length === 1 ? 1000 : 100);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const [oldestFirst, setOldestFirst] = useState(true);
  const router = useRouter();
  const [refreshing, refresh] = useTransition();

  const posts = useMemo(
    () => demoAt !== null || pretending ? items.filter((i) => Date.parse(i.date) <= now) : items,
    [items, demoAt, pretending, now]
  );

  const phase = livePhase(new Date(now));
  const welcome: LiveItem = { slug: WELCOME, title: "Velkommen!", date: "", day: -1, places: [], content: null };
  const emails = oldestFirst ? [welcome, ...posts.toReversed()] : [...posts, welcome];

  const slug = useSyncExternalStore(onHash, hashSlug, () => "");
  const email = emails.find((e) => e.slug === slug);
  const found = !!email;
  const readJson = useSyncExternalStore(onRead, getRead, () => null); // null: the server can't know
  const readSlugs = useMemo(() => readJson === null ? null : new Set(parseRead(readJson)), [readJson]);

  // Opening an email only changes the hash, which Umami doesn't count as a page view
  useEffect(() => {
    if (found) track("email-open", { slug });
  }, [slug, found]);

  // The rows slide from where they were to their new places
  const list = useRef<HTMLUListElement>(null);
  const reorder = () => {
    const rows = [...(list.current?.children ?? [])];
    const before = rows.map((row) => row.getBoundingClientRect().top);
    flushSync(() => setOldestFirst((v) => !v));
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    rows.forEach((row, i) => {
      const moved = before[i] - row.getBoundingClientRect().top;
      row.animate({ transform: [`translateY(${moved}px)`, "none"] }, { duration: 450, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    });
  };

  const inboxScroll = useRef<number | null>(null);
  useEffect(() => {
    // Back in the inbox: where you left it
    if (!slug) {
      if (inboxScroll.current !== null) window.scrollTo({ top: inboxScroll.current, behavior: "instant" });
      return;
    }
    // Links to older posts (/#post-...) are redirected here from the front page: pass them on to the archive
    if (!found) {
      window.location.replace(`/archive${window.location.hash}`);
      return;
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    setRead(slug, true);
  }, [slug, found]);

  const cityOf = ({ places }: LiveItem) => places.at(-1)?.name;
  const isUnread = ({ slug }: LiveItem) => readSlugs !== null && !readSlugs.has(slug);

  // Under the list, and in the welcome email
  const reminder = (
    <form action={MAILER} method="post" onSubmit={() => track("newsletter-signup")} className="flex w-full max-w-xs items-center border-b font-mono transition-colors focus-within:border-foreground">
      <input
        type="email"
        name="email"
        required
        autoComplete="email"
        aria-label="Få varsel på e-post"
        placeholder="Få varsel på e-post"
        className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-xs placeholder:text-muted-foreground"
      />
      <button type="submit" title="Få varsel" aria-label="Få varsel" className="-mr-3 cursor-pointer p-3 text-muted-foreground transition-colors hover:text-foreground">
        <ArrowRight className="size-4" aria-hidden />
      </button>
    </form>
  );

  if (email) {
    const { places } = email;
    return (
      <div className="pt-24 pb-24 xl:px-40 lg:pt-32">
        <div className="mb-6 flex items-center justify-between font-mono text-xs text-muted-foreground">
          <a href="#" className={BUTTON}>
            <ArrowLeft className="size-4" aria-hidden /> innboks
          </a>
          <button
            type="button"
            onClick={() => {
              track("email-unread", { slug });
              setRead(slug, false);
              window.location.hash = "";
            }}
            className={BUTTON}
          >
            <Mail className="size-4" aria-hidden /> marker som ulest
          </button>
        </div>
        <header className="mb-20 grid grid-cols-[1fr_auto] items-center gap-x-6 lg:mb-32 lg:gap-x-16">
          <div>
            <h1 className="font-array text-4xl"><Day day={email.day} /></h1>
            {places.length > 0 && <p className="mt-2 font-mono text-xs text-muted-foreground">{cityOf(email)}</p>}
          </div>
          {places.length > 0 && <PostGlobe key={slug} place={places[places.length - 1]} trail={places.slice(0, -1)} />}
        </header>
        {slug === WELCOME ? (
          <>
            <h2 className="mb-6 font-array text-2xl">{email.title}</h2>
            <p className="mb-4 max-w-xl leading-relaxed">
              Dette er bare en enkel bildeblogg fra turen til meg (og Noah!). Det er litt som en innboks, så her er det bare å sjekke innom daglig (så lenge alt går fint) eller legge inn e-posten din under for å bli varslet ved ny e-post.
            </p>
            <p className="mb-8">Hilsen Markus & Noah</p>
            <Image src="/velkommen.jpg" alt="Markus og Noah i et stort, hvitt skjell ved sjøen" width={1084} height={724} sizes="(min-width: 640px) 36rem, 100vw" className="mb-12 w-full max-w-xl rounded-lg" />
            {reminder}
          </>
        ) : email.content}
      </div>
    );
  }

  const unreadCount = emails.filter(isUnread).length;
  return (
    <div className="pt-32 pb-24 xl:px-40 lg:pt-52">
      {intro[phase]}
      <div className="mb-4 flex items-center justify-between text-muted-foreground">
        <h2 className="font-array text-xl text-foreground">
          Innboks{unreadCount > 0 && <span className="ml-2 font-mono text-xs text-muted-foreground">{unreadCount} {unreadCount === 1 ? "ulest" : "uleste"}</span>}
        </h2>
        <div className="flex items-center gap-4">
          <button
            type="button"
            title="Se etter nye poster"
            aria-label="Se etter nye poster"
            aria-busy={refreshing}
            onClick={(e) => {
              uiSound("toggle");
              track("inbox-refresh");
              // A full turn even when it's done at once, and on until it is
              if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
                e.currentTarget.firstElementChild?.animate({ rotate: ["0deg", "360deg"] }, { duration: 600, easing: "ease-in-out" });
              refresh(() => router.refresh());
            }}
            className={`${BUTTON} -m-2 p-2`}
          >
            <RotateCw className={`size-4 ${refreshing ? "motion-safe:animate-spin" : ""}`} aria-hidden />
          </button>
          {emails.length > 1 && (
            <button
              type="button"
              aria-label={`Sortering: ${oldestFirst ? "eldste" : "nyeste"} først. Bytt rekkefølge`}
              onClick={() => { uiSound("toggle"); track("inbox-sort", { order: oldestFirst ? "newest" : "oldest" }); reorder(); }}
              className={BUTTON}
            >
              <ArrowDownUp className="size-4" aria-hidden /> {oldestFirst ? "eldste først" : "nyeste først"}
            </button>
          )}
        </div>
      </div>
      <ul ref={list} className="-mx-3 divide-y border-y">
        {emails.map((email) => {
          const unread = isUnread(email);
          return (
            <li key={email.slug} className="relative">
              <a
                href={`#post-${email.slug}`}
                onClick={() => { inboxScroll.current = window.scrollY; }}
                className={`grid grid-cols-[1rem_1fr_auto] items-baseline gap-x-3 px-3 py-3 transition-colors hover:bg-muted/60 active:bg-muted lg:grid-cols-[1rem_5rem_1fr_auto] ${unread ? "" : "text-muted-foreground"}`}
              >
                <span className="self-center">{unread && <UnreadDot />}</span>
                <span className={unread ? "font-semibold" : ""}><Day day={email.day} /></span>
                <span className="truncate max-lg:col-start-2 max-lg:row-start-2">{email.title}</span>
                <span className="font-mono text-xs text-muted-foreground">{cityOf(email)}</span>
              </a>
              {readSlugs && !unread && (
                <button
                  type="button"
                  title="Marker som ulest"
                  aria-label={`Marker ${email.title} som ulest`}
                  onClick={() => { uiSound("toggle"); track("email-unread", { slug: email.slug }); setRead(email.slug, false); }}
                  className="absolute top-1 left-0 cursor-pointer p-3 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Mail className="size-4" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-16">{reminder}</div>
    </div>
  );
}
