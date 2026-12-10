"use client"

import { useEffect, useRef } from 'react'
import Image from 'next/image'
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

const isHorizontal = (aspectRatio: number) => aspectRatio > 1;

// Helper for Tailwind static analysis - explicit classes required
const getSpanClass = (span: number) => {
  switch (span) {
    case 1: return "lg:col-span-1";
    case 2: return "lg:col-span-2";
    case 3: return "lg:col-span-3";
    default: return "lg:col-span-1";
  }
};

// Desktop: Fixed row height for grid alignment
// Mobile: Use aspect ratio for natural sizing
const ROW_HEIGHT_DESKTOP = "lg:h-[32rem]";

// isolate: each item's z-indexed layers (LQIP, depixelate canvas, media) stay inside it, so items
// that overlap in the float/organic layouts don't interleave while loading
export function MediaWrapper({ children, createdAt, metadata, className, style, aspectRatio }: MediaWrapperProps & { aspectRatio?: number }) {
  // Mobile: use aspect ratio for natural height, Desktop: fixed height for grid
  const mobileAspectClass = aspectRatio
    ? aspectRatio > 1
      ? "aspect-video" // horizontal: 16:9
      : "aspect-[3/4]" // vertical: 3:4 (shorter than 9:16 to avoid too tall)
    : "aspect-video";

  return (
    <div style={style} className={cn(`relative isolate w-full overflow-hidden rounded-lg`, mobileAspectClass, ROW_HEIGHT_DESKTOP, className)}>
      {children}
      {metadata && metadata.mediaType === 'image' && (
        <MetadataDialog
          media={metadata}
          createdAt={createdAt}
        />
      )}
    </div>
  );
}

interface FeedMediaProps {
  media: SelfHostedMedia;
  /** Override the column span (used by grid layout algorithm) */
  colSpan?: 1 | 2 | 3;
  /** Float layout CSS vars (floatVars in grid-layout.ts) */
  style?: React.CSSProperties;
}

export default function FeedMedia({ media, colSpan, style }: FeedMediaProps) {
  // Skip if no URL (media not yet uploaded)
  if (!media.url) return null;

  if (media.mediaType === 'image') {
    return <FeedImage media={media} colSpan={colSpan} style={style} />;
  }

  // Video
  return <FeedVideo media={media} colSpan={colSpan} style={style} />;
}

function FeedImage({ media, colSpan, style }: FeedMediaProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { shouldLoad: showImage } = useMediaVisibility(containerRef);
  const { canvasRef, revealed, start, reset } = useDepixelate();

  // Deloaded: forget the reveal so the image depixelates again when it comes back
  useEffect(() => {
    if (!showImage) reset();
  }, [showImage, reset]);

  const dateTimeOriginal = media.exif?.dateTime;
  const createdAt = dateTimeOriginal ? new Date(dateTimeOriginal) : undefined;

  const horizontal = isHorizontal(media.aspectRatio || 1);
  const width = media.width || 800;
  const height = media.height || 600;

  // Use provided colSpan or fall back to natural sizing
  const spanClass = colSpan
    ? getSpanClass(colSpan)
    : horizontal ? "lg:col-span-2" : "lg:col-span-1";

  return (
    <MediaWrapper
      createdAt={createdAt}
      metadata={media}
      className={spanClass}
      style={style}
      aspectRatio={media.aspectRatio || 1}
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

function FeedVideo({ media, colSpan, style }: FeedMediaProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const horizontal = media.orientation === 'horizontal';

  // Use provided colSpan or fall back to natural sizing
  const spanClass = colSpan
    ? getSpanClass(colSpan)
    : horizontal ? "lg:col-span-2" : "lg:col-span-1";

  // Mobile: use aspect ratio for natural height
  const mobileAspectClass = horizontal ? "aspect-video" : "aspect-[3/4]";

  return (
    <div style={style} className={cn(
      "relative isolate w-full overflow-hidden rounded-lg",
      mobileAspectClass,
      ROW_HEIGHT_DESKTOP,
      spanClass,
    )}>
      <MediaLightbox
        type="video"
        src={media.url!}
        mimeType={media.mimeType || undefined}
        videoRef={videoRef}
      >
        <Video video={media} videoRef={videoRef} showControls={false} />
      </MediaLightbox>
    </div>
  );
}
