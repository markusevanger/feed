import { NextResponse } from 'next/server';

// Behind proxy.ts auth. The Studio fetches this at runtime instead of having the
// media server key inlined into its public JS bundle.
export function GET() {
  return NextResponse.json({
    url: process.env.SANITY_STUDIO_MEDIA_SERVER_URL ?? null,
    key: process.env.MEDIA_API_KEY ?? null,
  });
}
