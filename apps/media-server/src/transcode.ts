import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';

// execFile, never exec: paths go to ffmpeg/ffprobe as arguments, so no shell ever parses them
export const execFileAsync = promisify(execFile);

/** ffprobe a file as JSON (format + streams) */
export async function probe(filePath: string) {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { maxBuffer: 10 * 1024 * 1024 }
  );
  return JSON.parse(stdout);
}

// Transcoding configuration - easy to modify
const TRANSCODE_CRF = 20; // 0-51, lower = better quality (18 = visually lossless)
// The uploader waits for this, and the server has two cores: 'slow' took over 20x the clip's length for 4K
const TRANSCODE_PRESET = 'veryfast'; // ultrafast, superfast, veryfast, faster, fast, medium, slow, slower, veryslow
const TRANSCODE_AUDIO_BITRATE = '256k';
// Short side at most 1080, never scaled up, always even (H.264 needs it)
const TRANSCODE_SCALE =
  "scale='if(gt(iw,ih),-2,trunc(min(1080,iw)/2)*2)':'if(gt(iw,ih),trunc(min(1080,ih)/2)*2,-2)'";

// Web-compatible codecs. Browsers only decode 8-bit 4:2:0 H.264, so 10-bit / 4:2:2 gets re-encoded.
const WEB_COMPATIBLE_VIDEO_CODECS = ['h264', 'avc1', 'avc'];
const WEB_COMPATIBLE_AUDIO_CODECS = ['aac', 'mp4a'];
const WEB_COMPATIBLE_PIX_FMTS = ['yuv420p', 'yuvj420p'];

