import { NextRequest, NextResponse } from 'next/server';
import { client } from '@/sanity/lib/client';

// Likes on photos and videos: one Sanity document per file, holding the anonymous ids of who liked it.
// The dot in the _id keeps it unreadable without a token, so those ids never leave the server.
//
// GET  -> { counts: { [file]: number } }, cached at the edge
// POST { visitor, likes: { [file]: boolean } } -> { counts } for those files.
//      States, not clicks: sending the same thing twice changes nothing, so the client can always retry.

interface LikesDoc { _id: string; _type: 'mediaLikes'; file: string; visitors?: string[] }

const TYPE = 'mediaLikes';
const FILE = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,110}$/;
const VISITOR = /^[A-Za-z0-9_-]{21}$/;
const MAX_FILES = 50;

const writeClient = client.withConfig({ token: process.env.SANITY_API_WRITE_TOKEN });

// Local dev reads the production dataset, so likes made there stay in memory
const isDev = process.env.NODE_ENV === 'development';
const dev = globalThis as unknown as { devLikes?: Map<string, Set<string>> };
const devLikes = (dev.devLikes ??= new Map());

// ponytail: per server instance, so a soft limit; use the Vercel firewall if someone really tries
const LIMIT = 60;
const hits = new Map<string, number>();
let windowStart = 0;
function tooMany(ip: string) {
  if (Date.now() - windowStart > 60e3) {
    hits.clear();
    windowStart = Date.now();
  }
  hits.set(ip, (hits.get(ip) ?? 0) + 1);
  return hits.get(ip)! > LIMIT;
}

/** Only files that are in a published post, so nobody can fill the dataset with made-up documents. */
async function knownFiles(files: string[]) {
  const query = `array::unique(*[_type == "post"].media[].url)`;
  const known = (urls: (string | null)[]) => {
    const names = new Set(urls.map((url) => url?.split('/').pop()));
    return files.filter((file) => names.has(file));
  };
  const cached = known(await client.fetch(query, {}, { next: { revalidate: 300 } }));
  return cached.length === files.length ? cached : known(await client.fetch(query, {}, { cache: 'no-store' }));
}

export async function GET() {
  if (isDev) {
    return NextResponse.json({ counts: Object.fromEntries([...devLikes].map(([file, v]) => [file, v.size])) });
  }
  try {
    const rows = await writeClient.fetch<{ file: string; n: number }[]>(
      `*[_type == $type && count(visitors) > 0]{ file, "n": count(visitors) }`,
      { type: TYPE },
      { cache: 'no-store' }
    );
    return NextResponse.json(
      { counts: Object.fromEntries(rows.map((r) => [r.file, r.n])) },
      { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=60' } }
    );
  } catch (error) {
    console.error('Likes: read failed', error);
    return NextResponse.json({ error: 'Could not read likes' }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  if (tooMany(request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? '')) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  const body = await request.json().catch(() => null);
  const visitor: unknown = body?.visitor;
  const entries = Object.entries(body?.likes ?? {});
  if (
    typeof visitor !== 'string' || !VISITOR.test(visitor) || !entries.length || entries.length > MAX_FILES ||
    !entries.every(([file, liked]) => FILE.test(file) && typeof liked === 'boolean')
  ) {
    return NextResponse.json({ error: 'Invalid likes' }, { status: 400 });
  }

  try {
    const known = new Set(await knownFiles(entries.map(([file]) => file)));
    const counts: Record<string, number> = Object.fromEntries(entries.map(([file]) => [file, 0]));
    const valid = entries.filter(([file]) => known.has(file));

    if (isDev) {
      for (const [file, liked] of valid) {
        const visitors = devLikes.get(file) ?? new Set<string>();
        if (liked) visitors.add(visitor);
        else visitors.delete(visitor);
        devLikes.set(file, visitors);
        counts[file] = visitors.size;
      }
      return NextResponse.json({ counts });
    }

    if (valid.length) {
      const tx = writeClient.transaction();
      for (const [file, liked] of valid) {
        const _id = `likes.${file}`;
        tx.createIfNotExists<LikesDoc>({ _id, _type: TYPE, file, visitors: [] });
        // Take the visitor out, then put them back if they like it: never in the list twice
        tx.patch(_id, (p) => p.unset([`visitors[@ == "${visitor}"]`]));
        if (liked) tx.patch(_id, (p) => p.append('visitors', [visitor]));
      }
      await tx.commit({ visibility: 'sync' });
      const rows = await writeClient.fetch<{ file: string; n: number }[]>(
        `*[_id in $ids]{ file, "n": count(visitors) }`,
        { ids: valid.map(([file]) => `likes.${file}`) },
        { cache: 'no-store' }
      );
      for (const row of rows) counts[row.file] = row.n;
    }
    return NextResponse.json({ counts });
  } catch (error) {
    console.error('Likes: write failed', error);
    return NextResponse.json({ error: 'Could not save likes' }, { status: 502 });
  }
}
