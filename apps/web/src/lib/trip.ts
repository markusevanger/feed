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

  /** The places we have arrived at by `now`; the first one always counts. */
  const reachedPlaces = (now: Date): Place[] =>
    stops
      .filter((s) => !s.reachedAt || Date.parse(s.reachedAt) <= now.getTime())
      .map(({ name, lat, lon }) => ({ name, lat, lon }));

  /** Where a post is from, last, after the places before it. `city` on the post decides, else its date does. */
  const placesOf = (date: Date, city?: string | null): Place[] => {
    const reached = reachedPlaces(date);
    const name = city?.trim();
    if (!name) return reached;
    const same = (place: Place) => place.name.toLowerCase() === name.toLowerCase();
    const i = reached.findLastIndex(same);
    if (i >= 0) return reached.slice(0, i + 1);
    // Not on the plan ("Chengdu → Chongqing"): the globe stays where the date puts it
    const place = stops.find(same) ?? { ...reached[reached.length - 1], name };
    return [...reached.slice(0, -1), { name: place.name, lat: place.lat, lon: place.lon }];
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

  return { stops, demoTitles, placesOf, dateLabel, moment };
}
