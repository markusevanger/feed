import type { MetadataRoute } from "next";
import { LIVE_END } from "@/lib/live";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://feed.markusevanger.no";

export const revalidate = 3600;

export default function sitemap(): MetadataRoute.Sitemap {
  // `/` redirects to /live until the trip ends; the feed itself is at /archive meanwhile
  const paths = new Date() < LIVE_END ? ["/live", "/archive"] : ["", "/live"];
  return paths.map((path) => ({
    url: `${SITE_URL}${path}`,
    lastModified: new Date(),
    changeFrequency: "daily",
    priority: 1,
  }));
}
