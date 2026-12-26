import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import { statfs } from 'fs/promises';
import { createReadStream } from 'fs';
import { createHash, timingSafeEqual } from 'crypto';
import { pipeline } from 'stream/promises';
import { nanoid } from 'nanoid';
import { fileTypeFromFile } from 'file-type';
import sharp from 'sharp';
import { extractImageMetadata, extractVideoMetadata, extractVideoThumbnail } from './metadata.js';
import {
  analyzeVideoCodecs,
  needsTranscoding,
  transcodeVideo,
  checkFfmpegAvailable,
  cleanupOrphanedTempFiles,
} from './transcode.js';

const app = express();

// Trust proxy (required when behind reverse proxy like Coolify/Traefik)
app.set('trust proxy', 1);

// Configuration
const PORT = process.env.PORT || 3001;
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;
const API_KEY = process.env.API_KEY;
const MIN_FREE_SPACE_MB = parseInt(process.env.MIN_FREE_SPACE_MB || '500', 10);

// Server instance for graceful shutdown
let server: ReturnType<typeof app.listen>;

// Allowed MIME types. No HEIC: sharp's prebuilt libvips can't decode it and most browsers can't
// show it (the iOS Shortcut converts HEIC to JPEG before upload).
const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-msvideo',
  'video/vnd.avi', // what file-type reports for .avi
  'video/x-matroska',
  'video/matroska', // what file-type reports for .mkv
]);

const VIDEO_MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mkv': 'video/x-matroska',
};

/** Mime type of a stored video, from its extension (a .mov may have been rewrapped as .mp4) */
function videoMimeType(filename: string): string {
  return VIDEO_MIME_BY_EXT[path.extname(filename).toLowerCase()] || 'video/mp4';
}

// Uploads stream to disk here (same volume as the media, so a rename moves them for free)
const INCOMING_DIR = path.join(UPLOAD_DIR, '.incoming');

// Ensure upload directories exist
async function ensureDirectories() {
  await fs.mkdir(path.join(UPLOAD_DIR, 'images'), { recursive: true });
  await fs.mkdir(path.join(UPLOAD_DIR, 'videos'), { recursive: true });
  await fs.mkdir(path.join(UPLOAD_DIR, 'thumbnails'), { recursive: true });
  await fs.mkdir(path.join(UPLOAD_DIR, '.thumb-cache'), { recursive: true });
  // Anything left here is from uploads cut short by a restart
  await fs.rm(INCOMING_DIR, { recursive: true, force: true });
  await fs.mkdir(INCOMING_DIR, { recursive: true });
}

// Hash index for duplicate detection
interface HashEntry {
  hash: string;
  filename: string;
  type: 'image' | 'video';
  url: string;
}

const HASH_INDEX_FILE = path.join(UPLOAD_DIR, '.hash-index.json');
let hashIndex: Map<string, HashEntry> = new Map();

// Load hash index from disk
async function loadHashIndex(): Promise<void> {
  let data: string;
  try {
    data = await fs.readFile(HASH_INDEX_FILE, 'utf-8');
  } catch {
    // Index doesn't exist yet, start fresh
    hashIndex = new Map();
    return;
  }
  try {
    const entries: HashEntry[] = JSON.parse(data);
    hashIndex = new Map(entries.map((e) => [e.hash, e]));
    console.log(`Loaded ${hashIndex.size} entries from hash index`);
  } catch (error) {
    // Keep the broken file for inspection instead of silently overwriting it
    const backup = `${HASH_INDEX_FILE}.corrupt-${Date.now()}`;
    await fs.rename(HASH_INDEX_FILE, backup).catch(() => {});
    console.error(`Hash index unreadable, moved to ${backup}; duplicate detection starts empty`, error);
    hashIndex = new Map();
  }
}

