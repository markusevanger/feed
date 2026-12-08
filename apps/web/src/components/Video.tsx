'use client';

import { useRef, useEffect } from "react";
import { SelfHostedMedia } from "./FeedMedia";
import { VideoControls, useVideoControls } from "./ui/VideoControls";
import { useMediaVisibility, VisibilityState } from "@/hooks/useMediaVisibility";

// Polyfill requestIdleCallback for Safari
const requestIdleCallbackPolyfill =
  typeof window !== 'undefined' && 'requestIdleCallback' in window
    ? window.requestIdleCallback
    : (cb: IdleRequestCallback) => setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline), 1);

const cancelIdleCallbackPolyfill =
  typeof window !== 'undefined' && 'cancelIdleCallback' in window
    ? window.cancelIdleCallback
    : clearTimeout;

interface VideoProps {
  video: SelfHostedMedia;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  showControls?: boolean;
  /** Pass visibility state from parent (for FeedMedia integration) */
  visibility?: VisibilityState;
}

export default function Video({ video, videoRef, showControls = true, visibility }: VideoProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const internalRef = useRef<HTMLVideoElement>(null);
  const activeRef = videoRef || internalRef;
  const controls = useVideoControls(activeRef);

  // Use provided visibility or track our own
  const ownVisibility = useMediaVisibility(containerRef);
  const { isVisible, shouldLoad } = visibility || ownVisibility;

  // Source is only attached while near the viewport, so off-screen videos
  // never download and far-away ones release their memory.
  const src = shouldLoad ? video.url ?? undefined : undefined;

  // Pause/play based on visibility
  useEffect(() => {
    const videoEl = activeRef.current;
    if (!videoEl || !src) return;

    if (isVisible) {
      videoEl.play().catch(() => {
        // Ignore autoplay failures (user hasn't interacted yet)
      });
    } else {
      videoEl.pause();
    }
  }, [isVisible, activeRef, src]);

  // After the source is removed, load() makes the browser drop the buffered media.
  // Deferred to idle time so it doesn't block scrolling.
  useEffect(() => {
    if (src) return;
    const id = requestIdleCallbackPolyfill(() => activeRef.current?.load(), { timeout: 500 });
    return () => cancelIdleCallbackPolyfill(id as number);
  }, [src, activeRef]);

  if (!video.url || video.mediaType !== 'video') return null;

  return (
    <div ref={containerRef} className="group relative w-full h-full overflow-hidden rounded-lg">
      {/* Layer 1 (bottom): LQIP blur placeholder */}
      {/* Uses GPU-accelerated blur via CSS class for better scroll perf */}
      {video.lqip && (
        <div
          className="absolute inset-0 z-10 lqip-blur"
          style={{
            backgroundImage: `url(${video.lqip})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        />
      )}

      {/* Layer 2 (middle): Thumbnail - covers LQIP when loaded, shown when deloaded */}
      {video.thumbnailUrl && (
        <img
          src={video.thumbnailUrl}
          alt=""
          className="absolute inset-0 w-full h-full object-cover z-20"
        />
      )}

      {/* Layer 3 (top): Video - covers thumbnail when playing */}
      <video
        ref={activeRef}
        muted
        loop
        className="absolute inset-0 w-full h-full object-cover z-30"
        playsInline
        preload="auto"
      >
        {src && <source src={src} type={video.mimeType ?? undefined} />}
      </video>

      {/* Layer 4: Custom controls overlay */}
      {showControls && src && (
        <VideoControls
          videoRef={activeRef}
          isPlaying={controls.isPlaying}
          isMuted={controls.isMuted}
          currentTime={controls.currentTime}
          duration={controls.duration}
          onPlayPause={controls.togglePlay}
          onMuteToggle={controls.toggleMute}
          onSeek={controls.seek}
          showVolumeSlider={true}
        />
      )}
    </div>
  );
}
