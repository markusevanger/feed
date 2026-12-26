import { client } from "@/sanity/lib/client";
import { readFile } from "node:fs/promises";
import { LIVE_END, LIVE_START } from "./live";

export interface Place { name: string; lat: number; lon: number }
interface TripPlan {
  stops: (Place & { arrive: string; depart: string; reachedAt?: string })[];
  zones: { from: string; zone: string }[];
  demoTitles: string[];
}

/**
 * The travel plan. Server only: give the browser nothing from it about places we haven't posted from yet.
 * It's in Sanity as `private.trip`, since this repo is public. The dot in the id means only our token can read it.
 * Written by scripts/trip-route.mjs, whose copy in .private is used where it exists: on our own machines.
 * Null on Vercel previews, which have no token.
 */
export async function getTrip() {
  const local = await readFile(/* turbopackIgnore: true */ `${process.cwd()}/../../.private/trip.json`, "utf8").catch(() => null);
  if (local) return tripFrom(JSON.parse(local));

  const token = process.env.SANITY_API_WRITE_TOKEN;
  if (!token && process.env.VERCEL_ENV === "preview") return null;
  const plan = await client
    .withConfig({ token })
    .fetch<TripPlan | null>(`*[_id == "private.trip"][0]{ stops, zones, demoTitles }`);
  if (!plan) throw new Error("Can't read private.trip from Sanity: is SANITY_API_WRITE_TOKEN set?");
  return tripFrom(plan);
}

export type Trip = ReturnType<typeof tripFrom>;

export function tripFrom({ stops, zones, demoTitles }: TripPlan) {
  // The clock follows us: each zone from the moment we land in it
  const zoneAt = (d: Date) => zones.findLast((z) => Date.parse(z.from) <= d.getTime())?.zone ?? "Europe/Oslo";

  /**
   * Where a post is from, last, after the places we had been to by then.
   * `city` on the post decides, else the date does: the last place we had arrived at (the first one always counts).
   */
  const placesOf = (date: Date, city?: string | null): Place[] => {
    const reached = (s: TripPlan["stops"][number]) => !s.reachedAt || Date.parse(s.reachedAt) <= date.getTime();
    const day = Date.parse(date.toLocaleDateString("sv-SE", { timeZone: zoneAt(date) }));
    // A city we visit twice: the stay nearest in time
    const daysOff = (s: TripPlan["stops"][number]) => Math.max(Date.parse(s.arrive) - day, day - Date.parse(s.depart), 0);
    const name = city?.trim();
    const last = stops.findLastIndex(reached);
    const match = stops
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.name.toLowerCase() === name?.toLowerCase())
      .sort((a, b) => daysOff(a.s) - daysOff(b.s))[0];
    const i = match?.i ?? last;
    // Not on the plan: the globe stays where the date puts it
    const other = name && !match ? name : null;
    // Never the places between, if it's a city we haven't come to yet: they would be out before we are there
    return [...stops.slice(0, i).filter(reached), { ...stops[i], name: other ?? stops[i].name }]
      .map(({ name, lat, lon }) => ({ name, lat, lon }));
  };

  /** Days since we left, by the calendar where we are: 0 is the day of departure. */
  const dayNumber = (d: Date) => {
    const calendarDay = (at: Date) => Date.parse(at.toLocaleDateString("sv-SE", { timeZone: zoneAt(at) }));
    return Math.round((calendarDay(d) - calendarDay(LIVE_START)) / 86400e3);
  };

  /** Short Norwegian date where we are, e.g. "7. jan." */
  const dateLabel = (d: Date) =>
    d.toLocaleDateString("nb-NO", { day: "numeric", month: "short", timeZone: zoneAt(d) });

  /** The moment a clock on the wall showed `wall` (its UTC fields) during the trip; null outside it. */
  const moment = (wall: Date): Date | null => {
    for (const zone of new Set(["Europe/Oslo", ...zones.map((z) => z.zone)])) {
      // How far ahead of UTC the zone is, from what its clocks show at about that time
      const shown = Date.parse(`${wall.toLocaleString("sv-SE", { timeZone: zone }).replace(" ", "T")}Z`);
      const at = new Date(wall.getTime() - (shown - Math.floor(wall.getTime() / 1000) * 1000));
      if (at >= LIVE_START && at < LIVE_END && zoneAt(at) === zone) return at;
    }
    return null;
  };

  return { stops, demoTitles, placesOf, dayNumber, dateLabel, moment };
}