// Save hash index to disk: one save at a time, written to a temp file and renamed into place,
// so concurrent uploads or a crash mid-write can't leave half a file
let saveQueue: Promise<void> = Promise.resolve();
function saveHashIndex(): Promise<void> {
  const write = async () => {
    const tmp = `${HASH_INDEX_FILE}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(Array.from(hashIndex.values()), null, 2));
    await fs.rename(tmp, HASH_INDEX_FILE);
  };
  saveQueue = saveQueue.then(write, write);
  return saveQueue;
}

// Add entry to hash index
async function addToHashIndex(entry: HashEntry): Promise<void> {
  hashIndex.set(entry.hash, entry);
  await saveHashIndex();
}

// Remove entry from hash index by filename
async function removeFromHashIndex(filename: string): Promise<void> {
  for (const [hash, entry] of hashIndex.entries()) {
    if (entry.filename === filename) {
      hashIndex.delete(hash);
      break;
    }
  }
  await saveHashIndex();
}

// SHA-256 of a file, streamed so large videos never sit in memory
async function hashFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), hash);
  return hash.digest('hex');
}

// Check if file is a duplicate
function findDuplicate(hash: string): HashEntry | undefined {
  return hashIndex.get(hash);
}

// Get disk space info
async function getDiskSpace(): Promise<{
  total: number;
  free: number;
  used: number;
  usedPercent: number;
}> {
  try {
    const stats = await statfs(UPLOAD_DIR);
    const total = stats.blocks * stats.bsize;
    const free = stats.bavail * stats.bsize;
    const used = total - free;
    return {
      total,
      free,
      used,
      usedPercent: Math.round((used / total) * 100 * 10) / 10,
    };
  } catch {
    return { total: 0, free: 0, used: 0, usedPercent: 0 };
  }
}

// Space promised to uploads still processing, so parallel uploads don't all pass the same check
let reservedBytes = 0;

// Check if there's enough disk space
async function hasEnoughSpace(requiredBytes: number): Promise<boolean> {
  const { free } = await getDiskSpace();
  const minFreeBytes = MIN_FREE_SPACE_MB * 1024 * 1024;
  return free - reservedBytes - requiredBytes > minFreeBytes;
}

// Video processing runs at most this many ffmpeg jobs at once; a 20-video phone share queues
// instead of starting 20 encodes. ponytail: in-process queue, fine for one server instance.
const MAX_VIDEO_JOBS = 2;
let videoJobs = 0;
const videoWaiters: Array<() => void> = [];
async function withVideoSlot<T>(job: () => Promise<T>): Promise<T> {
  if (videoJobs >= MAX_VIDEO_JOBS) await new Promise<void>((resolve) => videoWaiters.push(resolve));
  videoJobs++;
  try {
    return await job();
  } finally {
    videoJobs--;
    videoWaiters.shift()?.();
  }
}

// Get directory size recursively
async function getDirectorySize(dirPath: string): Promise<number> {
  let size = 0;
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isFile()) {
        const stat = await fs.stat(fullPath);
        size += stat.size;
      } else if (entry.isDirectory()) {
        size += await getDirectorySize(fullPath);
      }
    }
  } catch {
    // Directory doesn't exist
  }
  return size;
}

// Format bytes to human readable
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

// Security headers
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false, // Disable CSP for media serving
  })
);

// Request logging
app.use(
  morgan('combined', {
    skip: (req) => req.url === '/health', // Skip health checks
  })
);

// Rate limiting for upload endpoint
const uploadLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 100, // 100 uploads per minute (phone shares can send 20+ items at once)
  message: { error: 'Too many uploads, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiting for general API
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 100,
  message: { error: 'Too many requests, please try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Multer streams uploads to disk: memory storage held up to 500MB per file in RAM
const upload = multer({
  storage: multer.diskStorage({
    destination: INCOMING_DIR,
    filename: (_req, _file, cb) => cb(null, nanoid(16)),
  }),
  limits: {
    fileSize: 500 * 1024 * 1024, // 500MB max
  },
});

// CORS - allow Sanity Studio origins
app.use(
  cors({
    origin: true,
    credentials: true,
  })
);

// The Shortcut's last step, passed on to the site: the phone then only needs this server, since Vercel is
// unreliable from China. Same key on both. Before express.json(), whose 100 kB is too little for the placeholders.
const SHARE_URL = 'https://feed.markusevanger.no/api/share';
app.post('/share', authenticate, apiLimiter, express.text({ type: () => true, limit: '4mb' }), async (req, res) => {
  try {
    const response = await fetch(`${SHARE_URL}${new URL(req.originalUrl, 'http://localhost').search}`, {
      method: 'POST',
      headers: { authorization: req.headers.authorization ?? '', 'content-type': 'application/json' },
      body: req.body,
      signal: AbortSignal.timeout(60_000),
    });
    res.status(response.status).type(response.headers.get('content-type') ?? 'text/plain').send(await response.text());
  } catch (error) {
    console.error('Share: could not reach the site', error);
    res.status(502).json({ error: 'Could not reach the site. Check /live before trying again' });
  }
});

// The Shortcut's connection test: times a 1 MB body as it arrives, for 8 seconds at most, so a slow connection
// gets an answer too. Checks the key and the site on the way
app.post('/speed', authenticate, apiLimiter, async (req, res) => {
  const start = performance.now();
  const site = fetch(new URL('/live', SHARE_URL), { method: 'HEAD', signal: AbortSignal.timeout(5_000) })
    .then((response) => response.ok, () => false);
  let bytes = 0;
  // Not `for await`: leaving that early closes the connection, and the answer with it
  req.on('data', (chunk: Buffer) => (bytes += chunk.length));
  const finished = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 8_000);
    req.on('close', () => {
      clearTimeout(timer);
      resolve(req.complete);
    });
  });
  if (!finished && req.destroyed) return; // The phone hung up
  const perSecond = bytes / Math.max((performance.now() - start) / 1000, 0.001);
  const time = (megabytes: number) => {
    const seconds = Math.ceil((megabytes * 1e6) / Math.max(perSecond, 1));
    return seconds < 90 ? `${seconds} sec` : `${Math.round(seconds / 60)} min`;
  };
  res.json({
    message: [
      ...(finished ? [] : ['TOO SLOW. Switch between Wi-Fi and eSIM']),
      `Upload speed: ${((perSecond * 8) / 1e6).toFixed(1)} Mbps`,
      `10 photos (30 MB): about ${time(30)}`,
      `Video (100 MB): about ${time(100)}`,
      `Site: ${(await site) ? 'OK' : 'not answering, the post may fail'}`,
    ].join('\n'),
  });
});

app.use(express.json());

// API Key authentication middleware
function authenticate(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (!API_KEY) {
    return next();
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing authorization header' });
  }

  const token = Buffer.from(authHeader.slice(7));
  const key = Buffer.from(API_KEY);
  if (token.length !== key.length || !timingSafeEqual(token, key)) {
    return res.status(403).json({ error: 'Invalid API key' });
  }

  next();
}

// Health check (no rate limiting)
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Stats endpoint - disk space and file counts
app.get('/stats', authenticate, apiLimiter, async (_req, res) => {
  try {
    const disk = await getDiskSpace();
    const imagesSize = await getDirectorySize(path.join(UPLOAD_DIR, 'images'));
    const videosSize = await getDirectorySize(path.join(UPLOAD_DIR, 'videos'));

    // Count files
    let imageCount = 0;
    let videoCount = 0;
    try {
      const imageFiles = await fs.readdir(path.join(UPLOAD_DIR, 'images'));
      imageCount = imageFiles.filter((f) => !f.includes('_temp')).length;
    } catch {
      /* empty */
    }
    try {
      const videoFiles = await fs.readdir(path.join(UPLOAD_DIR, 'videos'));
      videoCount = videoFiles.filter((f) => !f.includes('_temp')).length;
    } catch {
      /* empty */
    }

    res.json({
      disk: {
        total: disk.total,
        totalFormatted: formatBytes(disk.total),
        free: disk.free,
        freeFormatted: formatBytes(disk.free),
        used: disk.used,
        usedFormatted: formatBytes(disk.used),
        usedPercent: disk.usedPercent,
      },
      storage: {
        images: {
          count: imageCount,
          size: imagesSize,
          sizeFormatted: formatBytes(imagesSize),
        },
        videos: {
          count: videoCount,
          size: videosSize,
          sizeFormatted: formatBytes(videosSize),
        },
        total: {
          count: imageCount + videoCount,
          size: imagesSize + videosSize,
          sizeFormatted: formatBytes(imagesSize + videosSize),
        },
      },
      config: {
        minFreeSpaceMB: MIN_FREE_SPACE_MB,
        maxFileSizeMB: 500,
        publicUrl: PUBLIC_URL,
      },
    });
  } catch (error) {
    console.error('Stats error:', error);
    res.status(500).json({ error: 'Failed to get stats' });
  }
});

// Upload endpoint
app.post(
  '/upload',
  authenticate,
  uploadLimiter,
  upload.single('file'),
  async (req, res) => {
    // Where the upload currently sits; removed in finally unless it was moved into place
    const incomingPath = req.file?.path;
    let reserved = 0;
    try {
      if (!req.file || !incomingPath) {
        return res.status(400).json({ error: 'No file provided' });
      }

      const { originalname, size } = req.file;

      // File type from the actual content only. The client's mime type and filename are never
      // used: the extension below comes from the detected type, so no client text reaches a path.
      const detectedType = await fileTypeFromFile(incomingPath);
      const actualMimeType = detectedType?.mime;

      if (actualMimeType === 'image/heic' || actualMimeType === 'image/heif') {
        return res.status(415).json({
          error: 'HEIC is not supported, upload JPEG instead',
          detected: actualMimeType,
        });
      }

      const isImage = !!actualMimeType && ALLOWED_IMAGE_TYPES.has(actualMimeType);
      const isVideo = !!actualMimeType && ALLOWED_VIDEO_TYPES.has(actualMimeType);

      if (!detectedType || !actualMimeType || (!isImage && !isVideo)) {
        return res.status(400).json({
          error: 'Unsupported file type',
          detected: actualMimeType ?? 'unknown',
          allowed: {
            images: Array.from(ALLOWED_IMAGE_TYPES),
            videos: Array.from(ALLOWED_VIDEO_TYPES),
          },
        });
      }

      // Check for duplicate using content hash
      const contentHash = await hashFile(incomingPath);
      const existingFile = findDuplicate(contentHash);

      if (existingFile) {
        // File already exists, return the existing URL
        console.log(`Duplicate detected for ${originalname}, returning existing: ${existingFile.url}`);

        // Re-extract metadata for the response (lightweight for images)
        const subdir = existingFile.type === 'image' ? 'images' : 'videos';
        const filePath = path.join(UPLOAD_DIR, subdir, existingFile.filename);
        // The stored file's type, not this upload's: a .mov upload is stored as .mp4
        const storedMimeType =
          existingFile.type === 'video' ? videoMimeType(existingFile.filename) : actualMimeType;

        let metadata: Record<string, unknown> = { type: existingFile.type };
        try {
          if (existingFile.type === 'image') {
            const fileBuffer = await fs.readFile(filePath);
            const imageMetadata = await extractImageMetadata(fileBuffer);
            metadata = { ...imageMetadata, type: 'image' };
          } else {
            const videoMetadata = await extractVideoMetadata(filePath, storedMimeType);
            // Extract thumbnail for duplicate video
            const thumbnailDir = path.join(UPLOAD_DIR, 'thumbnails');
            const thumbnailResult = await extractVideoThumbnail(filePath, thumbnailDir, PUBLIC_URL);
            metadata = {
              ...videoMetadata,
              type: 'video',
              ...(thumbnailResult && {
                thumbnailUrl: thumbnailResult.thumbnailUrl,
                lqip: thumbnailResult.lqip,
              }),
            };
          }
        } catch {
          // If metadata extraction fails, continue with basic info
        }

        return res.json({
          success: true,
          duplicate: true,
          id: path.basename(existingFile.filename, path.extname(existingFile.filename)),
          url: existingFile.url,
          originalFilename: originalname,
          ...metadata,
          mimeType: storedMimeType,
          size,
        });
      }

      // The upload already sits on this disk; videos need room for a transcoded copy on top
      const extraSpace = isVideo ? size * 1.5 : 0;
      if (!(await hasEnoughSpace(extraSpace))) {
        return res.status(507).json({
          error: 'Insufficient storage space',
          message: `Server requires at least ${MIN_FREE_SPACE_MB}MB free space`,
        });
      }
      reserved = extraSpace;
      reservedBytes += reserved;

      const ext = `.${detectedType.ext}`;
      const id = nanoid(12);
      const subdir = isImage ? 'images' : 'videos';

      let metadata: Record<string, unknown> = {};
      let finalFilename: string;
      let finalMimeType: string = actualMimeType;

      if (isImage) {
        // Images: extract metadata, then move the untouched original into place
        const imageMetadata = await extractImageMetadata(await fs.readFile(incomingPath));
        metadata = {
          ...imageMetadata,
          type: 'image',
        };
        finalFilename = `${id}${ext}`;
        await fs.rename(incomingPath, path.join(UPLOAD_DIR, subdir, finalFilename));
      } else {
        // Videos: move to temp, analyze, transcode if needed (queued, see MAX_VIDEO_JOBS)
        const tempFilename = `${id}_temp${ext}`;
        const tempPath = path.join(UPLOAD_DIR, 'videos', tempFilename);
        await fs.rename(incomingPath, tempPath);

        try {
          ({ metadata, finalFilename, finalMimeType } = await withVideoSlot(async () => {
            // Analyze codecs to determine if transcoding is needed
            const codecInfo = await analyzeVideoCodecs(tempPath);
            console.log(`Video codec info for ${originalname}:`, codecInfo);

            let filename: string;
            let mimeType = actualMimeType;
            let transcoded = false;
            if (needsTranscoding(codecInfo)) {
              // Transcode to MP4/H.264
              console.log(`Transcoding ${originalname} to MP4/H.264...`);
              filename = `${id}.mp4`;
              const transcodeResult = await transcodeVideo(
                tempPath,
                path.join(UPLOAD_DIR, 'videos', filename),
                codecInfo.canRemux
              );
              console.log(`Transcoding complete: ${transcodeResult.transcoded}`);
              mimeType = 'video/mp4';
              transcoded = true;
            } else {
              // No transcoding needed, rename temp to final
              console.log(`No transcoding needed for ${originalname}`);
              filename = `${id}${ext}`;
              await fs.rename(tempPath, path.join(UPLOAD_DIR, 'videos', filename));
            }

            const finalPath = path.join(UPLOAD_DIR, 'videos', filename);
            const videoMetadata = await extractVideoMetadata(finalPath, mimeType);
            const thumbnailDir = path.join(UPLOAD_DIR, 'thumbnails');
            const thumbnailResult = await extractVideoThumbnail(finalPath, thumbnailDir, PUBLIC_URL);

            return {
              finalFilename: filename,
              finalMimeType: mimeType,
              metadata: {
                ...videoMetadata,
                type: 'video',
                transcoded,
                ...(transcoded && { originalMimeType: actualMimeType }),
                ...(thumbnailResult && {
                  thumbnailUrl: thumbnailResult.thumbnailUrl,
                  lqip: thumbnailResult.lqip,
                }),
              } as Record<string, unknown>,
            };
          }));
        } catch (transcodeError) {
          // Clean up temp file on error
          await fs.unlink(tempPath).catch(() => {});
          throw transcodeError;
        }
      }

      // Build response
      const url = `${PUBLIC_URL}/files/${subdir}/${finalFilename}`;

      // Add to hash index for future duplicate detection
      await addToHashIndex({
        hash: contentHash,
        filename: finalFilename,
        type: isImage ? 'image' : 'video',
        url,
      });

      res.json({
        success: true,
        id,
        url,
        originalFilename: originalname,
        mimeType: finalMimeType,
        size,
        ...metadata,
      });
    } catch (error) {
      console.error('Upload error:', error);
      res.status(500).json({
        error: 'Upload failed',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      reservedBytes -= reserved;
      if (incomingPath) await fs.rm(incomingPath, { force: true });
    }
  }
);

// Get metadata for a specific file by URL
app.post('/metadata', authenticate, apiLimiter, async (req, res) => {
  try {
    const { url, type } = req.body;

    if (!url || !type) {
      return res.status(400).json({ error: 'Missing url or type parameter' });
    }

    // Extract filename from URL
    const urlPattern = new RegExp(`/files/(images|videos)/([^/]+)$`);
    const match = url.match(urlPattern);

    if (!match) {
      return res.status(400).json({ error: 'Invalid media URL format' });
    }

    const [, subdir, filename] = match;
    const filePath = path.join(UPLOAD_DIR, subdir, filename);

    // Check if file exists
    try {
      await fs.access(filePath);
    } catch {
      return res.status(404).json({ error: 'File not found' });
    }

    const stat = await fs.stat(filePath);
    const id = path.basename(filename, path.extname(filename));

    if (type === 'image') {
      const buffer = await fs.readFile(filePath);
      const imageMetadata = await extractImageMetadata(buffer);

      res.json({
        success: true,
        id,
        url,
        filename,
        size: stat.size,
        type: 'image',
        ...imageMetadata,
      });
    } else if (type === 'video') {
      const mimeType = videoMimeType(filename);

      const videoMetadata = await extractVideoMetadata(filePath, mimeType);

      // Extract thumbnail
      const thumbnailDir = path.join(UPLOAD_DIR, 'thumbnails');
      const thumbnailResult = await extractVideoThumbnail(filePath, thumbnailDir, PUBLIC_URL);

      res.json({
        success: true,
        id,
        url,
        filename,
        size: stat.size,
        type: 'video',
        ...videoMetadata,
        mimeType, // Override mimeType from videoMetadata with our detected one
        ...(thumbnailResult && {
          thumbnailUrl: thumbnailResult.thumbnailUrl,
          lqip: thumbnailResult.lqip,
        }),
      });
    } else {
      return res.status(400).json({ error: 'Invalid type parameter' });
    }
  } catch (error) {
    console.error('Metadata error:', error);
    res.status(500).json({ error: 'Failed to extract metadata' });
  }
});

// List all files endpoint
app.get('/list', authenticate, apiLimiter, async (_req, res) => {
  try {
    const images: Array<{
      id: string;
      filename: string;
      url: string;
      type: 'image';
      mtime: Date;
      size: number;
    }> = [];
    const videos: Array<{
      id: string;
      filename: string;
      url: string;
      type: 'video';
      mtime: Date;
      size: number;
    }> = [];

    // Read images directory
    const imageDir = path.join(UPLOAD_DIR, 'images');
    try {
      const imageFiles = await fs.readdir(imageDir);
      for (const filename of imageFiles) {
        if (filename.includes('_temp')) continue; // still processing
        const filePath = path.join(imageDir, filename);
        const stat = await fs.stat(filePath);
        const id = path.basename(filename, path.extname(filename));
        images.push({
          id,
          filename,
          url: `${PUBLIC_URL}/files/images/${filename}`,
          type: 'image',
          mtime: stat.mtime,
          size: stat.size,
        });
      }
    } catch {
      // Directory might not exist yet
    }

    // Read videos directory
    const videoDir = path.join(UPLOAD_DIR, 'videos');
    try {
      const videoFiles = await fs.readdir(videoDir);
      for (const filename of videoFiles) {
        if (filename.includes('_temp')) continue; // still being transcoded, not deletable media
        const filePath = path.join(videoDir, filename);
        const stat = await fs.stat(filePath);
        const id = path.basename(filename, path.extname(filename));
        videos.push({
          id,
          filename,
          url: `${PUBLIC_URL}/files/videos/${filename}`,
          type: 'video',
          mtime: stat.mtime,
          size: stat.size,
        });
      }
    } catch {
      // Directory might not exist yet
    }

    // Sort by modification time (newest first)
    images.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    videos.sort((a, b) => b.mtime.getTime() - a.mtime.getTime());

    res.set('Cache-Control', 'no-store');
    res.json({
      images,
      videos,
      total: images.length + videos.length,
    });
  } catch (error) {
    console.error('List error:', error);
    res.status(500).json({ error: 'Failed to list files' });
  }
});

// Delete endpoint
app.delete(
  '/files/:type/:filename',
  authenticate,
  apiLimiter,
  async (req, res) => {
    try {
      const type = req.params.type as string;
      const filename = req.params.filename as string;

      if (type !== 'images' && type !== 'videos') {
        return res.status(400).json({ error: 'Invalid file type' });
      }

      // Sanitize filename to prevent directory traversal
      const sanitizedFilename = path.basename(filename);
      const filePath = path.join(UPLOAD_DIR, type, sanitizedFilename);

      await fs.unlink(filePath);

      // Remove from hash index
      await removeFromHashIndex(sanitizedFilename);

      // Derived files: a video's poster frame, an image's resized /thumb copies
      if (type === 'videos') {
        const poster = `${path.parse(sanitizedFilename).name}.jpg`;
        await fs.rm(path.join(UPLOAD_DIR, 'thumbnails', poster), { force: true });
      } else {
        const cacheDir = path.join(UPLOAD_DIR, '.thumb-cache');
        const cached = await fs.readdir(cacheDir).catch(() => [] as string[]);
        await Promise.all(
          cached
            .filter((f) => f.startsWith(`images_${sanitizedFilename}_w`))
            .map((f) => fs.rm(path.join(cacheDir, f), { force: true }))
        );
      }

      res.json({ success: true, deleted: filename });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return res.status(404).json({ error: 'File not found' });
      }
      console.error('Delete error:', error);
      res.status(500).json({ error: 'Delete failed' });
    }
  }
);

// Thumbnail endpoint - resized images on the fly with disk cache
app.get('/thumb/:type/:filename', async (req, res) => {
  try {
    const type = req.params.type as string;
    const filename = req.params.filename as string;
    if (type !== 'images' && type !== 'thumbnails') {
      return res.status(400).json({ error: 'Invalid type for thumbnails' });
    }

    const width = Math.min(Math.max(parseInt(req.query.w as string) || 200, 32), 800);
    const sanitizedFilename = path.basename(filename);
    const sourcePath = path.join(UPLOAD_DIR, type, sanitizedFilename);

    // Check source exists
    try {
      await fs.access(sourcePath);
    } catch {
      return res.status(404).json({ error: 'File not found' });
    }

    // Check cache
    const cacheKey = `${type}_${sanitizedFilename}_w${width}`;
    const cachePath = path.join(UPLOAD_DIR, '.thumb-cache', cacheKey + '.webp');

    try {
      const cached = await fs.readFile(cachePath);
      res.set('Content-Type', 'image/webp');
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(cached);
    } catch {
      // Not cached, generate
    }

    const buffer = await sharp(sourcePath)
      .resize(width, undefined, { withoutEnlargement: true })
      .webp({ quality: 70 })
      .toBuffer();

    // Write cache (non-blocking)
    fs.writeFile(cachePath, buffer).catch(() => {});

    res.set('Content-Type', 'image/webp');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(buffer);
  } catch (error) {
    console.error('Thumbnail error:', error);
    res.status(500).json({ error: 'Failed to generate thumbnail' });
  }
});

// Static file serving
app.use(
  '/files',
  express.static(UPLOAD_DIR, {
    maxAge: '1y',
    immutable: true,
    etag: true,
    lastModified: true,
  })
);

// Graceful shutdown handler
function gracefulShutdown(signal: string) {
  console.log(`\n${signal} received. Starting graceful shutdown...`);

  server.close((err) => {
    if (err) {
      console.error('Error during shutdown:', err);
      process.exit(1);
    }
    console.log('Server closed. Exiting.');
    process.exit(0);
  });

  // Force exit after 10 seconds if graceful shutdown fails
  setTimeout(() => {
    console.error('Forcefully shutting down after timeout');
    process.exit(1);
  }, 10000);
}

// Start server
async function start() {
  await ensureDirectories();

  // Load hash index for duplicate detection
  await loadHashIndex();

  // Check FFmpeg availability for video transcoding
  const ffmpegAvailable = await checkFfmpegAvailable();
  if (!ffmpegAvailable) {
    console.warn('WARNING: FFmpeg not available. Video transcoding will fail.');
  }

  // Clean up any orphaned temp files from previous runs
  await cleanupOrphanedTempFiles(path.join(UPLOAD_DIR, 'videos'));

  server = app.listen(PORT, () => {
    console.log(`Media server running on port ${PORT}`);
    console.log(`Public URL: ${PUBLIC_URL}`);
    console.log(`Upload directory: ${path.resolve(UPLOAD_DIR)}`);
    console.log(`API key required: ${API_KEY ? 'yes' : 'no'}`);
    console.log(`Minimum free space: ${MIN_FREE_SPACE_MB}MB`);
    console.log(`FFmpeg available: ${ffmpegAvailable ? 'yes' : 'no'}`);
  });

  // Node drops a request that takes over 5 minutes to arrive: a video on hotel Wi-Fi can. The proxy in front
  // has its own limit (Traefik: respondingTimeouts.readTimeout, 60 seconds unless set)
  server.requestTimeout = 60 * 60 * 1000;

  // Register shutdown handlers
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

start().catch(console.error);
