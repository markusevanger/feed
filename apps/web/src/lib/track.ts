declare global {
  interface Window {
    umami?: { track: (event: string, data?: Record<string, string | number | boolean>) => void };
  }
}

/** Sends an event to Umami. Does nothing where the script isn't running (dev, Studio, ad blockers). */
export const track = (event: string, data?: Record<string, string | number | boolean>) => window.umami?.track(event, data);
