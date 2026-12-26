"use client"

import { useEffect, useRef } from 'react'
import Image from 'next/image'
import LikeButton from "./LikeButton";
import MetadataDialog from "./MetadataDialog";
import Video from "./Video";
import { MediaLightbox } from "./MediaLightbox";
import { cn } from "@/lib/utils";
import { useMediaVisibility } from "@/hooks/useMediaVisibility";
import { useDepixelate } from "@/hooks/useDepixelate";
import type { SelfHostedMedia } from "../../sanity.types";

// Re-export types for use in other components
export type { SelfHostedMedia };

interface MediaWrapperProps {
  children: React.ReactNode;
  createdAt?: Date;
  metadata?: SelfHostedMedia;
  className?: string;
  style?: React.CSSProperties;
}

// Size and position come from the organic layout's CSS vars (globals.css, .feed-media).
// isolate: each item's z-indexed layers (LQIP, depixelate canvas, media) stay inside it, so
// neighbours (and their shadows) don't interleave while loading
export function MediaWrapper({ children, createdAt, metadata, className, style }: MediaWrapperProps) {
  return (
    <div style={style} className={cn("relative isolate overflow-hidden rounded-lg", className)}>
      {children}
      {metadata && metadata.mediaType === 'image' && (
        <MetadataDialog
          media={metadata}
          createdAt={createdAt}
        />
      )}
      {metadata?.url && <LikeButton url={metadata.url} />}
    </div>
  );
}

interface FeedMediaProps {
  media: SelfHostedMedia;
  /** Organic layout CSS vars (organicLayout in grid-layout.ts) */
  style?: React.CSSProperties;
}

export default function FeedMedia({ media, style }: FeedMediaProps) {
  // Skip if no URL (media not yet uploaded)
  if (!media.url) return null;

  if (media.mediaType === 'image') {
    return <FeedImage media={media} style={style} />;
  }

  // Video
  return <FeedVideo media={media} style={style} />;
}

function FeedImage({ media, style }: FeedMediaProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { shouldLoad: showImage } = useMediaVisibility(containerRef);
  const { canvasRef, revealed, start, reset } = useDepixelate();

  // Deloaded: forget the reveal so the image depixelates again when it comes back
  useEffect(() => {
    if (!showImage) reset();
  }, [showImage, reset]);

  const dateTimeOriginal = media.exif?.dateTime;
  const createdAt = dateTimeOriginal ? new Date(dateTimeOriginal) : undefined;

  const width = media.width || 800;
  const height = media.height || 600;

  return (
    <MediaWrapper
      createdAt={createdAt}
      metadata={media}
      style={style}
    >
      <div ref={containerRef} className="relative w-full h-full">
        {/* LQIP placeholder - always visible as background, as hard pixels */}
        {media.lqip && (
          <div
            className="absolute inset-0 z-0 rounded-lg lqip-pixel"
            style={{
              backgroundImage: `url(${media.lqip})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }}
          />
        )}

        {/* Depixelate animation, between the LQIP and the image */}
        <canvas
          ref={canvasRef}
          width={0}
          height={0}
          aria-hidden
          className="absolute inset-0 z-[5] w-full h-full [image-rendering:pixelated]"
        />

        {/* Image - conditionally rendered based on visibility */}
        {showImage && (
          <MediaLightbox
            type="image"
            src={media.url!}
            alt={media.alt || "Image"}
            width={width}
            height={height}
            lqip={media.lqip || undefined}
          >
            <Image
              className={cn(
                "relative z-10 rounded-lg w-full h-full object-cover transition-opacity duration-150 ease-[cubic-bezier(0.23,0.82,0.38,1.01)]",
                revealed ? "opacity-100" : "opacity-0"
              )}
              alt={media.alt || "Image"}
              src={media.url!}
              width={width}
              height={height}
              loading="eager" // We control lazy loading via IntersectionObserver
              onLoad={(e) => start(e.currentTarget)}
            />
          </MediaLightbox>
        )}

        {/* Show LQIP in lightbox trigger area when image is deloaded */}
        {!showImage && (
          <MediaLightbox
            type="image"
            src={media.url!}
            alt={media.alt || "Image"}
            width={width}
            height={height}
            lqip={media.lqip || undefined}
          >
            <div className="relative z-10 w-full h-full" />
          </MediaLightbox>
        )}
      </div>
    </MediaWrapper>
  );
}

function FeedVideo({ media, style }: FeedMediaProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  return (
    <div style={style} className="relative isolate overflow-hidden rounded-lg">
      <MediaLightbox
        type="video"
        src={media.url!}
        mimeType={media.mimeType || undefined}
        videoRef={videoRef}
      >
        <Video video={media} videoRef={videoRef} showControls={false} />
      </MediaLightbox>
      <LikeButton url={media.url!} />
    </div>
  );
}
