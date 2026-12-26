/** The trip, Oslo time: `/live` shows the posts in it, and `/` redirects to `/live` until it ends. */
export const LIVE_START = new Date("2026-12-30T00:00:00+01:00");
export const LIVE_END = new Date("2027-01-31T00:00:00+01:00");
// Where we are when stays on the server: lib/trip.ts

export type LivePhase = "before" | "during" | "after";
export const livePhase = (now: Date): LivePhase => (now < LIVE_START ? "before" : now < LIVE_END ? "during" : "after");

const osloDate = (d: Date) => Date.parse(d.toLocaleDateString("sv-SE", { timeZone: "Europe/Oslo" }));

/** The countdown before the trip and a line after it; nothing during, the posts say it. */
export function liveStatus(now: Date) {
  const phase = livePhase(now);
  if (phase === "after") return "vel hjemme igjen";
  if (phase === "during") return null;
  const days = Math.round((osloDate(LIVE_START) - osloDate(now)) / 86400e3);
  return days === 1 ? "vi drar i morgen" : `vi drar om ${days} dager`;
}
