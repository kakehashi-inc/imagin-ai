import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import type { Interactions } from '@google/genai';
import type {
    ApiErrorDetail,
    GeminiAspectRatio,
    GeminiImageBackground,
    GeminiImageTask,
    GeminiQuality,
    GeminiThinkingLevel,
    GeminiVideoResolution,
    GenerationParams,
    GenerationProgress,
    HistoryEntry,
} from '../../shared/types';

// Per-call metadata that we capture from the API response and persist on the
// history entry. Shaped as a partial of HistoryEntry.gemini so history-service
// can just spread it into the entry without any field-by-field mapping.
type GeminiResponseMeta = Partial<NonNullable<HistoryEntry['gemini']>>;
import {
    DEFAULT_GEMINI_VIDEO_DURATION,
    DEFAULT_GEMINI_VIDEO_RESOLUTION,
    GEMINI_API_VERSION,
    MODEL_DEFINITIONS,
    REFERENCE_IMAGE_JPEG_QUALITY,
    REFERENCE_IMAGE_MAX_LONG_EDGE,
    resolveApiModelId,
    resolveGeminiImageTask,
    resolveMaxReferenceImages,
} from '../../shared/constants';
import { encodePcmToMp3, wrapPcmAsWav } from './ffmpeg-service';
import { isJpeg, isPng, pngHasAlpha } from '../utils/image-bytes';

// =============================================================================
// Errors
// =============================================================================

// Carries the structured error detail used by the renderer's error panel.
export class GeminiApiError extends Error {
    constructor(public readonly detail: ApiErrorDetail) {
        super(`HTTP ${detail.httpStatus}: ${detail.apiStatus ?? 'UNKNOWN'} - ${detail.apiMessage ?? ''}`);
    }
}

// SDK error -> ApiErrorDetail. The SDK throws plain Error objects for HTTP
// failures; the response body (if JSON) is embedded in the message. We extract
// it best-effort so the error panel can show the API status/code.
function toApiErrorDetail(err: unknown): ApiErrorDetail {
    const message = err instanceof Error ? err.message : String(err);
    // Try to recover structured fields from a stringified JSON body within the message.
    const jsonMatch = message.match(/\{[\s\S]*"error"[\s\S]*\}/);
    if (jsonMatch) {
        try {
            const parsed = JSON.parse(jsonMatch[0]);
            const apiErr = parsed?.error;
            if (apiErr && typeof apiErr === 'object') {
                return {
                    httpStatus: typeof apiErr.code === 'number' ? apiErr.code : 0,
                    apiCode: typeof apiErr.code === 'number' ? apiErr.code : null,
                    apiStatus: typeof apiErr.status === 'string' ? apiErr.status : null,
                    apiMessage: typeof apiErr.message === 'string' ? apiErr.message : message,
                };
            }
        } catch {
            // fall through
        }
    }
    // Pattern match an HTTP status from the message ("got status: 401 ...").
    const statusMatch = message.match(/status[:\s]+(\d{3})/i);
    return {
        httpStatus: statusMatch ? Number(statusMatch[1]) : 0,
        apiCode: null,
        apiStatus: null,
        apiMessage: message,
    };
}

function asGeminiApiError(err: unknown): GeminiApiError {
    if (err instanceof GeminiApiError) return err;
    return new GeminiApiError(toApiErrorDetail(err));
}

// Application-level error (no underlying HTTP response). Diagnostic message is
// surfaced in the error panel so the user can see refusals / RAI reasons / etc.
function appError(statusKey: string, diagnostic?: string): GeminiApiError {
    return new GeminiApiError({
        httpStatus: 0,
        apiCode: null,
        apiStatus: statusKey,
        apiMessage: diagnostic && diagnostic.length > 0 ? diagnostic : null,
    });
}

// =============================================================================
// Reference image preprocessing
// =============================================================================

// How a reference image is prepared for the request.
//   standard: downscaled to REFERENCE_IMAGE_MAX_LONG_EDGE and re-encoded as
//             JPEG; a transparent PNG stays PNG when `keepAlpha` is set so the
//             model can preserve its alpha channel.
//   upscale:  sent at full resolution. PNG and JPEG within the upscale input
//             limit go out byte for byte; anything else is re-encoded as PNG,
//             downscaled to that limit when larger.
type ReferenceImageMode = { kind: 'standard'; keepAlpha: boolean } | { kind: 'upscale' };

