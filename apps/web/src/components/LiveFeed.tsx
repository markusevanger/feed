"use client";

import PostFilterBadges from "@/components/PostFilterBadges";
import PostGlobe from "@/components/PostGlobe";
import { livePhase, type LivePhase } from "@/lib/live";
import { uiSound } from "@/lib/sounds";
import { track } from "@/lib/track";
import { ArrowDownUp, ArrowRight, ArrowLeft, Mail, RotateCw } from "lucide-react";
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

// :/ in the FIGlet font Ogre
const EMPTY = String.raw`
       __
 _    / /
(_)  / / 
 _  / /  
(_)/_/   `.slice(1);

// The newsletter sign-up (apps/mailer)
const MAILER = "https://epost.markusevanger.no/";

const UnreadDot = () => (
  <span className="block size-2 rounded-full bg-sky-400"><span className="sr-only">ulest</span></span>
);

const BUTTON = "inline-flex cursor-pointer items-center gap-2 py-2 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground";

/** `day`: its date where we were. `stay`: posts with the same one share an email. `places`: where we had been by then, the last one is where it's from. */
interface LiveItem {
  slug: string;
  title: string;
  date: string;
  day: string;
  stay: string;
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
    // Which way it goes: into an email, back to the inbox, or between days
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

// The posts in the emails this browser has opened, as a JSON list of slugs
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
const setRead = (slugs: string[], isRead: boolean) => {
  const others = parseRead(getRead()).filter((s) => !slugs.includes(s));
  read = JSON.stringify(isRead ? [...others, ...slugs] : others);
  try { localStorage.setItem(READ_KEY, read); } catch {}
  readListeners.forEach((notify) => notify());
};

/**
 * /live as an inbox: one email per stay in a city, and each day there is a follow-up in it.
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

  // One email per stay (a city we come back to gets two), its posts oldest first
  const emails: { stay: string; city: string; posts: LiveItem[] }[] = [];
  for (const post of posts) {
    const city = post.places[post.places.length - 1].name;
    const email = emails.find((e) => e.stay === post.stay);
    if (email) email.posts.unshift(post);
    else emails.push({ stay: post.stay, city, posts: [post] });
  }
  if (oldestFirst) emails.reverse();

  const slug = useSyncExternalStore(onHash, hashSlug, () => "");
  const email = emails.find((e) => e.posts.some((p) => p.slug === slug));
  const emailSlugs = email?.posts.map((p) => p.slug).join("\n");
  const readJson = useSyncExternalStore(onRead, getRead, () => null); // null: the server can't know
  const readSlugs = useMemo(() => readJson === null ? null : new Set(parseRead(readJson)), [readJson]);

  // Opening an email only changes the hash, which Umami doesn't count as a page view
  const openCity = email?.city;
  useEffect(() => {
    if (openCity) track("email-open", { city: openCity, slug });
  }, [slug, openCity]);

  const inboxScroll = useRef<number | null>(null);
  useEffect(() => {
    // Back in the inbox: where you left it
    if (!slug) {
      if (inboxScroll.current !== null) window.scrollTo({ top: inboxScroll.current, behavior: "instant" });
      return;
    }
    // Links to older posts (/#post-...) are redirected here from the front page: pass them on to the archive
    if (!emailSlugs) {
      window.location.replace(`/archive${window.location.hash}`);
      return;
    }
    // The first day starts at the top, a link to a later one goes to it
    if (emailSlugs.startsWith(slug + "\n") || emailSlugs === slug) window.scrollTo({ top: 0, behavior: "instant" });
    else document.getElementById(`post-${slug}`)?.scrollIntoView({ behavior: "instant" });
    setRead(emailSlugs.split("\n"), true);
  }, [slug, emailSlugs]);

  const phase = livePhase(new Date(now));

  const isUnread = ({ posts }: { posts: LiveItem[] }) => readSlugs !== null && posts.some((p) => !readSlugs.has(p.slug));
  const markUnread = ({ posts }: { posts: LiveItem[] }) => setRead(posts.map((p) => p.slug), false);

  if (email) {
    const { places } = email.posts[email.posts.length - 1];
    const days = email.posts.map((p) => ({ _id: p.slug, title: p.title, slug: p.slug }));
    return (
      <div className="pt-24 pb-24 xl:px-40 lg:pt-32">
        <div className="mb-6 flex items-center justify-between font-mono text-xs text-muted-foreground">
          <a href="#" className={BUTTON}>
            <ArrowLeft className="size-4" aria-hidden /> innboks
          </a>
          <button
            type="button"
            onClick={() => {
              track("email-unread", { city: email.city });
              markUnread(email);
              window.location.hash = "";
            }}
            className={BUTTON}
          >
            <Mail className="size-4" aria-hidden /> marker som ulest
          </button>
        </div>
        {/* Shared by all the days: who, where, and the days to pick from */}
        <header className="mb-20 grid grid-cols-[1fr_auto] items-center gap-x-6 gap-y-6 lg:mb-32 lg:gap-x-16">
          <div className="lg:self-end">
            <h1 className="mb-4 font-array text-4xl">{email.city}</h1>
            <dl className="grid grid-cols-[5.5rem_1fr] gap-y-1 font-mono text-xs [&>dt]:text-muted-foreground">
              <dt>Fra</dt><dd>Markus</dd>
              <dt>Til</dt><dd>deg</dd>
            </dl>
          </div>
          <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
            <PostGlobe key={email.posts[0].slug} place={places[places.length - 1]} trail={places.slice(0, -1)} />
          </div>
          {days.length > 1 && (
            <nav aria-label="Dager" className="col-span-2 lg:col-span-1 lg:self-start">
              {email.posts.map((p) => (
                <a
                  key={p.slug}
                  href={`#post-${p.slug}`}
                  onClick={(e) => {
                    // Scrolls within the email: the address stays, so back leads to the inbox
                    e.preventDefault();
                    uiSound("open");
                    track("post-jump", { slug: p.slug });
                    document.getElementById(`post-${p.slug}`)?.scrollIntoView({ behavior: "smooth" });
                  }}
                  className="group grid grid-cols-[5.5rem_1fr] items-baseline py-1.5"
                >
                  <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">{p.day}</span>
                  <span className="justify-self-start underline decoration-muted-foreground/60 underline-offset-4 transition-colors group-hover:decoration-foreground">{p.title}</span>
                </a>
              ))}
            </nav>
          )}
        </header>
        <div className="flex flex-col gap-24 lg:gap-40">{email.posts.map((p) => p.content)}</div>
        {days.length > 1 && (
          <>
            <PostFilterBadges posts={days} position="fixed" />
            <div className="mt-16 flex justify-center"><PostFilterBadges posts={days} position="footer" /></div>
          </>
        )}
      </div>
    );
  }

  const unreadCount = emails.filter(isUnread).length;
  // In the empty inbox, or under the list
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
              onClick={() => { uiSound("toggle"); track("inbox-sort", { order: oldestFirst ? "newest" : "oldest" }); setOldestFirst((v) => !v); }}
              className={BUTTON}
            >
              <ArrowDownUp className="size-4" aria-hidden /> {oldestFirst ? "eldste først" : "nyeste først"}
            </button>
          )}
        </div>
      </div>
      {emails.length ? (
        <ul className="-mx-3 divide-y border-y">
          {emails.map((email) => {
            const { city, posts } = email;
            const latest = posts[posts.length - 1];
            const unread = isUnread(email);
            return (
              <li key={posts[0].slug} className="relative">
                <a
                  href={`#post-${posts[0].slug}`}
                  onClick={() => { inboxScroll.current = window.scrollY; }}
                  className={`grid grid-cols-[1rem_1fr_auto] items-baseline gap-x-3 px-3 py-3 transition-colors hover:bg-muted/60 active:bg-muted lg:grid-cols-[1rem_10rem_1fr_auto] ${unread ? "" : "text-muted-foreground"}`}
                >
                  <span className="self-center">{unread && <UnreadDot />}</span>
                  <span className={unread ? "font-semibold" : ""}>{city}</span>
                  <span className="flex min-w-0 items-baseline gap-3 max-lg:col-start-2 max-lg:row-start-2">
                    <span className="truncate">{latest.title}</span>
                    {posts.length > 1 && <span className="shrink-0 font-mono text-xs text-muted-foreground">+{posts.length - 1} til</span>}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">{latest.day}</span>
                </a>
                {readSlugs && !unread && (
                  <button
                    type="button"
                    title="Marker som ulest"
                    aria-label={`Marker ${city} som ulest`}
                    onClick={() => { uiSound("toggle"); track("email-unread", { city }); markUnread(email); }}
                    className="absolute top-1 left-0 cursor-pointer p-3 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Mail className="size-4" aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="-mx-3 flex flex-col items-center gap-10 border-y px-3 py-20">
          <pre role="img" aria-label="Ingen poster ennå" className="font-mono text-xs leading-[1.2] select-none">{EMPTY}</pre>
          {reminder}
        </div>
      )}
      {emails.length > 0 && <div className="mt-16">{reminder}</div>}
    </div>
  );
}
