import type { Metadata } from "next";
import { LIVE_END } from "@/lib/live";
import { metadata as feed } from "../page";

// The regular feed, reachable while `/` redirects to /live (linked from the /live intro)
export { default } from "../page";

// Revalidated with / by the Sanity webhook; hourly too, so the canonical moves back to / after the trip
export const revalidate = 3600;

export function generateMetadata(): Metadata {
  if (new Date() >= LIVE_END) return feed;
  const url = `${feed.alternates?.canonical}/archive`;
  return { ...feed, alternates: { canonical: url }, openGraph: { ...feed.openGraph, url } };
}