// Keep only the first video and first audio stream (the ones checked below); drop subtitles/data,
// which mp4 often can't hold
const STREAM_ARGS = ['-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];

export interface VideoCodecInfo {
  container: string;
  videoCodec: string | null;
  audioCodec: string | null;
  isWebCompatible: boolean;
  /** 8-bit H.264 + AAC in a non-MP4 container (e.g. iPhone .mov): rewrap, no re-encode */
  canRemux: boolean;
}

export interface TranscodeResult {
  outputPath: string;
  transcoded: boolean;
  originalDeleted: boolean;
  outputMimeType: string;
}

/**
 * Analyze video codecs using ffprobe
 */
export async function analyzeVideoCodecs(filePath: string): Promise<VideoCodecInfo> {
  try {
    const info = await probe(filePath);

    const videoStream = info.streams?.find(
      (s: { codec_type: string }) => s.codec_type === 'video'
    );
    const audioStream = info.streams?.find(
      (s: { codec_type: string }) => s.codec_type === 'audio'
    );
    const otherStreams = info.streams?.filter(
      (s: { codec_type: string }) => s.codec_type !== 'video' && s.codec_type !== 'audio'
    ).length ?? 0;
    const audioStreams = info.streams?.filter(
      (s: { codec_type: string }) => s.codec_type === 'audio'
    ).length ?? 0;

    const container = info.format?.format_name?.split(',')[0] || 'unknown';
    const videoCodec = videoStream?.codec_name?.toLowerCase() || null;
    const audioCodec = audioStream?.codec_name?.toLowerCase() || null;

    // Check if web compatible
    const isMP4Container = container === 'mov' && filePath.endsWith('.mp4') || container === 'mp4';
    const isH264 = videoCodec && WEB_COMPATIBLE_VIDEO_CODECS.includes(videoCodec);
    const is8Bit420 = WEB_COMPATIBLE_PIX_FMTS.includes(videoStream?.pix_fmt);
    const isAACOrNoAudio = !audioCodec || WEB_COMPATIBLE_AUDIO_CODECS.includes(audioCodec);

    const canRemux = Boolean(isH264 && is8Bit420 && isAACOrNoAudio);
    // Kept as-is only when nothing needs dropping; extra streams go through a remux
    const isWebCompatible = isMP4Container && canRemux && audioStreams <= 1 && otherStreams === 0;

    return {
      container,
      videoCodec,
      audioCodec,
      isWebCompatible,
      canRemux,
    };
  } catch (error) {
    console.warn('Failed to analyze video codecs:', error);
    // Assume not web compatible if analysis fails
    return {
      container: 'unknown',
      videoCodec: null,
      audioCodec: null,
      isWebCompatible: false,
      canRemux: false,
    };
  }
}

/**
 * Check if video needs transcoding
 */
export function needsTranscoding(codecInfo: VideoCodecInfo): boolean {
  return !codecInfo.isWebCompatible;
}

/**
 * Transcode video to MP4/H.264/AAC format. A remux that ffmpeg refuses falls back to re-encoding.
 */
export async function transcodeVideo(
  inputPath: string,
  outputPath: string,
  remux = false
): Promise<TranscodeResult> {
  if (remux) {
    try {
      return await runFfmpeg(inputPath, outputPath, true);
    } catch (error) {
      console.warn('Remux failed, re-encoding instead:', error instanceof Error ? error.message.slice(0, 300) : error);
    }
  }
  return runFfmpeg(inputPath, outputPath, false);
}

function runFfmpeg(inputPath: string, outputPath: string, remux: boolean): Promise<TranscodeResult> {
  return new Promise((resolve, reject) => {
    const codecArgs = remux
      ? ['-c', 'copy']
      : [
          '-vf', TRANSCODE_SCALE,
          '-c:v', 'libx264',
          '-crf', String(TRANSCODE_CRF),
          '-preset', TRANSCODE_PRESET,
          '-pix_fmt', 'yuv420p', // Maximum browser compatibility
          '-c:a', 'aac',
          '-b:a', TRANSCODE_AUDIO_BITRATE,
        ];
    const args = [
      '-i', inputPath,
      ...STREAM_ARGS,
      ...codecArgs,
      '-movflags', '+faststart', // Enable instant playback
      '-y', // Overwrite output
      outputPath,
    ];

    console.log(`Transcoding: ffmpeg ${args.join(' ')}`);

    const ffmpeg = spawn('ffmpeg', args, {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stderr = '';

    ffmpeg.stderr?.on('data', (data) => {
      stderr += data.toString();
    });

    ffmpeg.on('close', async (code) => {
      if (code === 0) {
        // Transcoding successful, delete original
        try {
          await fs.unlink(inputPath);
          resolve({
            outputPath,
            transcoded: true,
            originalDeleted: true,
            outputMimeType: 'video/mp4',
          });
        } catch (unlinkError) {
          // Original file deletion failed, but transcoding succeeded
          console.warn('Failed to delete original file:', unlinkError);
          resolve({
            outputPath,
            transcoded: true,
            originalDeleted: false,
            outputMimeType: 'video/mp4',
          });
        }
      } else {
        // Transcoding failed, clean up partial output
        try {
          await fs.unlink(outputPath);
        } catch {
          // Ignore cleanup errors
        }
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr}`));
      }
    });

    ffmpeg.on('error', async (error) => {
      // Clean up partial output
      try {
        await fs.unlink(outputPath);
      } catch {
        // Ignore cleanup errors
      }
      reject(new Error(`FFmpeg spawn error: ${error.message}`));
    });
  });
}

/**
 * Check if FFmpeg is available
 */
export async function checkFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version']);
    return true;
  } catch {
    return false;
  }
}

/**
 * Clean up orphaned temp files (files with _temp in name older than 1 hour)
 */
export async function cleanupOrphanedTempFiles(videoDir: string): Promise<void> {
  try {
    const files = await fs.readdir(videoDir);
    const oneHourAgo = Date.now() - 60 * 60 * 1000;

    for (const file of files) {
      if (file.includes('_temp')) {
        const filePath = `${videoDir}/${file}`;
        try {
          const stat = await fs.stat(filePath);
          if (stat.mtime.getTime() < oneHourAgo) {
            await fs.unlink(filePath);
            console.log(`Cleaned up orphaned temp file: ${file}`);
          }
        } catch {
          // Ignore errors for individual files
        }
      }
    }
  } catch (error) {
    console.warn('Failed to cleanup orphaned temp files:', error);
  }
}
