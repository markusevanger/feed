import sharp from 'sharp';
import exifReader from 'exif-reader';
import fs from 'fs/promises';
import path from 'path';
import type { ImageMetadata, VideoMetadata } from '@feed/shared';
import { execFileAsync, probe } from './transcode.js';

// Re-export types for backwards compatibility
export type { ImageMetadata, VideoMetadata } from '@feed/shared';

// Parse EXIF date format (YYYY:MM:DD HH:MM:SS) to ISO
function parseExifDate(exifDate: string | Date | undefined): string | undefined {
  if (!exifDate) return undefined;

  // If it's already a Date object
  if (exifDate instanceof Date) {
    return exifDate.toISOString();
  }

  try {
    // EXIF format: "2024:01:15 14:30:00"
    const [datePart, timePart] = exifDate.split(' ');
    if (!datePart) return undefined;
    const isoDate = datePart.replace(/:/g, '-');
    return timePart ? `${isoDate}T${timePart}` : isoDate;
  } catch {
    return undefined;
  }
}

// Convert GPS coordinates from EXIF format to decimal degrees
function parseGpsCoordinate(
  ref: string | undefined,
  coord: number[] | undefined
): number | undefined {
  if (!ref || !coord || coord.length < 3) return undefined;

  const [degrees, minutes, seconds] = coord;
  let decimal = degrees + minutes / 60 + seconds / 3600;

  if (ref === 'S' || ref === 'W') {
    decimal = -decimal;
  }

  return decimal;
}

// Format exposure time as a fraction string
function formatExposureTime(exposure: number | undefined): string | undefined {
  if (!exposure) return undefined;
  if (exposure >= 1) return `${exposure}s`;
  return `1/${Math.round(1 / exposure)}`;
}

export async function extractImageMetadata(buffer: Buffer): Promise<ImageMetadata> {
  // Get original metadata first (for EXIF data)
  const originalMetadata = await sharp(buffer).metadata();

  // Apply EXIF rotation and convert to buffer to get actual rotated dimensions
  const rotatedBuffer = await sharp(buffer).rotate().toBuffer();

  // Get metadata from the rotated image for correct dimensions
  const rotatedImage = sharp(rotatedBuffer);
  const rotatedMetadata = await rotatedImage.metadata();

  if (!rotatedMetadata.width || !rotatedMetadata.height) {
    throw new Error('Could not determine image dimensions');
  }

  // Generate LQIP (Low Quality Image Placeholder)
  const lqipBuffer = await rotatedImage
    .resize(20, 20, { fit: 'inside' })
    .jpeg({ quality: 50 })
    .blur(2)
    .toBuffer();

  const lqip = `data:image/jpeg;base64,${lqipBuffer.toString('base64')}`;

  const result: ImageMetadata = {
    width: rotatedMetadata.width,
    height: rotatedMetadata.height,
    aspectRatio: Number((rotatedMetadata.width / rotatedMetadata.height).toFixed(4)),
    lqip,
  };

  // Use original metadata for EXIF extraction (rotated buffer loses EXIF)
  const metadata = originalMetadata;

  // Extract EXIF data if available
  if (metadata.exif) {
    try {
      const exif = exifReader(metadata.exif);

      result.exif = {};

      // Date/time
      if (exif.Photo?.DateTimeOriginal || exif.Image?.DateTime) {
        result.exif.dateTime = parseExifDate(
          exif.Photo?.DateTimeOriginal || exif.Image?.DateTime
        );
        const offset = exif.Photo?.OffsetTimeOriginal || exif.Photo?.OffsetTime;
        if (offset && /^[+-]\d\d:\d\d$/.test(offset)) result.utcOffset = offset;
      }

      // Camera info
      if (exif.Image?.Make) {
        result.exif.cameraMake = String(exif.Image.Make).trim();
      }
      if (exif.Image?.Model) {
        result.exif.cameraModel = String(exif.Image.Model).trim();
      }

      // Lens info
      if (exif.Photo?.LensMake) {
        result.exif.lensMake = String(exif.Photo.LensMake).trim();
      }
      if (exif.Photo?.LensModel) {
        result.exif.lensModel = String(exif.Photo.LensModel).trim();
      }

      // Shooting settings
      if (exif.Photo?.FocalLength) {
        result.exif.focalLength = exif.Photo.FocalLength;
      }
      if (exif.Photo?.FNumber) {
        result.exif.aperture = exif.Photo.FNumber;
      }
      if (exif.Photo?.ISOSpeedRatings) {
        result.exif.iso = Array.isArray(exif.Photo.ISOSpeedRatings)
          ? exif.Photo.ISOSpeedRatings[0]
          : exif.Photo.ISOSpeedRatings;
      }
      if (exif.Photo?.ExposureTime) {
        result.exif.exposureTime = formatExposureTime(exif.Photo.ExposureTime);
      }

      // Clean up empty exif object
      if (Object.keys(result.exif).length === 0) {
        delete result.exif;
      }

      // GPS location
      if (exif.GPSInfo) {
        const lat = parseGpsCoordinate(
          exif.GPSInfo.GPSLatitudeRef,
          exif.GPSInfo.GPSLatitude as number[] | undefined
        );
        const lon = parseGpsCoordinate(
          exif.GPSInfo.GPSLongitudeRef,
          exif.GPSInfo.GPSLongitude as number[] | undefined
        );

        if (lat !== undefined && lon !== undefined) {
          result.location = { lat, lon };

          if (exif.GPSInfo.GPSAltitude !== undefined) {
            result.location.alt = exif.GPSInfo.GPSAltitude as number;
          }
        }
      }
    } catch (e) {
      // EXIF parsing failed, continue without it
      console.warn('EXIF parsing failed:', e);
    }
  }

  return result;
}

