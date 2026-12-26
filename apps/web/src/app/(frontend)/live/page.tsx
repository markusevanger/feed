import { FeedContainer } from "@/components/FeedContainer";
import FeedPost, { POST_PROJECTION, type PostWithMedia } from "@/components/FeedPost";
import Header from "@/components/Header";
import LiveFeed from "@/components/LiveFeed";
import { LIVE_END, LIVE_START } from "@/lib/live";
import { getTrip, type Trip } from "@/lib/trip";
import { client } from "@/sanity/lib/client";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { metadata as feed } from "../page";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://feed.markusevanger.no";

const TITLE = "(live)Feed";
const DESCRIPTION = "Live from the trip, one post a day";

// Links to the front page land here during the trip, so the share card is the same
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { ...feed.openGraph, title: TITLE, description: DESCRIPTION, url: `${SITE_URL}/live` },
  twitter: { ...feed.twitter, title: TITLE, description: DESCRIPTION },
  alternates: { canonical: `${SITE_URL}/live` },
};

// Revalidated with / by the Sanity webhook; hourly too, so the served intro and status follow the calendar
export const revalidate = 3600;

const LIVE_QUERY = `*[_type == "post" && _createdAt >= $start && _createdAt < $end] | order(_createdAt desc) ${POST_PROJECTION}`;

const DEMO_AT = Date.parse("2026-12-30T20:00:00Z"); // the first evening: one demo post is out. ?at=2027-01-28T14:30:00Z: all

/**
 * Local dev only, while there are no trip posts yet: one post a day, in the evening,
 * shown up to the clock (DEMO_AT, or ?at=), with the media of the latest real posts. Nothing is written to Sanity.
 */
async function demoPosts(trip: Trip): Promise<PostWithMedia[]> {
  const recent = await client.fetch<PostWithMedia[]>(
    `*[_type == "post" && count(media) > 0] | order(_createdAt desc)[0...${trip.stops.length}] ${POST_PROJECTION}`
  );
  if (!recent.length) return [];
  // The departure day too: 30 posts, as many as the trip can give
  const days = [{ stop: trip.stops[0], date: "2026-12-30" }, ...trip.stops.flatMap((stop) => {
    const dates: string[] = [];
    for (let t = Date.parse(stop.arrive); t < Date.parse(stop.depart); t += 86400e3)
      dates.push(new Date(t).toISOString().slice(0, 10));
    return dates.map((date) => ({ stop, date }));
  })];
  return days.map(({ stop, date }, i) => {
    const post = recent[i % recent.length];
    return {
      ...post,
      _id: `demo-${i}`,
      slug: { _type: "slug" as const, current: `demo-${i}` },
      _createdAt: `${date}T14:00:00Z`,
      title: trip.demoTitles[i],
      media: (post.media ?? []).slice(0, 5).map((m) =>
        m.location ? { ...m, location: { ...m.location, lat: stop.lat, lon: stop.lon } } : m
      ),
    };
  }).reverse();
}

export default async function LivePage() {
  let posts = await client.fetch<PostWithMedia[]>(LIVE_QUERY, {
    start: LIVE_START.toISOString(),
    end: LIVE_END.toISOString(),
  });
  const trip = await getTrip();
  if (!trip) notFound();
  const demo = !posts.length && process.env.NODE_ENV === "development";
  if (demo) posts = await demoPosts(trip);

  // Same link rule as the person tags on posts: website first, then Instagram
  const noah = await client.fetch<{ instagram: string | null; website: string | null } | null>(
    `*[_id == "person-noahnikolaj"][0]{ instagram, website }`
  );
  const noahHref = noah?.website ?? `https://www.instagram.com/${noah?.instagram ?? "noahnikolaj"}/`;

  const items = posts.flatMap((post) => {
    if (!post.slug?.current) return [];
    const date = new Date(post._createdAt);
    return [{
      slug: post.slug.current,
      title: post.title ?? "",
      date: post._createdAt,
      day: trip.dateLabel(date),
      ...trip.stayOf(date, post.city),
      content: <FeedPost key={post._id} post={post} meta={trip.dateLabel(date)} />,
    }];
  });

  const link = "underline underline-offset-4 hover:text-foreground transition-colors";
  const noahLink = <a href={noahHref} data-umami-event="person-link" data-umami-event-person="@noahnikolaj" target="_blank" rel="noopener noreferrer" className={link}>@noahnikolaj</a>;
  const archive = <>Er du på jakt etter tidligere poster, kan du se de <Link href="/archive" className={link}>her</Link>.</>;
  const introClass = "max-w-3xl font-array text-xl lg:text-2xl leading-relaxed mb-12 lg:mb-16";

  return (
    <div>
      <Header />
      <main className="container mx-auto min-h-screen px-4 sm:px-6">
        <FeedContainer>
          <LiveFeed
            items={items}
            renderedAt={new Date().getTime()}
            demoAt={demo ? DEMO_AT : null}
            intro={{
              before: (
                <p className={introClass}>
                  Heisann! Jeg og {noahLink} skal snart på reise gjennom Kina (+ litt til solo!), her kan du følge med på (forhåpentligvis) daglige oppdateringer{"\u00a0"}🌏 {archive}
                </p>
              ),
              during: (
                <p className={introClass}>
                  Heisann! Jeg og {noahLink} er på reise gjennom Kina (+ litt til solo!), her kan du følge med på (forhåpentligvis) daglige oppdateringer{"\u00a0"}🌏 {archive}
                </p>
              ),
              after: (
                <p className={introClass}>
                  Heisann! Jeg og {noahLink} har vært på reise gjennom Kina (+ litt til solo!), her er alle postene fra turen{"\u00a0"}🌏 {archive}
                </p>
              ),
            }}
          />
        </FeedContainer>
      </main>
    </div>
  );
}