// Longest side the upscale task accepts for a source image (8192 x 8192 total).
const UPSCALE_SOURCE_MAX_LONG_EDGE = 8192;

// Decodes a reference image (any format supported by Electron's nativeImage)
// and encodes it for the request according to `mode`.
function prepareReferenceImage(imgPath: string, mode: ReferenceImageMode): { mimeType: string; base64: string } | null {
    try {
        const raw = fs.readFileSync(imgPath);
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy require so electron is only loaded when actually running in the main process
        const { nativeImage } = require('electron');
        let img = nativeImage.createFromBuffer(raw);
        if (img.isEmpty()) return null;
        const size = img.getSize();
        const longEdge = Math.max(size.width, size.height);
        const maxLongEdge = mode.kind === 'upscale' ? UPSCALE_SOURCE_MAX_LONG_EDGE : REFERENCE_IMAGE_MAX_LONG_EDGE;

        if (mode.kind === 'upscale' && longEdge <= maxLongEdge && (isPng(raw) || isJpeg(raw))) {
            return { mimeType: isPng(raw) ? 'image/png' : 'image/jpeg', base64: raw.toString('base64') };
        }
        if (longEdge > maxLongEdge) {
            const scale = maxLongEdge / longEdge;
            img = img.resize({
                width: Math.round(size.width * scale),
                height: Math.round(size.height * scale),
                quality: 'best',
            });
        }
        if (mode.kind === 'upscale' || (mode.keepAlpha && pngHasAlpha(raw))) {
            return { mimeType: 'image/png', base64: img.toPNG().toString('base64') };
        }
        const jpeg = img.toJPEG(REFERENCE_IMAGE_JPEG_QUALITY);
        return { mimeType: 'image/jpeg', base64: jpeg.toString('base64') };
    } catch (err) {
        console.warn(`Failed to prepare reference image: ${imgPath}`, err);
        return null;
    }
}

// =============================================================================
// Progress callback (consumed by the Interactions elapsed-time timers)
// =============================================================================

let progressCallback: ((progress: GenerationProgress) => void) | null = null;

export function setGenerationProgressCallback(cb: ((progress: GenerationProgress) => void) | null): void {
    progressCallback = cb;
}

// =============================================================================
// Top-level entry point (Gemini only — provider dispatch lives in generation-service.ts)
// =============================================================================

// Dispatches by mediaType; every Gemini model is served by the Interactions API.
// `perItemMeta` is parallel to the produced buffers — one metadata bag each,
// persisted onto the corresponding history entry. The metadata is a partial of
// HistoryEntry.gemini so history-service can spread it directly.
export async function generateWithGemini(
    params: GenerationParams,
    apiKey: string
): Promise<{
    buffers: Buffer[];
    mimeType: string;
    perItemMimeTypes?: string[];
    perItemSvgs?: (Buffer | undefined)[];
    audioTexts?: string[];
    perItemMeta?: GeminiResponseMeta[];
}> {
    const ai = new GoogleGenAI({ apiKey, apiVersion: GEMINI_API_VERSION });
    const modelDef = MODEL_DEFINITIONS.find(m => m.id === params.model);
    if (!modelDef) throw appError('UNKNOWN_MODEL', `Unknown model: ${params.model}`);

    try {
        switch (modelDef.mediaType) {
            case 'video':
                return await generateOmniVideo(ai, params, apiKey);
            case 'music':
                return await generateMusic(ai, params, apiKey);
            case 'voice':
                return await generateSpeech(ai, params, apiKey);
            case 'image':
            default:
                return await generateGeminiImage(ai, params, apiKey);
        }
    } catch (err) {
        throw asGeminiApiError(err);
    }
}

// =============================================================================
// Interactions API (shared by image, video, music and voice)
// =============================================================================
//
// The Gemini API documentation describes every generative-media model through
// the Interactions API (`/v1beta/interactions`). The client is pinned to that
// API version because the SDK otherwise defaults to `v1`, where some preview
// models are not served.

// The non-streaming result of interactions.create, taken from the SDK so the
// fields we read (status, output_*, usage) stay checked against it. The method
// is overloaded and its broadest signature also returns a streaming Stream,
// which this app never requests — narrow it out by the `status` field that only
// the resolved interaction carries.
type InteractionResult = Extract<Awaited<ReturnType<GoogleGenAI['interactions']['create']>>, { status: unknown }>;

