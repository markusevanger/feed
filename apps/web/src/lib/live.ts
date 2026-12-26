/** The trip, Oslo time: `/live` shows the posts in it, and `/` redirects to `/live` until it ends. */
export const LIVE_START = new Date("2026-12-30T00:00:00+01:00");
export const LIVE_END = new Date("2027-01-31T00:00:00+01:00");
// Where we are when stays on the server: lib/trip.ts

export type LivePhase = "before" | "during" | "after";
export const livePhase = (now: Date): LivePhase => (now < LIVE_START ? "before" : now < LIVE_END ? "during" : "after");
