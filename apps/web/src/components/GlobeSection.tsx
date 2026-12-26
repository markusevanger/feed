"use client";

import { useEffect, useRef } from "react";
import createGlobe from "cobe";

export interface GlobeLocation {
  lat: number;
  lon: number;
  label?: string;
}

interface GlobeSectionProps {
  /** Single location to focus on (sidebar mode) */
  focusLocation?: GlobeLocation | null;
  /** The places before focusLocation, in order: grayer, with the route through them (sidebar mode) */
  trail?: GlobeLocation[];
  /** All locations to show as markers (hero mode) */
  allLocations?: GlobeLocation[];
  /** Display mode */
  mode?: "hero" | "sidebar";
  /** Pause rendering (stops rAF loop) */
  paused?: boolean;
  /** Allow drag interaction */
  draggable?: boolean;
}

// Convert lat/lon to cobe phi/theta
function locationToAngles(lat: number, lon: number): [number, number] {
  return [
    Math.PI - ((lon * Math.PI) / 180 - Math.PI / 2),
    (lat * Math.PI) / 180,
  ];
}

/** Spherical centroid: mean of the unit vectors, so it works across the antimeridian.
 *  Null when they cancel out (places all around the globe): there's no meaningful centre then. */
function centerOf(locations: GlobeLocation[]): GlobeLocation | null {
  let x = 0, y = 0, z = 0;
  for (const { lat, lon } of locations) {
    const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180;
    x += Math.cos(la) * Math.cos(lo);
    y += Math.cos(la) * Math.sin(lo);
    z += Math.sin(la);
  }
  if (Math.hypot(x, y, z) < locations.length * 0.05) return null;
  return {
    lat: (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI,
    lon: (Math.atan2(y, x) * 180) / Math.PI,
  };
}

/** Deduplicate locations by rounding to ~1km grid, keeping first label */
function dedupeLocations(locations: GlobeLocation[]): GlobeLocation[] {
  const seen = new Map<string, GlobeLocation>();
  for (const loc of locations) {
    const key = `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)}`;
    if (!seen.has(key)) seen.set(key, loc);
  }
  return Array.from(seen.values());
}

function makeMarker(lat: number, lon: number, id?: string, size = 0.07) {
  return {
    location: [lat, lon] as [number, number],
    size,
    ...(id && { id }),
  };
}

/** Sidebar mode: the place in focus, and the trail to it if there is one */
function focusMarkers(focus: GlobeLocation, trail?: GlobeLocation[]) {
  const active = makeMarker(focus.lat, focus.lon, "active", trail ? 0.05 : undefined);
  if (!trail) return [active];
  return [
    ...trail.map((l) => ({ ...makeMarker(l.lat, l.lon, undefined, 0.025), color: [0.5, 0.5, 0.5] as [number, number, number] })),
    { ...active, color: [0.22, 0.74, 0.97] as [number, number, number] }, // sky-400, like the unread dot
  ];
}

function trailArcs(focus: GlobeLocation, trail: GlobeLocation[]) {
  return [...trail, focus].slice(1).map((to, i) => ({
    from: [trail[i].lat, trail[i].lon] as [number, number],
    to: [to.lat, to.lon] as [number, number],
    color: (i === trail.length - 1 ? [0.9, 0.9, 0.9] : [0.5, 0.5, 0.5]) as [number, number, number],
  }));
}

export default function GlobeSection({
  focusLocation,
  trail,
  allLocations,
  mode = "sidebar",
  paused = false,
  draggable = false,
}: GlobeSectionProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const currentPhiRef = useRef(0);
  const currentThetaRef = useRef(0.3);
  const focusRef = useRef(focusLocation);
  const modeRef = useRef(mode);
  const globeRef = useRef<ReturnType<typeof createGlobe> | null>(null);
  const idleSpeedRef = useRef(0.002);
  const pausedRef = useRef(paused);

  // Drag state
  const pointerDownRef = useRef(false);
  const pointerXRef = useRef(0);
  const pointerYRef = useRef(0);
  const dragPhiRef = useRef(0);
  const dragThetaRef = useRef(0);

  // Deduped hero locations with stable ids
  const heroLocations = allLocations ? dedupeLocations(allLocations) : [];

  // Spin animation state
  const wasPausedRef = useRef(true);
  const entryDirectionRef = useRef(1);
  const exitingRef = useRef(false);
  const exitVelocityRef = useRef(0);

  // Update refs when props change
  useEffect(() => {
    // Entry: when sidebar globe becomes visible, offset phi so it sweeps to target
    if (wasPausedRef.current && !paused && mode === "sidebar" && focusLocation) {
      exitingRef.current = false;
      const [targetPhi] = locationToAngles(focusLocation.lat, focusLocation.lon);
      const dist = targetPhi - currentPhiRef.current;
      const normalizedDist =
        ((dist % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
      entryDirectionRef.current = Math.sign(normalizedDist) || 1;
      const extraSweep = entryDirectionRef.current * 2;
      currentPhiRef.current = targetPhi - normalizedDist - extraSweep;
    }

    // Exit: when sidebar globe is hiding, spin away in reverse direction
    if (!wasPausedRef.current && paused && mode === "sidebar") {
      exitingRef.current = true;
      exitVelocityRef.current = -entryDirectionRef.current * 0.06;
      setTimeout(() => {
        exitingRef.current = false;
      }, 350);
    }

    wasPausedRef.current = paused;

    focusRef.current = focusLocation;
    modeRef.current = mode;
    pausedRef.current = paused;

    if (globeRef.current) {
      if (mode === "hero" && heroLocations.length) {
        globeRef.current.update({
          markers: heroLocations.map((loc, i) =>
            makeMarker(loc.lat, loc.lon, `loc-${i}`, 0)
          ),
        });
      } else if (focusLocation) {
        globeRef.current.update({
          markers: focusMarkers(focusLocation, trail),
        });
      } else {
        globeRef.current.update({ markers: [] });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusLocation, trail, mode, paused, allLocations]);

  // Globe creation + animation loop
  useEffect(() => {
    if (!canvasRef.current) return;

    let animationId: number;
    const canvas = canvasRef.current;
    let width = canvas.offsetWidth;

    // Hero starts facing the middle of all places; only the spin, the default tilt stays
    const center = mode === "hero" && heroLocations.length ? centerOf(heroLocations) : null;
    if (center) [currentPhiRef.current] = locationToAngles(center.lat, center.lon);

    const initialMarkers =
      mode === "hero" && heroLocations.length
        ? heroLocations.map((loc, i) =>
            makeMarker(loc.lat, loc.lon, `loc-${i}`, 0)
          )
        : focusRef.current
          ? focusMarkers(focusRef.current, trail)
          : [];

    const globe = createGlobe(canvas, {
      devicePixelRatio: 2,
      width: width * 2,
      height: width * 2,
      phi: currentPhiRef.current,
      theta: currentThetaRef.current,
      dark: 1,
      diffuse: 1.2,
      mapSamples: 16000,
      mapBrightness: 6,
      baseColor: [0.3, 0.3, 0.3],
      markerColor: [0.9, 0.9, 0.9],
      glowColor: [0.15, 0.15, 0.15],
      markers: initialMarkers,
      ...(trail && focusLocation && { arcs: trailArcs(focusLocation, trail), arcWidth: 0.6, arcHeight: 0.03, scale: 1.7, mapBrightness: 3 }),
    });
    globeRef.current = globe;

    const animate = () => {
      if (pausedRef.current && !exitingRef.current) {
        animationId = requestAnimationFrame(animate);
        return;
      }

      const focus = focusRef.current;
      const currentMode = modeRef.current;
      let settled = false;

      if (pointerDownRef.current) {
        // User is dragging — don't auto-rotate
      } else if (exitingRef.current) {
        // Exit: spin away from target in reverse direction
        currentPhiRef.current += exitVelocityRef.current;
        exitVelocityRef.current *= 0.95;
      } else if (currentMode === "hero") {
        currentPhiRef.current += idleSpeedRef.current;
      } else if (focus) {
        const [targetPhi, targetTheta] = locationToAngles(focus.lat, focus.lon);
        const distPhi = targetPhi - currentPhiRef.current;
        const normalizedDist =
          ((distPhi % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;

        currentPhiRef.current += normalizedDist * 0.05;
        currentThetaRef.current +=
          (targetTheta - currentThetaRef.current) * 0.05;
        settled = Math.abs(normalizedDist) < 0.001 && Math.abs(targetTheta - currentThetaRef.current) < 0.001;
      }

      // Turned to the place: nothing changes, so don't redraw every frame
      if (settled && width === canvas.offsetWidth) {
        animationId = requestAnimationFrame(animate);
        return;
      }

      width = canvas.offsetWidth;
      globe.update({
        phi: currentPhiRef.current,
        theta: currentThetaRef.current,
        width: width * 2,
        height: width * 2,
      });

      animationId = requestAnimationFrame(animate);
    };

    animationId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animationId);
      globe.destroy();
      globeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pointer drag handlers
  useEffect(() => {
    if (!draggable || !canvasRef.current) return;
    const canvas = canvasRef.current;

    const onPointerDown = (e: PointerEvent) => {
      pointerDownRef.current = true;
      pointerXRef.current = e.clientX;
      pointerYRef.current = e.clientY;
      dragPhiRef.current = currentPhiRef.current;
      dragThetaRef.current = currentThetaRef.current;
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!pointerDownRef.current) return;
      const dx = e.clientX - pointerXRef.current;
      const dy = e.clientY - pointerYRef.current;
      // Scale movement by canvas size for consistent feel
      const width = canvas.offsetWidth;
      const sensitivity = (Math.PI * 2) / width;
      currentPhiRef.current = dragPhiRef.current + dx * sensitivity;
      currentThetaRef.current = Math.max(
        -Math.PI / 2,
        Math.min(Math.PI / 2, dragThetaRef.current + dy * sensitivity)
      );
    };

    const onPointerUp = () => {
      pointerDownRef.current = false;
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointerleave", onPointerUp);

    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointerleave", onPointerUp);
    };
  }, [draggable]);

  // In hero mode with labels, render a container with overlaid label divs
  if (mode === "hero" && heroLocations.length > 0) {
    return (
      <div ref={containerRef} className="relative w-full h-full">
        <canvas
          ref={canvasRef}
          className="w-full h-full cursor-grab active:cursor-grabbing"
          style={{ contain: "layout paint size", touchAction: "pan-y" }}
        />
        {heroLocations.map((loc, i) => (
          <div
            key={`label-${i}`}
            className="absolute pointer-events-none whitespace-nowrap transition-opacity duration-300 flex flex-col items-center"
            style={{
              positionAnchor: `--cobe-loc-${i}`,
              bottom: "anchor(top)",
              left: "anchor(center)",
              translate: "-50% 0",
              opacity: `var(--cobe-visible-loc-${i}, 0)`,
            } as React.CSSProperties}
          >
            <span className="inline-block bg-popover text-popover-foreground text-[10px] font-mono px-2 py-0.5 rounded-md border border-border shadow-md">
              {loc.label}
            </span>
            <svg width="8" height="4" viewBox="0 0 8 4" className="text-border -mt-px">
              <path d="M0 0L4 4L8 0" fill="var(--popover)" stroke="currentColor" strokeWidth="1" />
            </svg>
          </div>
        ))}
      </div>
    );
  }

  // Sidebar mode — just the canvas
  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full"
      style={{ contain: "layout paint size" }}
    />
  );
}