// interactions.create is a single synchronous HTTP call that can run for
// minutes; there is no operation to poll, so a local timer drives the
// elapsed-time progress feedback instead.
const INTERACTIONS_PROGRESS_TICK_MS = 5000;

// Interaction id + token usage, in the shape persisted on the history entry.
function extractInteractionMeta(interaction: InteractionResult): GeminiResponseMeta {
    const meta: GeminiResponseMeta = {};
    if (typeof interaction.id === 'string' && interaction.id.length > 0) {
        meta.interactionId = interaction.id;
    }
    const u = interaction.usage;
    if (
        u &&
        (typeof u.total_input_tokens === 'number' ||
            typeof u.total_output_tokens === 'number' ||
            typeof u.total_tokens === 'number')
    ) {
        meta.usageTokens = {
            promptTokens: typeof u.total_input_tokens === 'number' ? u.total_input_tokens : undefined,
            candidatesTokens: typeof u.total_output_tokens === 'number' ? u.total_output_tokens : undefined,
            totalTokens: typeof u.total_tokens === 'number' ? u.total_tokens : undefined,
        };
    }
    return meta;
}

// Diagnostic string for an interaction that returned without the expected
// output. The Interactions API reports a coarse `status` plus any explanatory
// model text, with no per-candidate safety breakdown, so this is everything
// available.
function formatInteractionDiagnostics(interaction: InteractionResult): string {
    return [
        `interaction.status: ${interaction.status ?? 'unknown'}`,
        interaction.output_text ? `output_text: ${interaction.output_text}` : '',
    ]
        .filter(Boolean)
        .join('\n');
}

