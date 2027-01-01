import FeedMedia from "@/components/FeedMedia";
import { organicLayout } from "@/lib/grid-layout";
import { isSameDay } from "date-fns";
import type { Person, Post, SelfHostedMedia } from "../../sanity.types";

// Extend types with _key from array items
type PostMediaItem = { _key: string } & SelfHostedMedia;

export interface PostWithMedia extends Omit<Post, "media" | "people"> {
  media: PostMediaItem[] | null;
  people: Pick<Person, "_id" | "name" | "instagram" | "website">[] | null;
}

/** When a post is from: `date` if set, else when it was created. `_createdAt` can't be changed on an existing post. */
export const POST_DATE = "coalesce(date, _createdAt)";

/** `_createdAt` comes back as POST_DATE, so everything that shows or sorts by it follows `date`. */
export const POST_PROJECTION = `{
  _id,
  _type,
  "_createdAt": ${POST_DATE},
  _updatedAt,
  _rev,
  title,
  slug,
  city,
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

/** One post: title row and its media in the organic layout. `meta` replaces the date. */
export default function FeedPost({ post, meta }: { post: PostWithMedia; meta?: string }) {
  return (
    <div id={`post-${post.slug?.current}`} className="scroll-mt-24">
      <div className="flex items-baseline justify-between gap-6 font-array">
        <h2 className="text-2xl">{post.title}</h2>
        <div className="flex shrink-0 items-center gap-1">
          {isSameDay(new Date(post._createdAt), new Date()) &&
            <span className="relative flex items-center justify-center size-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-300 opacity-75"></span>
              <span className="relative inline-flex size-2 rounded-full bg-sky-400"></span>
            </span>}
          <p className="text-xs text-muted-foreground font-mono">{meta ?? new Date(post._createdAt).toLocaleDateString()}</p>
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
            className="feed-media pb-4"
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
                    data-umami-event="person-link"
                    data-umami-event-person={person.label}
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
  );
}
