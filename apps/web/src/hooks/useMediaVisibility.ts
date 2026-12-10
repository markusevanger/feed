'use client';

import { useEffect, useState, RefObject, startTransition } from 'react';
import { useMediaObserver } from '@/contexts/MediaObserverContext';

/** How long an item must stay in range before it loads */
const SETTLE_MS = 150;

export interface VisibilityState {
  /** Currently intersecting with viewport */
  isVisible: boolean;
  /** Within preload zone - should be loaded. False means unload (far off-screen). */
  shouldLoad: boolean;
}

/**
 * Hook to track media visibility for lazy loading and deloading.
 * Uses shared IntersectionObserver from MediaObserverContext.
 *
 * Uses startTransition to mark visibility updates as low-priority,
 * preventing them from blocking scroll and causing frame drops.
 */
export function useMediaVisibility(
  ref: RefObject<HTMLElement | null>
): VisibilityState {
  const { observe, unobserve } = useMediaObserver();
  const [isVisible, setIsVisible] = useState(false);
  const [isNearby, setIsNearby] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    // Entering waits SETTLE_MS: a fast fling passes items through the zone for a frame or two,
    // and loading all of them would delay the ones where the scroll stops. Leaving is immediate.
    const timers: Partial<Record<'visible' | 'nearby', ReturnType<typeof setTimeout>>> = {};

    const handleIntersection = (entry: IntersectionObserverEntry, zone: 'visible' | 'nearby' | 'far') => {
      if (zone === 'far') return;
      const set = zone === 'visible' ? setIsVisible : setIsNearby;
      clearTimeout(timers[zone]);
      // startTransition: low priority, so visibility changes don't block scroll
      if (entry.isIntersecting) {
        timers[zone] = setTimeout(() => startTransition(() => set(true)), SETTLE_MS);
      } else {
        startTransition(() => set(false));
      }
    };

    observe(element, handleIntersection);

    return () => {
      clearTimeout(timers.visible);
      clearTimeout(timers.nearby);
      unobserve(element);
    };
  }, [ref, observe, unobserve]);

  return {
    isVisible,
    shouldLoad: isVisible || isNearby,
  };
}