export async function extractVideoMetadata(
  filePath: string,
  mimeType: string
): Promise<VideoMetadata> {
  const result: VideoMetadata = {
    mimeType,
  };

  try {
    // Use ffprobe to extract video metadata
    const info = await probe(filePath);
    const videoStream = info.streams?.find(
      (s: { codec_type: string }) => s.codec_type === 'video'
    );

    if (videoStream) {
      // Phones store portrait video as landscape frames plus a rotation flag that players apply,
      // so report the size as displayed
      const rotation = Number(
        videoStream.side_data_list?.find((d: { rotation?: number }) => d.rotation !== undefined)?.rotation ??
          videoStream.tags?.rotate ??
          0
      );
      const sideways = Math.abs(rotation) % 180 === 90;
      result.width = sideways ? videoStream.height : videoStream.width;
      result.height = sideways ? videoStream.width : videoStream.height;
      result.codec = videoStream.codec_name;

      // Parse frame rate (usually in format "30/1" or "30000/1001")
      if (videoStream.r_frame_rate) {
        const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
        if (num && den) {
          result.frameRate = Math.round((num / den) * 100) / 100;
        }
      }

      // Determine orientation
      if (result.width && result.height) {
        result.orientation = result.width >= result.height ? 'horizontal' : 'vertical';
      }
    }

    // Get duration from format
    if (info.format?.duration) {
      result.duration = parseFloat(info.format.duration);
    }
  } catch (e) {
    // ffprobe not available or failed, return basic metadata
    console.warn('ffprobe failed, returning basic video metadata:', e);
  }

  return result;
}

export interface VideoThumbnailResult {
  thumbnailUrl: string;
  lqip: string;
  width: number;
  height: number;
  aspectRatio: number;
}

/**
 * Extract a thumbnail from a video file and generate LQIP
 * @param videoPath Path to the video file
 * @param outputDir Directory to save the thumbnail
 * @param publicUrl Base URL for the thumbnail
 * @returns Thumbnail URL and LQIP data
 */
export async function extractVideoThumbnail(
  videoPath: string,
  outputDir: string,
  publicUrl: string
): Promise<VideoThumbnailResult | null> {
  // Named after the video, so re-extracting reuses the file and deleting the video can find it
  const thumbnailFilename = `${path.parse(videoPath).name}.jpg`;
  const thumbnailPath = path.join(outputDir, thumbnailFilename);
  const grab = (at: string) =>
    execFileAsync('ffmpeg', ['-ss', at, '-i', videoPath, '-vframes', '1', '-q:v', '2', '-y', thumbnailPath]);

  try {
    // Frame at 1 second, or the first frame if the video is shorter (ffmpeg then writes nothing)
    // Using -ss before -i for faster seeking
    const exists = await fs.access(thumbnailPath).then(() => true, () => false);
    if (!exists) {
      try {
        await grab('1');
        await fs.access(thumbnailPath);
      } catch {
        await grab('0');
      }
    }

    // Read the thumbnail and process with sharp
    const thumbnailBuffer = await fs.readFile(thumbnailPath);
    const image = sharp(thumbnailBuffer);
    const metadata = await image.metadata();

    if (!metadata.width || !metadata.height) {
      throw new Error('Could not determine thumbnail dimensions');
    }

    // Generate LQIP (Low Quality Image Placeholder)
    const lqipBuffer = await image
      .resize(20, 20, { fit: 'inside' })
      .jpeg({ quality: 50 })
      .blur(2)
      .toBuffer();

    const lqip = `data:image/jpeg;base64,${lqipBuffer.toString('base64')}`;

    return {
      thumbnailUrl: `${publicUrl}/files/thumbnails/${thumbnailFilename}`,
      lqip,
      width: metadata.width,
      height: metadata.height,
      aspectRatio: Number((metadata.width / metadata.height).toFixed(4)),
    };
  } catch (e) {
    console.warn('Failed to extract video thumbnail:', e);
    // Clean up partial thumbnail if it exists
    try {
      await fs.unlink(thumbnailPath);
    } catch {
      // Ignore cleanup errors
    }
    return null;
  }
}