// Large outputs are delivered as a URI instead of inline base64. The download
// URL is served by the Gemini API and accepts the same API key as the call.
async function downloadInteractionMedia(uri: string, apiKey: string, statusKey: string): Promise<Buffer> {
    const res = await fetch(uri, { headers: { 'x-goog-api-key': apiKey } });
    if (!res.ok) {
        throw appError(statusKey, `Failed to download from URI: HTTP ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
}

// The Interactions content blocks this app sends. The SDK keeps its own block
// types internal to the `interactions` namespace, so these mirror the documented
// shapes rather than aliasing them.
type InteractionTextBlock = {
    type: 'text';
    text: string;
    annotations?: { type: 'speech_metadata'; style: string }[];
};
type InteractionImageBlock = { type: 'image'; data: string; mime_type: string };
type InteractionContentBlock = InteractionTextBlock | InteractionImageBlock;

// Narrow mirrors of the response_format members. The SDK's own ResponseFormat
// union ends in a `{ [k: string]: any }` catch-all, so a misspelled field there
// compiles and is then silently ignored by the API. Annotating our objects with
// these instead turns that into a compile error. Accepted values per the SDK:
//   image_size: '512' | '1K' | '2K' | '4K' | '8K'
//   background (image): 'auto' | 'opaque' | 'transparent'
//   mime_type (audio): 'audio/mp3' | 'audio/ogg_opus' | 'audio/l16' | 'audio/wav'
//                      | 'audio/alaw' | 'audio/mulaw'
//   resolution: '360p' | '720p' | '1080p' | '4k'
//   duration: whole seconds with an 's' suffix, '3s' to '15s'
type ImageResponseFormat = {
    type: 'image';
    aspect_ratio?: GeminiAspectRatio;
    image_size?: string;
    mime_type?: 'image/png';
    background?: GeminiImageBackground;
};
type AudioResponseFormat = { type: 'audio'; mime_type: string; sample_rate: number };
type VideoResponseFormat = {
    type: 'video';
    aspect_ratio: '16:9' | '9:16';
    resolution: GeminiVideoResolution;
    duration: `${number}s`;
};

// Every text block the model produced, one array element per block, verbatim.
// `interaction.output_text` is NOT used for this: the SDK documents it as the
// concatenated text of the *last* model output, so it merges separate blocks into
// one string and drops anything an earlier step produced. Lyria in particular
// returns the lyrics and a JSON description of the song structure as separate
// blocks, and the history entry has to keep them apart and complete.
function collectInteractionTexts(interaction: InteractionResult): string[] {
    const texts: string[] = [];
    for (const step of interaction.steps ?? []) {
        if (step.type !== 'model_output') continue;
        for (const block of step.content ?? []) {
            if (block.type === 'text' && block.text.length > 0) texts.push(block.text);
        }
    }
    return texts;
}

// Reference images as Interactions content blocks, capped to the model's limit.
function buildInteractionImageBlocks(
    params: GenerationParams,
    maxRefs: number,
    label: string,
    mode: ReferenceImageMode = { kind: 'standard', keepAlpha: false }
): InteractionImageBlock[] {
    const blocks: InteractionImageBlock[] = [];
    if (maxRefs <= 0 || params.referenceImagePaths.length === 0) return blocks;
    const capped = params.referenceImagePaths.slice(0, maxRefs);
    if (params.referenceImagePaths.length > maxRefs) {
        console.warn(`${label} reference images truncated from ${params.referenceImagePaths.length} to ${maxRefs}`);
    }
    for (const imgPath of capped) {
        const prepared = prepareReferenceImage(imgPath, mode);
        if (!prepared) continue;
        blocks.push({ type: 'image', data: prepared.base64, mime_type: prepared.mimeType });
    }
    return blocks;
}

// =============================================================================
// Gemini Image (Nano Banana — Interactions API via SDK)
// =============================================================================

// Maps our own quality identifier onto the API's `image_size` value. The
// uppercase 'K' is required and lowercase (e.g. '1k') is rejected. '512px' is
// offered by no active model, so it has no mapping.
function mapGeminiQualityToImageSize(q: GeminiQuality | undefined): string | undefined {
    if (!q) return undefined;
    if (q === '1k') return '1K';
    if (q === '2k') return '2K';
    if (q === '4k') return '4K';
    if (q === '8k') return '8K';
    return undefined;
}

// API value of `generation_config.image_config.task` for each non-default
// image task.
const API_IMAGE_TASKS: Record<Exclude<GeminiImageTask, 'generate'>, string> = {
    upscale: 'upscale',
    svg: 'svg_layering',
};

// Request body of an image interaction. The installed SDK types lack the
// Nano Banana 3 fields (`response_format.background`,
// `generation_config.image_config.task`); the SDK serializes the body as is, so
// the request is checked against this shape and handed over through a cast.
type ImageInteractionRequest = {
    model: string;
    input: InteractionContentBlock[];
    response_format: ImageResponseFormat;
    response_modalities?: ('text' | 'image')[];
    generation_config?: {
        thinking_level?: GeminiThinkingLevel;
        image_config?: { task: string };
    };
};

// An image the model produced, as returned in a content block.
type InteractionImageOutput = { data?: string; uri?: string; mime_type?: string };

// The images to keep from a response. With `all`, every image block of the
// final output, in order: layer decomposition, multi-object cutouts, upscaling
// several inputs and layered SVG return more than one; interim renders inside
// thought steps are skipped. Otherwise, and when no step carries an image, the
// response's `output_image` alone.
function collectInteractionImages(interaction: InteractionResult, all: boolean): InteractionImageOutput[] {
    const images: InteractionImageOutput[] = [];
    if (all) {
        for (const step of interaction.steps ?? []) {
            if (step.type !== 'model_output') continue;
            for (const block of step.content ?? []) {
                if (block.type === 'image' && (block.data || block.uri)) images.push(block);
            }
        }
    }
    const fallback = interaction.output_image;
    if (images.length === 0 && (fallback?.data || fallback?.uri)) images.push(fallback);
    return images;
}

async function readInteractionImage(image: InteractionImageOutput, apiKey: string): Promise<Buffer> {
    // Inline base64 is the default; 4K/8K output can exceed the inline payload
    // limit and comes back as a URI instead.
    return image.data
        ? Buffer.from(image.data, 'base64')
        : downloadInteractionMedia(image.uri as string, apiKey, 'NO_IMAGES_GENERATED');
}

async function generateGeminiImage(
    ai: GoogleGenAI,
    params: GenerationParams,
    apiKey: string
): Promise<{
    buffers: Buffer[];
    mimeType: string;
    perItemMimeTypes: string[];
    perItemSvgs: (Buffer | undefined)[];
    perItemMeta: GeminiResponseMeta[];
}> {
    const g = params.gemini;
    if (!g) throw appError('INVALID_PARAMS', 'Gemini params missing for image generation');

    const modelDef = MODEL_DEFINITIONS.find(m => m.id === params.model);
    const caps = modelDef?.gemini;
    const task = resolveGeminiImageTask(modelDef, g.imageTask);
    const isUpscale = task === 'upscale';
    // Edit mode is fixed to a single reference image across all providers;
    // otherwise honor the model's declared reference cap.
    const maxRefs = resolveMaxReferenceImages(modelDef, { editMode: params.editMode && !isUpscale });

    // Reference images (image-to-image / image-edit / upscale sources), capped
    // per model. Upscaling needs the full-resolution source; models that handle
    // alpha get transparent PNG references as PNG.
    const imageBlocks = buildInteractionImageBlocks(
        params,
        maxRefs,
        'Gemini image',
        isUpscale ? { kind: 'upscale' } : { kind: 'standard', keepAlpha: caps?.supportsBackground === true }
    );
    if (isUpscale && imageBlocks.length === 0) {
        throw appError('INVALID_PARAMS', 'Upscaling requires at least one attached image');
    }

    let contents: InteractionContentBlock[];
    if (isUpscale) {
        // Upscaling takes the source images alone: no text block is sent, and
        // each input yields one enlarged image in input order.
        contents = imageBlocks;
    } else {
        // Image edit mode is a UI-level toggle. The Gemini Developer API has no
        // dedicated `editImage` endpoint nor a "fidelity" parameter (Vertex AI's
        // imagen-3.0-capability with EditMode and SubjectReference/StyleReference
        // images is *not* available with an AI Studio API key — see the model
        // catalog at aistudio.google.com/docs/models). The official Nano
        // Banana guidance is to (1) describe what to change explicitly and (2)
        // describe what to keep exactly the same. We prepend that instruction
        // here so the user's prompt only needs to focus on the actual edit.
        let promptText = params.prompt;
        if (params.editMode && imageBlocks.length > 0) {
            promptText =
                'Edit the attached image according to the instruction below. Keep every other element of the image exactly the same — preserve the subject identity, faces, poses, layout, lighting, and color grading unless the instruction explicitly changes them.\n\n' +
                promptText;
        }
        if (g.negativePrompt) {
            promptText += `\n\nDo not include: ${g.negativePrompt}`;
        }
        // The image guide orders the blocks prompt-first, reference images after.
        contents = [{ type: 'text', text: promptText }, ...imageBlocks];
    }

    // Declaring an image response_format also suppresses the conversational
    // text the model would otherwise return alongside the image. Upscaling
    // keeps the source aspect ratio and rejects an explicit one.
    const imageSize = (caps?.supportedQualities?.length ?? 0) > 0 ? mapGeminiQualityToImageSize(g.quality) : undefined;
    // The background applies to ordinary generation only. A transparent
    // background requires PNG output (JPEG is rejected).
    const background = caps?.supportsBackground && task === 'generate' ? g.background : undefined;
    const responseFormat: ImageResponseFormat = {
        type: 'image',
        ...(isUpscale ? {} : { aspect_ratio: g.aspectRatio }),
        ...(imageSize ? { image_size: imageSize } : {}),
        ...(background ? { background } : {}),
        ...(background === 'transparent' ? { mime_type: 'image/png' as const } : {}),
    };

    // Thinking has no effect on upscaling, so it is sent for the other tasks only.
    const thinkingLevel = caps?.supportsThinkingLevel && !isUpscale ? g.thinkingLevel : undefined;
    const generationConfig: ImageInteractionRequest['generation_config'] = {
        ...(thinkingLevel ? { thinking_level: thinkingLevel } : {}),
        ...(task !== 'generate' ? { image_config: { task: API_IMAGE_TASKS[task] } } : {}),
    };
    const request: ImageInteractionRequest = {
        model: resolveApiModelId(params.model),
        input: contents,
        response_format: responseFormat,
        // The layered SVG is returned as an image block next to its PNG preview.
        ...(task === 'svg' ? { response_modalities: ['text', 'image'] as ('text' | 'image')[] } : {}),
        ...(Object.keys(generationConfig).length > 0 ? { generation_config: generationConfig } : {}),
    };

    const buffers: Buffer[] = [];
    const perItemMimeTypes: string[] = [];
    const perItemSvgs: (Buffer | undefined)[] = [];
    const perItemMeta: GeminiResponseMeta[] = [];
    const diagnostics: string[] = [];

    // interactions.create is called once per requested image. Each call is
    // independent so a safety-filtered or otherwise unsuccessful response
    // doesn't abort the remaining requests — its diagnostics are collected and
    // only reported if nothing succeeds.
    for (let i = 0; i < params.numberOfImages; i++) {
        const interaction = (await ai.interactions.create(
            request as unknown as Interactions.CreateModelInteractionParamsNonStreaming
        )) as InteractionResult;

        const images =
            interaction.status === 'completed'
                ? collectInteractionImages(interaction, caps?.returnsMultipleImages === true)
                : [];
        // Layered SVG output: each SVG is paired, in order, with a raster
        // preview, which becomes the history image.
        const svgImages = images.filter(img => img.mime_type?.toLowerCase().includes('svg'));
        const rasterImages = images.filter(img => !img.mime_type?.toLowerCase().includes('svg'));
        if (rasterImages.length === 0) {
            const reason = svgImages.length > 0 ? 'SVG returned without a raster preview\n' : '';
            diagnostics.push(
                `[request ${i + 1}/${params.numberOfImages}]\n${reason}${formatInteractionDiagnostics(interaction)}`
            );
            continue;
        }
        const meta = extractInteractionMeta(interaction);
        for (let k = 0; k < rasterImages.length; k++) {
            buffers.push(await readInteractionImage(rasterImages[k], apiKey));
            perItemMimeTypes.push(rasterImages[k].mime_type ?? 'image/png');
            perItemSvgs.push(svgImages[k] ? await readInteractionImage(svgImages[k], apiKey) : undefined);
            perItemMeta.push(meta);
        }
    }

    if (buffers.length === 0) {
        throw appError('NO_IMAGES_GENERATED', diagnostics.join('\n\n'));
    }
    return { buffers, mimeType: perItemMimeTypes[0], perItemMimeTypes, perItemSvgs, perItemMeta };
}

// =============================================================================
// Gemini Omni Flash video (Interactions API via SDK)
// =============================================================================

async function generateOmniVideo(
    ai: GoogleGenAI,
    params: GenerationParams,
    apiKey: string
): Promise<{ buffers: Buffer[]; mimeType: string; perItemMeta: GeminiResponseMeta[] }> {
    const g = params.gemini;
    if (!g) throw appError('INVALID_PARAMS', 'Gemini params missing for video request');

    const modelDef = MODEL_DEFINITIONS.find(m => m.id === params.model);
    const maxRefs = resolveMaxReferenceImages(modelDef);

    // Interactions content blocks: reference images first, then the prompt,
    // mirroring the order shown in the official examples. No role is attached
    // to the images: the model infers from the prompt whether they are a
    // starting frame, a first/last frame pair or subject references.
    const contents: InteractionContentBlock[] = [
        ...buildInteractionImageBlocks(params, maxRefs, 'Omni video'),
        { type: 'text', text: params.prompt },
    ];

    // The API only accepts 16:9 / 9:16; the model definition and the store's
    // clamping already restrict the UI, this is a final defensive narrowing.
    const aspectRatio = g.aspectRatio === '9:16' ? '9:16' : '16:9';

    // Output resolution. 1080p and 4K are produced by upscaling the 720p
    // generation; 720p is the API default when the field is omitted.
    const supportedResolutions = modelDef?.gemini?.supportedResolutions ?? [];
    const resolution =
        g.resolution && supportedResolutions.includes(g.resolution) ? g.resolution : DEFAULT_GEMINI_VIDEO_RESOLUTION;

    // Clip length. The API overrides any length stated in the prompt with this
    // value; an unsupported value falls back to the API's own default.
    const supportedDurations = modelDef?.gemini?.supportedDurations ?? [];
    const duration = g.duration && supportedDurations.includes(g.duration) ? g.duration : DEFAULT_GEMINI_VIDEO_DURATION;

    const videoResponseFormat: VideoResponseFormat = {
        type: 'video',
        aspect_ratio: aspectRatio,
        resolution,
        duration: `${duration}s`,
    };

    // Drive the renderer's "generating Xs" feedback with a local timer since
    // this request has no polling loop to hook into.
    const startTime = Date.now();
    const progressTimer = setInterval(() => {
        if (progressCallback) {
            progressCallback({ status: 'generating', elapsedSeconds: Math.round((Date.now() - startTime) / 1000) });
        }
    }, INTERACTIONS_PROGRESS_TICK_MS);

    let interaction: InteractionResult;
    try {
        interaction = await ai.interactions.create({
            model: resolveApiModelId(params.model),
            input: contents,
            response_format: videoResponseFormat,
        });
    } finally {
        clearInterval(progressTimer);
    }

    const video = interaction.output_video;
    if (interaction.status !== 'completed' || !video) {
        throw appError('NO_VIDEO_GENERATED', formatInteractionDiagnostics(interaction));
    }

    const buffers: Buffer[] = [];
    if (video.data) {
        // Inline (base64) delivery — the default for responses under ~4MB.
        buffers.push(Buffer.from(video.data, 'base64'));
    } else if (video.uri) {
        // URI delivery for larger videos.
        buffers.push(await downloadInteractionMedia(video.uri, apiKey, 'NO_VIDEO_GENERATED'));
    }

    if (buffers.length === 0) {
        throw appError('NO_VIDEO_GENERATED', 'Interaction completed but contained no video data');
    }

    const omniMeta = extractInteractionMeta(interaction);
    const perItemMeta: GeminiResponseMeta[] = buffers.map(() => omniMeta);

    return { buffers, mimeType: video.mime_type ?? 'video/mp4', perItemMeta };
}

// =============================================================================
// Lyria music (Interactions API via SDK)
// =============================================================================

async function generateMusic(
    ai: GoogleGenAI,
    params: GenerationParams,
    apiKey: string
): Promise<{
    buffers: Buffer[];
    mimeType: string;
    audioTexts?: string[];
    perItemMeta: GeminiResponseMeta[];
}> {
    const modelDef = MODEL_DEFINITIONS.find(m => m.id === params.model);
    const maxRefs = resolveMaxReferenceImages(modelDef);

    // Reference images first (image-to-music), then the prompt.
    const contents: InteractionContentBlock[] = [
        ...buildInteractionImageBlocks(params, maxRefs, 'Lyria'),
        { type: 'text', text: params.prompt },
    ];

    // Song generation runs for tens of seconds with no operation to poll, so drive
    // the elapsed-time feedback from a local timer as the Omni path does.
    const startTime = Date.now();
    const progressTimer = setInterval(() => {
        if (progressCallback) {
            progressCallback({ status: 'generating', elapsedSeconds: Math.round((Date.now() - startTime) / 1000) });
        }
    }, INTERACTIONS_PROGRESS_TICK_MS);

    let interaction: InteractionResult;
    try {
        // `response_format` is intentionally omitted: the default output is MP3,
        // which is what the history store keeps. Passing {type:'audio'} would
        // switch Lyria 3.5 to WAV.
        interaction = await ai.interactions.create({
            model: resolveApiModelId(params.model),
            input: contents,
        });
    } finally {
        clearInterval(progressTimer);
    }

    const audio = interaction.output_audio;
    if (interaction.status !== 'completed' || !(audio?.data || audio?.uri)) {
        throw appError('NO_MUSIC_GENERATED', formatInteractionDiagnostics(interaction));
    }

    const buffers = [
        audio.data
            ? Buffer.from(audio.data, 'base64')
            : await downloadInteractionMedia(audio.uri as string, apiKey, 'NO_MUSIC_GENERATED'),
    ];
    const meta = extractInteractionMeta(interaction);
    // The model returns the lyrics and a JSON description of the song structure
    // as separate text blocks; keep every block as-is, one per array element.
    const texts = collectInteractionTexts(interaction);
    return {
        buffers,
        mimeType: audio.mime_type ?? 'audio/mpeg',
        audioTexts: texts.length > 0 ? texts : undefined,
        perItemMeta: buffers.map(() => meta),
    };
}

// =============================================================================
// PCM audio helpers (shared by the TTS path)
// =============================================================================

// Parse PCM audio mimeType (e.g., "audio/L16;codec=pcm;rate=24000") into parameters.
function parsePcmMimeType(mimeType: string): { sampleRate: number; channels: number; bitsPerSample: number } {
    const lower = mimeType.toLowerCase();
    const bitsMatch = lower.match(/l(\d+)/);
    const bitsPerSample = bitsMatch ? parseInt(bitsMatch[1], 10) : 16;
    const rateMatch = lower.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
    const channelsMatch = lower.match(/channels=(\d+)/);
    const channels = channelsMatch ? parseInt(channelsMatch[1], 10) : 1;
    return { sampleRate, channels, bitsPerSample };
}

// =============================================================================
// Gemini TTS (Interactions API via SDK)
// =============================================================================

// Sample rate requested for the raw PCM output, matching the model's native
// 24 kHz mono 16-bit signed little-endian format.
const TTS_INTERACTIONS_SAMPLE_RATE = 24000;

async function generateSpeech(
    ai: GoogleGenAI,
    params: GenerationParams,
    apiKey: string
): Promise<{
    buffers: Buffer[];
    mimeType: string;
    audioTexts?: string[];
    perItemMeta: GeminiResponseMeta[];
}> {
    const g = params.gemini;
    if (!g) throw appError('INVALID_PARAMS', 'Gemini params missing for TTS request');

    const userText = params.prompt ?? '';
    const style = (g.styleInstruction ?? '').trim();
    const voiceName = g.voice && g.voice.length > 0 ? g.voice : 'Kore';

    // Gemini 3.8 TTS treats `text` as a verbatim transcript: the delivery style
    // belongs in a speech_metadata annotation, not inside the transcript.
    const textBlock: InteractionTextBlock = {
        type: 'text',
        text: userText,
        ...(style.length > 0 ? { annotations: [{ type: 'speech_metadata' as const, style }] } : {}),
    };

    // Ask for headerless PCM so the existing PCM->MP3 re-encoding applies; the
    // unary default would be WAV.
    const audioResponseFormat: AudioResponseFormat = {
        type: 'audio',
        mime_type: 'audio/l16',
        sample_rate: TTS_INTERACTIONS_SAMPLE_RATE,
    };
    const interaction = await ai.interactions.create({
        model: resolveApiModelId(params.model),
        input: [{ type: 'user_input', content: [textBlock] }],
        response_format: audioResponseFormat,
        generation_config: {
            speech_config: [{ voice: voiceName }],
        },
    });

    const audio = interaction.output_audio;
    if (interaction.status !== 'completed' || !(audio?.data || audio?.uri)) {
        throw appError('NO_VOICE_GENERATED', formatInteractionDiagnostics(interaction));
    }

    const raw = audio.data
        ? Buffer.from(audio.data, 'base64')
        : await downloadInteractionMedia(audio.uri as string, apiKey, 'NO_VOICE_GENERATED');
    const originalMime = audio.mime_type ?? `audio/l16;rate=${TTS_INTERACTIONS_SAMPLE_RATE}`;
    const { sampleRate, channels, bitsPerSample } = parsePcmMimeType(originalMime);

    let buffer: Buffer;
    let resultMimeType: string;
    if (originalMime.toLowerCase().includes('l16') || originalMime.toLowerCase().includes('pcm')) {
        // Re-encode PCM to MP3 in memory. Falls back to WAV when ffmpeg is
        // unavailable so a billed call is never wasted.
        const mp3 = encodePcmToMp3(raw, sampleRate, channels, bitsPerSample);
        if (mp3.ok) {
            buffer = mp3.data;
            resultMimeType = 'audio/mpeg';
        } else {
            console.warn(`PCM->MP3 encoding failed, saving as WAV instead: ${mp3.reason}`);
            buffer = wrapPcmAsWav(raw, sampleRate, channels, bitsPerSample);
            resultMimeType = 'audio/wav';
        }
    } else {
        // The model answered in a container format (e.g. WAV); store it as is.
        buffer = raw;
        resultMimeType = originalMime;
    }

    const meta: GeminiResponseMeta = { ...extractInteractionMeta(interaction), originalAudioMimeType: originalMime };
    // TTS is documented as audio-only output, but record any text block the model
    // does return rather than discarding it — the audio player has a section for it.
    const texts = collectInteractionTexts(interaction);
    return {
        buffers: [buffer],
        mimeType: resultMimeType,
        audioTexts: texts.length > 0 ? texts : undefined,
        perItemMeta: [meta],
    };
}
