import type { Metadata } from "next";
import Link from "next/link";
import { LIVE_END } from "@/lib/live";
import Feed, { metadata as feed } from "../page";

// The regular feed, reachable while `/` redirects to /live (linked from the /live intro)
export default function Archive() {
  if (new Date() >= LIVE_END) return <Feed />;
  return (
    <>
      <Link
        href="/live"
        data-umami-event="live-banner"
        className="flex h-11 items-center justify-center gap-2 bg-foreground text-sm font-medium text-background outline-offset-[-4px] hover:underline focus-visible:outline-2 focus-visible:outline-background"
      >
        Ser du etter live? <span aria-hidden>→</span>
      </Link>
      <Feed />
    </>
  );
}

// Revalidated with / by the Sanity webhook; hourly too, so the canonical moves back to / after the trip
export const revalidate = 3600;

export function generateMetadata(): Metadata {
  if (new Date() >= LIVE_END) return feed;
  const url = `${feed.alternates?.canonical}/archive`;
  return { ...feed, alternates: { canonical: url }, openGraph: { ...feed.openGraph, url } };
}
