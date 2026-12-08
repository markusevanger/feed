import { NextRequest, NextResponse } from 'next/server';
import { createClient } from 'next-sanity';
import { nanoid } from 'nanoid';
import { toSelfHostedMedia, type UploadResponse } from '@feed/shared';

// Behind proxy.ts auth (Bearer MEDIA_API_KEY). Used by the iOS share Shortcut:
// files go straight to the media server (Vercel caps bodies at 4.5 MB), then the
// Shortcut posts the upload results here and we create the post.
//
// Body: { "title": string, "media": UploadResponse[], "publish"?: boolean }
//   or: a bare UploadResponse[] with ?title=...&publish=true in the query string
//       (easier to build in Shortcuts, and no JSON escaping of the title).
// Creates a draft unless publish is true, so it can be reviewed in the Studio first.

const writeClient = createClient({
  projectId: process.env.NEXT_PUBLIC_SANITY_PROJECT_ID,
  dataset: process.env.NEXT_PUBLIC_SANITY_DATASET || 'production',
  apiVersion: '2024-03-03',
  token: process.env.SANITY_API_WRITE_TOKEN,
  useCdn: false,
});

const slugify = (title: string) =>
  title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);

export async function POST(request: NextRequest) {
  if (!process.env.SANITY_API_WRITE_TOKEN) {
    return NextResponse.json({ error: 'SANITY_API_WRITE_TOKEN not configured' }, { status: 500 });
  }

  let body: { title?: unknown; media?: unknown; publish?: unknown };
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
  const publish = body.publish === true || query.get('publish') === 'true';
  const items = Array.isArray(body.media) ? (body.media as (UploadResponse & { error?: string })[]) : [];
  // Keep the uploads that worked: one failed file shouldn't sink a 30-item share
  const media = items.filter(
    (m) => m && typeof m.url === 'string' && (m.type === 'image' || m.type === 'video')
  );
  const failed = items.length - media.length;
  if (!title || media.length === 0) {
    const uploadError = items.find((m) => m?.error)?.error;
    return NextResponse.json(
      { error: !title ? 'Missing title' : `No uploads succeeded${uploadError ? `: ${uploadError}` : ''}` },
      { status: 400 }
    );
  }

  const id = crypto.randomUUID();
  const doc = await writeClient
    .create({
      _id: publish ? id : `drafts.${id}`,
      _type: 'post',
      title,
      slug: { _type: 'slug', current: `${slugify(title) || 'post'}-${id.slice(0, 6)}` },
      media: media.map((m) => toSelfHostedMedia(m, nanoid())),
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
