#!/usr/bin/env node
/**
 * Snapshot the trip's stops, and when Markus reaches each, from the bigboystrip D1 into .private/trip.json
 * (not in git, this repo is public). `zones` and `demoTitles` are kept from the file that's there.
 * Rerun when the plan changes, then upload it, from apps/web: sanity-me documents create ../../.private/trip.json --replace
 * Usage: node scripts/trip-route.mjs   (needs ../bigboystrip with `wrangler login` done)
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRIP_DIR = path.join(ROOT, '../bigboystrip');
const OUT = path.join(ROOT, '.private/trip.json');

const wrangler = (...args) =>
  execFileSync('pnpm', ['-s', 'wrangler', ...args], { cwd: TRIP_DIR, maxBuffer: 64 * 1024 * 1024 }).toString();

const query = (sql) =>
  JSON.parse(wrangler('d1', 'execute', 'bigboystrip', '--remote', '--json', '--command', sql))[0].results;

const stops = query(
  'SELECT name, lat, lng, arrive_date, depart_date FROM stop ORDER BY sort'
).map((s) => ({ name: s.name, lat: s.lat, lon: s.lng, arrive: s.arrive_date, depart: s.depart_date }));

const events = query(`
  SELECT e.title, e.kind, e.start_at, e.end_at,
         f.lat flat, f.lng flng, t.lat tlat, t.lng tlng
  FROM event e
  JOIN event_traveler et ON et.event_id = e.id AND et.traveler_id = 'trav_markus'
  JOIN place f ON f.id = e.from_place_id
  JOIN place t ON t.id = e.to_place_id
  WHERE e.kind IN ('flight', 'train', 'ferry', 'bus')
  ORDER BY e.start_at`);

// Haversine, km
const km = (lat1, lon1, lat2, lon2) => {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
};
// Airports and stations sit up to ~60 km from their stop's city centre; Doha and Oslo are far off
const nearStop = (lat, lon) => stops.some((s) => km(lat, lon, s.lat, s.lon) < 100);

const { zones, demoTitles } = JSON.parse(readFileSync(OUT, 'utf8'));
const dateAt = (iso) => {
  const zone = zones.findLast((z) => Date.parse(z.from) <= Date.parse(iso))?.zone ?? 'Europe/Oslo';
  return new Date(iso).toLocaleDateString('sv-SE', { timeZone: zone });
};
// A few legs have no arrival time yet: assume two hours
const legs = events.filter((e) => nearStop(e.flat, e.flng) && nearStop(e.tlat, e.tlng)).map((e) => ({
  start: e.start_at,
  end: e.end_at ?? new Date(Date.parse(e.start_at) + 2 * 3600e3).toISOString(),
}));
// Reached when the day's last leg ends. No ticket: midday
stops.forEach((stop, i) => {
  stop._key = `s${i}`;
  if (i) stop.reachedAt = legs.filter((l) => dateAt(l.start) === stop.arrive).at(-1)?.end ?? `${stop.arrive}T05:00:00Z`;
});

writeFileSync(OUT, JSON.stringify({ _id: 'private.trip', _type: 'trip', stops, zones, demoTitles }, null, 2) + '\n');
console.log(`Wrote ${stops.length} stops to ${path.relative(ROOT, OUT)}, now upload it (see the top of this script)`);
