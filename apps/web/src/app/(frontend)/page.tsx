import FeedPost, { POST_DATE, POST_PROJECTION, type PostWithMedia } from "@/components/FeedPost";
import { FeedContainer } from "@/components/FeedContainer";
import HeroSection from "@/components/HeroSection";

import Header from "@/components/Header";
import HeroGlobe from "@/components/HeroGlobe";
import { HeroGlobeProvider } from "@/contexts/HeroGlobeContext";
import IntroAnimation from "@/components/IntroAnimation";
import MobiusStripLogo from "@/components/MobiusStripLogo";
import PostFilterBadges from "@/components/PostFilterBadges";
import { client } from "@/sanity/lib/client";
import Link from "next/link";
import Script from "next/script";
import type { Metadata } from "next";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://feed.markusevanger.no";

export const metadata: Metadata = {
  title: "Feed",
  description: "A curated feed of images and videos by Markus Evanger",
  openGraph: {
    title: "Feed",
    description: "A curated feed of images and videos by Markus Evanger",
    url: SITE_URL,
    siteName: "Feed",
    type: "website",
    locale: "no_NO",
    images: [
      {
        // Animated where the platform plays GIFs (Slack, Discord); others show the first frame
        url: `${SITE_URL}/feed-share.gif`,
        width: 600,
        height: 315,
        type: "image/gif",
        alt: "Feed - A curated feed of images and videos by Markus Evanger",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Feed",
    description: "A curated feed of images and videos by Markus Evanger",
    images: [`${SITE_URL}/feed-share.jpg`],
  },
  alternates: {
    canonical: SITE_URL,
  },
  authors: [{ name: "Markus Evanger", url: "https://markusevanger.no" }],
};

// Tag for on-demand revalidation via webhook
export const revalidate = false; // Only revalidate when triggered

function generateJsonLd(posts: PostWithMedia[]) {
  const websiteSchema = {
    "@type": "WebSite",
    "@id": `${SITE_URL}/#website`,
    url: SITE_URL,
    name: "Feed",
    description: "A curated feed of images and videos by Markus Evanger",
    publisher: {
      "@id": `${SITE_URL}/#person`,
    },
  };

  const personSchema = {
    "@type": "Person",
    "@id": `${SITE_URL}/#person`,
    name: "Markus Evanger",
    url: "https://markusevanger.no",
  };

  const collectionSchema = {
    "@type": "CollectionPage",
    "@id": `${SITE_URL}/#collection`,
    url: SITE_URL,
    name: "Feed",
    description: "A curated feed of images and videos",
    isPartOf: { "@id": `${SITE_URL}/#website` },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: posts.length,
      itemListElement: posts.map((post, index) => {
        const postUrl = `${SITE_URL}/archive#post-${post.slug?.current}`;
        const images = post.media?.filter((m) => m.mediaType === "image") || [];
        const firstImage = images[0];

        return {
          "@type": "ListItem",
          position: index + 1,
          item: {
            "@type": "BlogPosting",
            "@id": postUrl,
            headline: post.title,
            url: postUrl,
            datePublished: post._createdAt,
            dateModified: post._updatedAt,
            author: { "@id": `${SITE_URL}/#person` },
            publisher: { "@id": `${SITE_URL}/#person` },
            isPartOf: { "@id": `${SITE_URL}/#website` },
            ...(firstImage && {
              image: images.map((img) => ({
                "@type": "ImageObject",
                url: img.url,
                width: img.width,
                height: img.height,
                ...(img.alt && { caption: img.alt }),
                ...(img.exif?.dateTime && { dateCreated: img.exif.dateTime }),
                ...(img.location && {
                  contentLocation: {
                    "@type": "Place",
                    geo: {
                      "@type": "GeoCoordinates",
                      latitude: img.location.lat,
                      longitude: img.location.lon,
                    },
                  },
                }),
              })),
              thumbnailUrl: firstImage.url,
            }),
          },
        };
      }),
    },
  };

  return {
    "@context": "https://schema.org",
    "@graph": [websiteSchema, personSchema, collectionSchema],
  };
}

const FRONTPAGE_QUERY = `*[_type == "frontpage" && _id == "frontpage"][0]{
  heroContent
}`;

const POST_QUERY = `*[_type == "post"] | order(${POST_DATE} desc) ${POST_PROJECTION}`;

function extractGlobeLocations(posts: PostWithMedia[]) {
  const locations: { lat: number; lon: number; label: string; postSlug: string; postTitle: string; count: number }[] = [];

  // One marker per post: its first media with a location
  for (const post of posts) {
    // != null, not truthiness: 0 is a real latitude/longitude
    const media = post.media?.find((m) => m.location?.lat != null && m.location?.lon != null);
    if (media?.location?.lat == null || media.location.lon == null) continue;
    locations.push({
      lat: media.location.lat,
      lon: media.location.lon,
      label: post.title ?? "",
      postSlug: post.slug?.current ?? "",
      postTitle: post.title ?? "",
      count: 1,
    });
  }

  return locations;
}

export default async function Page() {
  const [posts, frontpage] = await Promise.all([
    client.fetch<PostWithMedia[]>(POST_QUERY),
    client.fetch<{ heroContent?: unknown[] } | null>(FRONTPAGE_QUERY),
  ]);
  const jsonLd = generateJsonLd(posts);
  const globeLocations = extractGlobeLocations(posts);

  return (
    <>
      <Script
        id="json-ld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        strategy="afterInteractive"
      />
      <IntroAnimation>
      <HeroGlobeProvider>
      <Header />

      {/* Hero globe showing all post locations */}
      {globeLocations.length > 0 && (
        <HeroGlobe allLocations={globeLocations} />
      )}

      <HeroSection
        heroContent={frontpage?.heroContent}
        posts={posts.map((p) => ({ _id: p._id, title: p.title, slug: p.slug?.current ?? null }))}
      />

      <main className="relative z-0 container mx-auto px-4 sm:px-6 mt-20 lg:mt-48 mb-32 min-h-screen">

        <PostFilterBadges posts={posts.map((p) => ({ _id: p._id, title: p.title, slug: p.slug?.current ?? null }))} position="fixed" globeLocations={globeLocations} />

        <FeedContainer>
          <div className="flex flex-col gap-32 lg:gap-64 xl:px-40">
            {posts && posts.length > 0 ? (
              posts.map((post) => <FeedPost key={post._id} post={post} />)
            ) : (
              <div className="flex justify-center items-center py-20">
                <p className="text-muted-foreground font-mono">no items :(</p>
              </div>
            )}
          </div>
        </FeedContainer>
      </main>
      <footer className="flex flex-col items-center gap-10 py-24">
        <PostFilterBadges posts={posts.map((p) => ({ _id: p._id, title: p.title, slug: p.slug?.current ?? null }))} position="footer" />
        <MobiusStripLogo className="h-16 w-auto" />
        <div className="text-sm px-4 py-1 bg-muted rounded-full opacity-60 hover:opacity-100 transition-opacity">
          <p>
            development and travels by <Link className="underline" href="https://markusevanger.no" data-umami-event="outbound-link" data-umami-event-url="https://markusevanger.no">markusevanger.no</Link>
          </p>
        </div>
      </footer>
      </HeroGlobeProvider>
    </IntroAnimation>
    </>
  );
}
