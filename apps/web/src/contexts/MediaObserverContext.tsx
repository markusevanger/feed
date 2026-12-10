'use client';

import { createContext, useContext, useEffect, useRef, useState, useCallback, ReactNode } from 'react';

type IntersectionCallback = (entry: IntersectionObserverEntry, zone: 'visible' | 'nearby' | 'far') => void;

interface MediaObserverContextValue {
  observe: (element: Element, callback: IntersectionCallback) => void;
  unobserve: (element: Element) => void;
  isMobile: boolean;
}

const MediaObserverContext = createContext<MediaObserverContextValue | null>(null);

// Thresholds for different device types
const THRESHOLDS = {
  mobile: {
    // Load when within 1 viewport
    nearby: '100%',
  },
  desktop: {
    // Load when within 2 viewports
    nearby: '200%',
  },
};

// Polyfill requestIdleCallback for Safari
const requestIdleCallbackPolyfill =
  typeof window !== 'undefined' && 'requestIdleCallback' in window
    ? window.requestIdleCallback
    : (cb: IdleRequestCallback) => setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline), 1);

const cancelIdleCallbackPolyfill =
  typeof window !== 'undefined' && 'cancelIdleCallback' in window
    ? window.cancelIdleCallback
    : clearTimeout;

interface MediaObserverProviderProps {
  children: ReactNode;
}

export function MediaObserverProvider({ children }: MediaObserverProviderProps) {
  const [isMobile, setIsMobile] = useState(false);

  // Map of elements to their callbacks
  const callbacksRef = useRef<Map<Element, IntersectionCallback>>(new Map());

  // Observer for viewport visibility (0% margin)
  const visibleObserverRef = useRef<IntersectionObserver | null>(null);

  // Observer for nearby/preload zone
  const nearbyObserverRef = useRef<IntersectionObserver | null>(null);

  // Detect mobile on mount
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.matchMedia('(max-width: 768px)').matches);
    };

    checkMobile();

    const mediaQuery = window.matchMedia('(max-width: 768px)');
    mediaQuery.addEventListener('change', checkMobile);

    return () => {
      mediaQuery.removeEventListener('change', checkMobile);
    };
  }, []);

  // Pending updates to batch process during idle time: one per zone, so a 'visible' update can't
  // swallow the 'nearby' one (that left on-screen-at-load items unloading as soon as they left view)
  const pendingUpdatesRef = useRef<Map<Element, Partial<Record<'visible' | 'nearby', IntersectionObserverEntry>>>>(new Map());
  const queue = useCallback((entry: IntersectionObserverEntry, zone: 'visible' | 'nearby') => {
    const pending = pendingUpdatesRef.current.get(entry.target) ?? {};
    pending[zone] = entry;
    pendingUpdatesRef.current.set(entry.target, pending);
  }, []);
  const idleCallbackRef = useRef<number | ReturnType<typeof setTimeout>>(0);

  // Process batched updates during idle time to avoid scroll jank
  const flushPendingUpdates = useCallback(() => {
    const updates = pendingUpdatesRef.current;
    if (updates.size === 0) return;

    // Process all pending updates in a single batch
    updates.forEach((pending, element) => {
      const callback = callbacksRef.current.get(element);
      if (!callback) return;
      if (pending.nearby) callback(pending.nearby, 'nearby');
      if (pending.visible) callback(pending.visible, 'visible');
    });
    updates.clear();
  }, []);

  const scheduleFlush = useCallback(() => {
    if (idleCallbackRef.current) {
      cancelIdleCallbackPolyfill(idleCallbackRef.current as number);
    }
    // Use requestIdleCallback to process updates when browser is idle
    // With a timeout to ensure updates happen within reasonable time
    idleCallbackRef.current = requestIdleCallbackPolyfill(flushPendingUpdates, { timeout: 100 });
  }, [flushPendingUpdates]);

  // Create observers when mobile state changes
  useEffect(() => {
    const threshold = isMobile ? THRESHOLDS.mobile : THRESHOLDS.desktop;

    // Observer for direct visibility
    visibleObserverRef.current = new IntersectionObserver(
      (entries) => {
        // Batch the update instead of processing immediately
        entries.forEach((entry) => queue(entry, 'visible'));
        scheduleFlush();
      },
      {
        rootMargin: '0px',
        threshold: 0,
      }
    );

    // Observer for nearby zone (preloading)
    nearbyObserverRef.current = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => queue(entry, 'nearby'));
        scheduleFlush();
      },
      {
        rootMargin: `${threshold.nearby} 0px`,
        threshold: 0,
      }
    );

    // Re-observe all elements with new observers
    callbacksRef.current.forEach((_, element) => {
      visibleObserverRef.current?.observe(element);
      nearbyObserverRef.current?.observe(element);
    });

    return () => {
      visibleObserverRef.current?.disconnect();
      nearbyObserverRef.current?.disconnect();
      if (idleCallbackRef.current) {
        cancelIdleCallbackPolyfill(idleCallbackRef.current as number);
      }
    };
  }, [isMobile, scheduleFlush, queue]);

  const observe = useCallback((element: Element, callback: IntersectionCallback) => {
    callbacksRef.current.set(element, callback);
    visibleObserverRef.current?.observe(element);
    nearbyObserverRef.current?.observe(element);
  }, []);

  const unobserve = useCallback((element: Element) => {
    callbacksRef.current.delete(element);
    visibleObserverRef.current?.unobserve(element);
    nearbyObserverRef.current?.unobserve(element);
  }, []);

  return (
    <MediaObserverContext.Provider value={{ observe, unobserve, isMobile }}>
      {children}
    </MediaObserverContext.Provider>
  );
}

export function useMediaObserver(): MediaObserverContextValue {
  const context = useContext(MediaObserverContext);
  if (!context) {
    throw new Error('useMediaObserver must be used within a MediaObserverProvider');
  }
  return context;
}
