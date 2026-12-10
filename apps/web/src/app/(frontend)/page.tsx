import FeedMedia from "@/components/FeedMedia";
import { FeedContainer } from "@/components/FeedContainer";
import HeroSection from "@/components/HeroSection";

import Header from "@/components/Header";
import HeroGlobe from "@/components/HeroGlobe";
import { HeroGlobeProvider } from "@/contexts/HeroGlobeContext";
import IntroAnimation from "@/components/IntroAnimation";
import MobiusStripLogo from "@/components/MobiusStripLogo";
import PostFilterBadges from "@/components/PostFilterBadges";
import { organicLayout } from "@/lib/grid-layout";
import { client } from "@/sanity/lib/client";
import { isSameDay } from "date-fns";
import Link from "next/link";
import Script from "next/script";
import type { Metadata } from "next";
import type { Person, Post, SelfHostedMedia } from "../../../sanity.types";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://feed.markusevanger.no";

export const metadata: Metadata = {
  title: "Feed | Markus Evanger",
  description: "A curated feed of images and videos by Markus Evanger",
  openGraph: {
    title: "Feed | Markus Evanger",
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
    title: "Feed | Markus Evanger",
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

// Extend types with _key from array items
type PostMediaItem = { _key: string } & SelfHostedMedia;

interface PostWithMedia extends Omit<Post, 'media' | 'people'> {
  media: PostMediaItem[] | null;
  people: Pick<Person, '_id' | 'name' | 'instagram' | 'website'>[] | null;
}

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
        const postUrl = `${SITE_URL}/#post-${post.slug?.current}`;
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

const POST_QUERY = `*[_type == "post"] | order(_createdAt desc) {
  _id,
  _type,
  _createdAt,
  _updatedAt,
  _rev,
  title,
  slug,
  people[]->{ _id, name, instagram, website },
  media[]{
    _key,
    _type,
    mediaType,
    url,
    width,
    height,
    aspectRatio,
    lqip,
    alt,
    exif,
    location,
    mimeType,
    orientation
  }
}`;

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

      <main className="relative z-0 container mx-auto px-4 sm:px-6 mt-20 mb-10 min-h-screen">

        <PostFilterBadges posts={posts.map((p) => ({ _id: p._id, title: p.title, slug: p.slug?.current ?? null }))} position="fixed" globeLocations={globeLocations} />

        <FeedContainer>
          <div className="flex flex-col gap-40 lg:px-40">
            {posts && posts.length > 0 ? (
              posts.map((post) => (
                <div key={post._id} id={`post-${post.slug?.current}`} className="scroll-mt-4">
                  <div className="flex justify-between border-b border-border mb-2 pb-1 font-array">
                    <h2 className="text-2xl">{post.title}</h2>
                    <div className="flex items-center gap-1">
                      {isSameDay(new Date(post._createdAt), new Date()) &&
                        <span className="relative flex items-center justify-center size-2">
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-300 opacity-75"></span>
                          <span className="relative inline-flex size-2 rounded-full bg-sky-400"></span>
                        </span>}
                      <p className="text-xs text-accent-foreground font-mono ">posted @ {new Date(post._createdAt).toLocaleDateString()}</p>
                    </div>
                  </div>
                  {(() => {
                    // Only media that renders (FeedMedia skips items without a url), or the layouts get holes
                    const media = (post.media ?? []).filter((m) => m.url);
                    if (!media.length) {
                      return <p className="text-muted-foreground font-mono text-center py-8">no media :(</p>;
                    }
                    // Seed from the post id, so publishing a new post doesn't reshuffle the others
                    const seed = [...post._id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1000, 0);
                    const people = (post.people ?? []).filter(Boolean).map((person) => ({
                      ...person,
                      label: person.instagram ? `@${person.instagram}` : person.name,
                      href: person.website ?? (person.instagram ? `https://www.instagram.com/${person.instagram}/` : null),
                    }));
                    const organic = organicLayout(media, seed, people.map((person) => person.label.length));
                    // Mobile has no free spots: tag k sits in the column after media item tagAfter[k]
                    const tagAfter = people.map((_, k) => Math.floor(((k + 0.5) * media.length) / people.length));
                    return (
                      <div
                        className="feed-media py-4"
                        style={{ "--oh": organic.height } as React.CSSProperties}
                      >
                        {media.map((m, i) => [
                          <FeedMedia key={m._key} media={m} style={organic.styles[i]} />,
                          ...people.map((person, k) =>
                            tagAfter[k] !== i ? null : person.href ? (
                              <a
                                key={person._id}
                                href={person.href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="feed-tag font-mono text-xs text-muted-foreground hover:text-foreground transition-colors"
                                style={organic.tags[k]}
                              >
                                {person.label}
                              </a>
                            ) : (
                              <span key={person._id} className="feed-tag font-mono text-xs text-muted-foreground" style={organic.tags[k]}>
                                {person.label}
                              </span>
                            )
                          ),
                        ])}
                      </div>
                    );
                  })()}
                </div>
              ))
            ) : (
              <div className="flex justify-center items-center py-20">
                <p className="text-muted-foreground font-mono">no items :(</p>
              </div>
            )}
          </div>
        </FeedContainer>
      </main>
      <footer className="flex flex-col items-center gap-4 py-10 pb-10">
        <PostFilterBadges posts={posts.map((p) => ({ _id: p._id, title: p.title, slug: p.slug?.current ?? null }))} position="footer" />
        <MobiusStripLogo className="h-16 w-auto" />
        <div className="text-sm px-4 py-1 bg-muted rounded-full opacity-60 hover:opacity-100 transition-opacity">
          <p>
            development and travels by <Link className="underline" href="https://markusevanger.no">markusevanger.no</Link>
          </p>
        </div>
      </footer>
      </HeroGlobeProvider>
    </IntroAnimation>
    </>
  );
}
