'use client';

import { useEffect, useState, RefObject, startTransition } from 'react';
import { useMediaObserver } from '@/contexts/MediaObserverContext';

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

    const handleIntersection = (entry: IntersectionObserverEntry, zone: 'visible' | 'nearby' | 'far') => {
      if (zone === 'visible') {
        // Use startTransition to make this a low-priority update
        // This prevents visibility changes from blocking scroll
        startTransition(() => {
          setIsVisible(entry.isIntersecting);
        });
      } else if (zone === 'nearby') {
        startTransition(() => {
          setIsNearby(entry.isIntersecting);
        });
      }
    };

    observe(element, handleIntersection);

    return () => {
      unobserve(element);
    };
  }, [ref, observe, unobserve]);

  return {
    isVisible,
    shouldLoad: isVisible || isNearby,
  };
}
