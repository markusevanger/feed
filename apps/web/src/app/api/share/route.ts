import { NextRequest, NextResponse } from 'next/server';
import { createClient } from 'next-sanity';
import { nanoid } from 'nanoid';
import { toSelfHostedMedia, type UploadResponse } from '@feed/shared';
import { getTrip } from '@/lib/trip';

// Behind proxy.ts auth (Bearer MEDIA_API_KEY). Used by the iOS share Shortcut:
// files go straight to the media server (Vercel caps bodies at 4.5 MB), then the
// Shortcut posts the upload results here and we create the post.
//
// Body: { "title": string, "media": UploadResponse[], "publish"?: boolean, "date"?: string, "city"?: string }
//   or: a bare UploadResponse[] with ?title=...&publish=true&date=...&city=... in the query string
//       (easier to build in Shortcuts, and no JSON escaping of the title).
// city: where it's from, shown on /live, free text. Empty: the city we were in on the date.
// Creates a draft unless publish is true, so it can be reviewed in the Studio first.
// date (ISO 8601) becomes the post's date (editable in the Studio) and _createdAt, which order the feed. Without it the newest
// EXIF date in the post is used, so a trip lands where it happened instead of at upload time.
// A date without a time (the Shortcut) is that day: the newest photo from it, else the end of it, so
// a post from a travel day lands in the city we arrived in.
// EXIF times are wall-clock: read with the photo's own UTC offset, else the zone we were in on the trip.

const writeClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-03-03',
  token: process.env.SANITY_API_WRITE_TOKEN,
  useCdn: false,
});

type TripMoment = (wall: Date) => Date | null;

/** When the photo was taken, as a real moment. */
function takenAt({ exif, utcOffset }: UploadResponse, tripMoment: TripMoment): string | undefined {
  if (!exif?.dateTime) return undefined;
  const wallTime = exif.dateTime.replace(/Z$/, '');
  const wall = new Date(`${wallTime}Z`);
  if (isNaN(wall.getTime())) return exif.dateTime;
  const moment = utcOffset ? new Date(`${wallTime}${utcOffset}`) : (tripMoment(wall) ?? wall);
  return moment.toISOString();
}

/** A moment on `day` (YYYY-MM-DD) for the post. */
function momentOn(day: string, media: UploadResponse[], tripMoment: TripMoment): string {
  const taken = media.filter((m) => m.exif?.dateTime?.startsWith(day)).map((m) => takenAt(m, tripMoment)).filter(Boolean).sort().pop();
  if (taken) return taken;
  const end = tripMoment(new Date(`${day}T23:59:00Z`));
  if (!end) return day;
  // Shared the same day: now, not later tonight
  const now = Date.now();
  return new Date(end.getTime() - now > 0 && end.getTime() - now < 86400e3 ? now : end).toISOString();
}

const slugify = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);

function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export async function POST(request: NextRequest) {
  if (!process.env.SANITY_API_WRITE_TOKEN) {
    return NextResponse.json({ error: 'SANITY_API_WRITE_TOKEN not configured' }, { status: 500 });
  }

  let body: { title?: unknown; media?: unknown; publish?: unknown; date?: unknown; city?: unknown };
  try {
    // Parse text so the Shortcut doesn't need to get Content-Type exactly right
    const parsed = JSON.parse(await request.text());
    body = Array.isArray(parsed) ? { media: parsed } : (parsed ?? {});
  } catch {
    return NextResponse.json({ error: 'Body must be JSON' }, { status: 400 });
  }

  const query = request.nextUrl.searchParams;
  const rawTitle = body.title ?? query.get('title');
  const title = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  const rawCity = body.city ?? query.get('city');
  const city = typeof rawCity === 'string' ? rawCity.trim().slice(0, 60) : '';
  const publish = body.publish === true || query.get('publish') === 'true';
  const items = Array.isArray(body.media) ? (body.media as (UploadResponse & { error?: string })[]) : [];
  // Keep the uploads that worked: one failed file shouldn't sink a 30-item share
  const media = items.filter(
    (m) => m && typeof m.url === 'string' && (m.type === 'image' || m.type === 'video')
  );
  const failed = items.length - media.length;

  // Random order, with videos spread evenly through the post instead of clumped together
  const videos = shuffle(media.filter((m) => m.type === 'video'));
  const ordered = shuffle(media.filter((m) => m.type !== 'video'));
  videos.forEach((v, k) => ordered.splice(Math.floor(((k + 0.5) * media.length) / videos.length), 0, v));
  if (!title || media.length === 0) {
    const uploadError = items.find((m) => m?.error)?.error;
    return NextResponse.json(
      { error: !title ? 'Missing title' : `No uploads succeeded${uploadError ? `: ${uploadError}` : ''}` },
      { status: 400 }
    );
  }

  // Sharing still works if the travel plan can't be read, the times are just less exact
  const tripMoment = await getTrip().catch((err) => console.error('Share: no travel plan', err)).then((trip): TripMoment => trip?.moment ?? (() => null));
  const givenDate = body.date ?? query.get('date');
  const rawDate =
    typeof givenDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(givenDate)
      ? momentOn(givenDate, media, tripMoment)
      : givenDate ?? media.map((m) => takenAt(m, tripMoment)).filter(Boolean).sort().pop();
  const date = typeof rawDate === 'string' && rawDate ? new Date(rawDate) : undefined;
  if (date && isNaN(date.getTime())) {
    return NextResponse.json({ error: `Invalid date "${rawDate}", use ISO 8601` }, { status: 400 });
  }

  // The same share again: the phone lost the answer to the first one and tried once more. A file sent twice gets
  // the same url, so a new post with the same title is never mistaken for it
  const again = await writeClient
    .fetch<string | null>(
      `*[_type == "post" && title == $title && (_id in path("drafts.**")) != $publish && _updatedAt > $since
        && count(media) == $count && count(media[url in $urls]) > 0][0]._id`,
      { title, publish, since: new Date(Date.now() - 2 * 3600e3).toISOString(), count: media.length, urls: media.map((m) => m.url) }
    )
    .catch((err) => (console.error('Share: could not look for an earlier copy', err), null));
  if (again) {
    return NextResponse.json({ id: again, published: publish, failed, message: `"${title}" was already ${publish ? 'published' : 'saved'}, not posted twice` });
  }

  const id = crypto.randomUUID();
  const doc = await writeClient
    .create({
      _id: publish ? id : `drafts.${id}`,
      _type: 'post',
      // Sanity keeps a supplied _createdAt on create (not on replace)
      ...(date && { _createdAt: date.toISOString(), date: date.toISOString() }),
      title,
      ...(city && { city }),
      slug: { _type: 'slug', current: `${slugify(title) || 'post'}-${id.slice(0, 6)}` },
      media: ordered.map((m) => toSelfHostedMedia(m, nanoid())),
    })
    .catch((err: Error) => err);

  if (doc instanceof Error) {
    console.error('Share: Sanity create failed', doc);
    return NextResponse.json({ error: `Sanity: ${doc.message}` }, { status: 502 });
  }

  const message =
    `${publish ? 'Published' : 'Saved draft'} "${title}" with ${media.length} item${media.length === 1 ? '' : 's'}` +
    (failed ? `, ${failed} failed to upload` : '');
  return NextResponse.json({ id: doc._id, published: publish, failed, message });
}
