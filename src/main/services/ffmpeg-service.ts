import { execFileSync, spawnSync } from 'child_process';
import path from 'path';
import fs from 'fs';

// Locate ffmpeg binary: check ffmpeg-static package first, then system PATH
function findFfmpegPath(): string | null {
    // Try ffmpeg-static package
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional dependency resolved at runtime; a static import would crash when absent
        const ffmpegStatic = require('ffmpeg-static') as string;
        if (ffmpegStatic && fs.existsSync(ffmpegStatic)) {
            return ffmpegStatic;
        }
    } catch {
        // ffmpeg-static not installed
    }

    // Try system ffmpeg
    try {
        execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
        return 'ffmpeg';
    } catch {
        // ffmpeg not on PATH
    }

    return null;
}

let cachedFfmpegPath: string | null | undefined;

function getFfmpegPath(): string | null {
    if (cachedFfmpegPath === undefined) {
        cachedFfmpegPath = findFfmpegPath();
    }
    return cachedFfmpegPath;
}

// Extract the first frame from a video file and save as JPEG thumbnail
export function extractVideoThumbnail(videoPath: string, outputPath: string, maxSize: number): boolean {
    const ffmpeg = getFfmpegPath();
    if (!ffmpeg) {
        console.warn('ffmpeg not available, skipping video thumbnail extraction');
        return false;
    }

    try {
        const dir = path.dirname(outputPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        execFileSync(
            ffmpeg,
            [
                '-i',
                videoPath,
                '-ss',
                '00:00:01',
                '-frames:v',
                '1',
                '-vf',
                `scale=${maxSize}:${maxSize}:force_original_aspect_ratio=decrease`,
                '-y',
                outputPath,
            ],
            { stdio: 'ignore', timeout: 30000 }
        );

        return fs.existsSync(outputPath);
    } catch (err) {
        console.error('Failed to extract video thumbnail:', err);
        return false;
    }
}

// Checkerboard drawn behind transparent areas of image thumbnails: square
// cells of this size alternating between the two gray levels (0-255).
const CHECKERBOARD_CELL_PX = 8;
const CHECKERBOARD_LIGHT = 255;
const CHECKERBOARD_DARK = 204;

// Convert a still image into a JPEG thumbnail whose long edge fits within
// maxSize. JPEG has no alpha channel, so the image is laid over a checkerboard
// first: transparent areas show the conventional "transparent" pattern instead
// of whatever color the encoder happened to store under them. Also handles
// formats Electron's nativeImage cannot decode (e.g. WebP).
export function extractImageThumbnail(imagePath: string, outputPath: string, maxSize: number): boolean {
    const ffmpeg = getFfmpegPath();
    if (!ffmpeg) {
        console.warn('ffmpeg not available, skipping image thumbnail conversion');
        return false;
    }

    try {
        const dir = path.dirname(outputPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        const cell = `if(mod(floor(X/${CHECKERBOARD_CELL_PX})+floor(Y/${CHECKERBOARD_CELL_PX}),2),${CHECKERBOARD_DARK},${CHECKERBOARD_LIGHT})`;
        const filter =
            `[0:v]scale=${maxSize}:${maxSize}:force_original_aspect_ratio=decrease,format=rgba,split[fg][base];` +
            `[base]format=gbrp,geq=r='${cell}':g='${cell}':b='${cell}'[bg];` +
            `[bg][fg]overlay=format=auto`;

        execFileSync(ffmpeg, ['-i', imagePath, '-filter_complex', filter, '-frames:v', '1', '-y', outputPath], {
            stdio: 'ignore',
            timeout: 30000,
        });

        return fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0;
    } catch (err) {
        console.error('Failed to convert image thumbnail:', err);
        return false;
    }
}

// Check if ffmpeg is available
export function isFfmpegAvailable(): boolean {
    return getFfmpegPath() !== null;
}

// Result of an in-memory MP3 encode attempt.
// Carries the failure reason so the caller can log/surface it, instead of being lost as `null`.
export type EncodeMp3Result = { ok: true; data: Buffer } | { ok: false; reason: string };

// Runs ffmpeg with arguments that write MP3 to stdout and returns the bytes.
function runMp3Encode(args: string[], input?: Buffer): EncodeMp3Result {
    const ffmpeg = getFfmpegPath();
    if (!ffmpeg) {
        return { ok: false, reason: 'ffmpeg binary not available' };
    }
    try {
        const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', ...args], {
            input,
            maxBuffer: 256 * 1024 * 1024,
            timeout: 60000,
        });
        if (result.error) {
            return { ok: false, reason: `ffmpeg spawn error: ${result.error.message}` };
        }
        if (result.status !== 0) {
            const stderr = result.stderr?.toString().trim() ?? '';
            return {
                ok: false,
                reason: `ffmpeg exited with status ${result.status}${stderr ? `: ${stderr}` : ''}`,
            };
        }
        if (!result.stdout || result.stdout.length === 0) {
            return { ok: false, reason: 'ffmpeg produced empty output' };
        }
        return { ok: true, data: result.stdout };
    } catch (err) {
        return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
}

// Encode an audio file to a 320 kbps, 48 kHz stereo MP3.
export function encodeAudioFileToMp3(audioPath: string): EncodeMp3Result {
    return runMp3Encode([
        '-i',
        audioPath,
        '-vn',
        '-codec:a',
        'libmp3lame',
        '-b:a',
        '320k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-f',
        'mp3',
        'pipe:1',
    ]);
}

// Encode raw PCM buffer to MP3 using ffmpeg (libmp3lame).
export function encodePcmToMp3(
    pcm: Buffer,
    sampleRate: number,
    channels: number,
    bitsPerSample: number
): EncodeMp3Result {
    const formatMap: Record<number, string> = { 8: 'u8', 16: 's16le', 24: 's24le', 32: 's32le' };
    const pcmFormat = formatMap[bitsPerSample] ?? 's16le';

    // Output: MP3 CBR 160 kbps, 48 kHz, mono (speech-oriented preset)
    return runMp3Encode(
        [
            // Input (raw PCM)
            '-f',
            pcmFormat,
            '-ar',
            String(sampleRate),
            '-ac',
            String(channels),
            '-i',
            'pipe:0',
            // Output (MP3)
            '-codec:a',
            'libmp3lame',
            '-b:a',
            '160k',
            '-ar',
            '48000',
            '-ac',
            '1',
            '-f',
            'mp3',
            'pipe:1',
        ],
        pcm
    );
}

// Wrap raw PCM in a minimal WAV (RIFF) container. Pure JS, no external dependencies,
// so this serves as a guaranteed-playable fallback when MP3 encoding fails.
// Returns a Buffer containing a 44-byte WAV header followed by the original PCM.
export function wrapPcmAsWav(pcm: Buffer, sampleRate: number, channels: number, bitsPerSample: number): Buffer {
    const byteRate = (sampleRate * channels * bitsPerSample) / 8;
    const blockAlign = (channels * bitsPerSample) / 8;
    const dataSize = pcm.length;
    const header = Buffer.alloc(44);

    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + dataSize, 4); // ChunkSize
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16); // Subchunk1Size (PCM)
    header.writeUInt16LE(1, 20); // AudioFormat (1 = PCM)
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(dataSize, 40);

    return Buffer.concat([header, pcm]);
}
