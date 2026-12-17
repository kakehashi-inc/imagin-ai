import { create } from 'zustand';
import type {
    ApiErrorDetail,
    ApiProvider,
    GeminiAspectRatio,
    GeminiImageBackground,
    GeminiImageTask,
    GeminiQuality,
    GeminiReferenceAudioMode,
    GeminiThinkingLevel,
    GeminiVideoDuration,
    GeminiVideoResolution,
    GenerationParams,
    GenerationProgress,
    HistoryEntry,
    ModelDefinition,
    OpenAIBackground,
    OpenAIComplexity,
    OpenAIImageQuality,
    OpenAIImageSize,
    OpenAIModeration,
    OpenAIOutputFormat,
} from '../../shared/types';
import {
    DEFAULT_GEMINI_ASPECT_RATIO,
    DEFAULT_GEMINI_IMAGE_BACKGROUND,
    DEFAULT_GEMINI_IMAGE_TASK,
    DEFAULT_GEMINI_MODEL_ID,
    DEFAULT_GEMINI_QUALITY,
    DEFAULT_GEMINI_REFERENCE_AUDIO_MODE,
    DEFAULT_GEMINI_THINKING_LEVEL,
    DEFAULT_GEMINI_VIDEO_DURATION,
    DEFAULT_GEMINI_VIDEO_RESOLUTION,
    DEFAULT_NUMBER_OF_IMAGES,
    DEFAULT_OPENAI_BACKGROUND,
    DEFAULT_OPENAI_COMPLEXITY,
    DEFAULT_OPENAI_MODEL_ID,
    DEFAULT_OPENAI_MODERATION,
    DEFAULT_OPENAI_OUTPUT_FORMAT,
    DEFAULT_OPENAI_QUALITY,
    DEFAULT_OPENAI_SIZE,
    GEMINI_TTS_DEFAULT_STYLE,
    GEMINI_TTS_DEFAULT_VOICE,
    GEMINI_TTS_STYLE_CUSTOM_ID,
    MODEL_DEFINITIONS,
    resolveGeminiImageTask,
    resolveGeminiQualities,
    resolveMaxReferenceImages,
    resolveRestoreModelId,
} from '../../shared/constants';
import i18n from '../i18n/config';

type TtsStylePreset = { name: string; effect: string; instruction: string };

function getStyleInstructions(): string[] {
    const presets = i18n.t('gemini.tts.style.presets', { returnObjects: true }) as TtsStylePreset[];
    return Array.isArray(presets) ? presets.map(p => p.instruction) : [];
}

// Keeps a video duration the model supports; otherwise picks the supported
// length closest to it. With no declared range the value is kept as is.
function clampDuration(value: GeminiVideoDuration, supported?: GeminiVideoDuration[]): GeminiVideoDuration {
    if (!supported || supported.length === 0 || supported.includes(value)) return value;
    return supported.reduce((best, d) => (Math.abs(d - value) < Math.abs(best - value) ? d : best), supported[0]);
}

// Keeps a video resolution the model supports; otherwise falls back to the
// default resolution when supported, else the model's first one.
function clampResolution(value: GeminiVideoResolution, supported?: GeminiVideoResolution[]): GeminiVideoResolution {
    if (!supported || supported.length === 0 || supported.includes(value)) return value;
    return supported.includes(DEFAULT_GEMINI_VIDEO_RESOLUTION) ? DEFAULT_GEMINI_VIDEO_RESOLUTION : supported[0];
}

// Keeps an output size the model offers under the given image task; otherwise
// falls back to the first one offered.
function clampQuality(
    value: GeminiQuality,
    modelDef: ModelDefinition | undefined,
    task: GeminiImageTask
): GeminiQuality {
    const choices = resolveGeminiQualities(modelDef, task);
    if (choices.length === 0 || choices.includes(value)) return value;
    return choices[0];
}

// =============================================================================
// State shape
// =============================================================================
// Provider-specific fields are nested into `gemini` / `openai` sub-objects so
// the two providers stay completely symmetric. Common fields (prompt, model,
// numberOfImages, references, editMode) sit at the top level.

type GeminiParamsState = {
    negativePrompt: string;
    aspectRatio: GeminiAspectRatio;
    quality: GeminiQuality;
    duration: GeminiVideoDuration;
    resolution: GeminiVideoResolution;
    styleSelection: string;
    styleInstruction: string;
    voice: string;
    imageTask: GeminiImageTask;
    thinkingLevel: GeminiThinkingLevel;
    background: GeminiImageBackground;
    referenceAudioPath: string | null;
    referenceAudioMode: GeminiReferenceAudioMode;
};

type OpenAIParamsState = {
    size: OpenAIImageSize;
    quality: OpenAIImageQuality;
    outputFormat: OpenAIOutputFormat;
    background: OpenAIBackground;
    negativePrompt: string;
    moderation: OpenAIModeration;
    complexity: OpenAIComplexity;
};

type GenerationState = {
    provider: ApiProvider;
    model: string;
    prompt: string;
    numberOfImages: number;
    referenceImagePaths: string[];
    referenceImageThumbnails: Map<string, string>;
    editMode: boolean;
    gemini: GeminiParamsState;
    openai: OpenAIParamsState;
    // Song the prompt edits. Null while creating a new song.
    musicEditSource: HistoryEntry | null;
    // Latest song made by editing the current source.
    musicEditResult: HistoryEntry | null;
    isGenerating: boolean;
    generationProgress: GenerationProgress | null;
    error: ApiErrorDetail | null;

    // Actions
    setProvider: (provider: ApiProvider) => void;
    setModel: (model: string) => void;
    setPrompt: (prompt: string) => void;
    setNumberOfImages: (count: number) => void;
    setEditMode: (editMode: boolean) => void;

    // Gemini setters
    setGeminiNegativePrompt: (negativePrompt: string) => void;
    setGeminiAspectRatio: (aspectRatio: GeminiAspectRatio) => void;
    setGeminiQuality: (quality: GeminiQuality) => void;
    setGeminiDuration: (duration: GeminiVideoDuration) => void;
    setGeminiResolution: (resolution: GeminiVideoResolution) => void;
    setGeminiStyleSelection: (id: string) => void;
    setGeminiStyleInstruction: (instruction: string) => void;
    setGeminiVoice: (voice: string) => void;
    setGeminiImageTask: (imageTask: GeminiImageTask) => void;
    setGeminiThinkingLevel: (thinkingLevel: GeminiThinkingLevel) => void;
    setGeminiBackground: (background: GeminiImageBackground) => void;
    setGeminiReferenceAudio: (audioPath: string | null) => void;
    setGeminiReferenceAudioMode: (mode: GeminiReferenceAudioMode) => void;

    startMusicEdit: (entry: HistoryEntry) => void;
    cancelMusicEdit: () => void;

    // OpenAI setters
    setOpenAISize: (size: OpenAIImageSize) => void;
    setOpenAIQuality: (quality: OpenAIImageQuality) => void;
    setOpenAIOutputFormat: (format: OpenAIOutputFormat) => void;
    setOpenAIBackground: (background: OpenAIBackground) => void;
    setOpenAINegativePrompt: (negativePrompt: string) => void;
    setOpenAIModeration: (moderation: OpenAIModeration) => void;
    setOpenAIComplexity: (complexity: OpenAIComplexity) => void;

    addReferenceImages: (paths: string[]) => void;
    removeReferenceImage: (path: string) => void;
    clearReferenceImages: () => void;
    setReferenceImageThumbnail: (path: string, dataUrl: string) => void;

    restoreParams: (params: Partial<GenerationParams>, musicEditSource?: HistoryEntry | null) => void;
    generate: () => Promise<void>;
    // Shows an application-level error by its status key.
    reportError: (apiStatus: string) => void;
    clearError: () => void;
};

// =============================================================================
// Initial state helpers
// =============================================================================

function initialGemini(): GeminiParamsState {
    return {
        negativePrompt: '',
        aspectRatio: DEFAULT_GEMINI_ASPECT_RATIO,
        quality: DEFAULT_GEMINI_QUALITY,
        duration: DEFAULT_GEMINI_VIDEO_DURATION,
        resolution: DEFAULT_GEMINI_VIDEO_RESOLUTION,
        styleSelection: GEMINI_TTS_DEFAULT_STYLE,
        styleInstruction: GEMINI_TTS_DEFAULT_STYLE,
        voice: GEMINI_TTS_DEFAULT_VOICE,
        imageTask: DEFAULT_GEMINI_IMAGE_TASK,
        thinkingLevel: DEFAULT_GEMINI_THINKING_LEVEL,
        background: DEFAULT_GEMINI_IMAGE_BACKGROUND,
        referenceAudioPath: null,
        referenceAudioMode: DEFAULT_GEMINI_REFERENCE_AUDIO_MODE,
    };
}

function initialOpenAI(): OpenAIParamsState {
    return {
        size: DEFAULT_OPENAI_SIZE,
        quality: DEFAULT_OPENAI_QUALITY,
        outputFormat: DEFAULT_OPENAI_OUTPUT_FORMAT,
        background: DEFAULT_OPENAI_BACKGROUND,
        negativePrompt: '',
        moderation: DEFAULT_OPENAI_MODERATION,
        complexity: DEFAULT_OPENAI_COMPLEXITY,
    };
}

function firstModelIdForProvider(provider: ApiProvider): string {
    const preferred = provider === 'openai' ? DEFAULT_OPENAI_MODEL_ID : DEFAULT_GEMINI_MODEL_ID;
    return (
        MODEL_DEFINITIONS.find(m => m.id === preferred && m.provider === provider)?.id ||
        MODEL_DEFINITIONS.find(m => m.provider === provider)?.id ||
        ''
    );
}

const initialProvider: ApiProvider = 'gemini';
const initialModel = firstModelIdForProvider(initialProvider);

export const useGenerationStore = create<GenerationState>((set, get) => ({
    provider: initialProvider,
    model: initialModel,
    prompt: '',
    numberOfImages: DEFAULT_NUMBER_OF_IMAGES,
    referenceImagePaths: [],
    referenceImageThumbnails: new Map(),
    editMode: false,
    gemini: initialGemini(),
    openai: initialOpenAI(),
    musicEditSource: null,
    musicEditResult: null,
    isGenerating: false,
    generationProgress: null,
    error: null,

    setProvider: (provider: ApiProvider) => {
        const state = get();
        if (state.provider === provider) return;
        // When the active provider changes, the previously-selected model is
        // likely from the other provider; reset to the provider's default.
        const nextModelId = firstModelIdForProvider(provider);
        set({ provider, model: nextModelId });
        // Re-run setModel logic to align provider-specific defaults to the model.
        if (nextModelId) get().setModel(nextModelId);
    },

    setModel: (model: string) => {
        const modelDef = MODEL_DEFINITIONS.find(m => m.id === model);
        if (!modelDef) {
            set({ model });
            return;
        }
        const state = get();

        // Provider follows the model. Switching mid-flight is supported even
        // if the user picked a model from the other provider directly.
        const provider = modelDef.provider;

        // Clamp numberOfImages to the model's max.
        const numberOfImages = Math.min(state.numberOfImages, modelDef.maxImages ?? 1);

        // Provider-specific clamping. Each provider only mutates its own sub-state.
        let gemini = state.gemini;
        let openai = state.openai;
        if (provider === 'gemini') {
            const g = modelDef.gemini;
            const aspectRatio = g?.supportedAspectRatios?.includes(state.gemini.aspectRatio)
                ? state.gemini.aspectRatio
                : (g?.supportedAspectRatios?.[0] ?? DEFAULT_GEMINI_ASPECT_RATIO);
            // A model without the current image task falls back to ordinary
            // generation; the output size is then clamped for that task.
            const imageTask = resolveGeminiImageTask(modelDef, state.gemini.imageTask);
            const quality = clampQuality(state.gemini.quality, modelDef, imageTask);
            const duration = clampDuration(state.gemini.duration, g?.supportedDurations);
            const resolution = clampResolution(state.gemini.resolution, g?.supportedResolutions);
            gemini = { ...state.gemini, aspectRatio, quality, duration, resolution, imageTask };
        } else {
            const o = modelDef.openai;
            const size = o?.supportedSizes.includes(state.openai.size)
                ? state.openai.size
                : (o?.supportedSizes[0] ?? DEFAULT_OPENAI_SIZE);
            // Snap back to the model's cheapest tier when switching to a model
            // that lacks the current one (earlier models stop at high).
            const quality = o?.supportedQualities.includes(state.openai.quality)
                ? state.openai.quality
                : (o?.supportedQualities[0] ?? DEFAULT_OPENAI_QUALITY);
            // If the model doesn't support background, the UI hides it; we keep
            // the user's prior choice so it persists when switching back.
            openai = { ...state.openai, size, quality };
        }

        // A reference recording and a song to edit stay only while the model
        // accepts them.
        if (!modelDef.gemini?.supportsReferenceAudio) gemini = { ...gemini, referenceAudioPath: null };
        const keepsMusicEdit = modelDef.gemini?.supportsMusicEdit === true;

        // Drop reference images that exceed the new model's cap. Models that
        // do not accept references at all drop everything.
        const maxRefs = resolveMaxReferenceImages(modelDef);
        const cappedRefs = state.referenceImagePaths.slice(0, maxRefs);
        const cappedThumbs = new Map(state.referenceImageThumbnails);
        for (const p of state.referenceImagePaths.slice(maxRefs)) cappedThumbs.delete(p);

        // editMode only makes sense when there are references AND the model
        // supports edit. Upscaling takes the attached images as they are.
        const editMode =
            state.editMode &&
            cappedRefs.length > 0 &&
            Boolean(modelDef.supportsImageEdit) &&
            resolveGeminiImageTask(modelDef, gemini.imageTask) !== 'upscale';

        set({
            provider,
            model,
            numberOfImages,
            gemini,
            openai,
            musicEditSource: keepsMusicEdit ? state.musicEditSource : null,
            musicEditResult: keepsMusicEdit ? state.musicEditResult : null,
            referenceImagePaths: cappedRefs,
            referenceImageThumbnails: cappedThumbs,
            editMode,
        });
    },

    setPrompt: (prompt: string) => set({ prompt }),
    setNumberOfImages: (count: number) => set({ numberOfImages: count }),
    setEditMode: (editMode: boolean) => {
        // Edit mode operates on exactly one reference image — when enabling,
        // drop any extras (keep the first slot) so the request body never has
        // to truncate downstream.
        if (!editMode) {
            set({ editMode });
            return;
        }
        const state = get();
        if (state.referenceImagePaths.length <= 1) {
            set({ editMode });
            return;
        }
        const kept = state.referenceImagePaths[0];
        const newThumbnails = new Map<string, string>();
        const thumb = state.referenceImageThumbnails.get(kept);
        if (thumb !== undefined) newThumbnails.set(kept, thumb);
        set({
            editMode,
            referenceImagePaths: [kept],
            referenceImageThumbnails: newThumbnails,
        });
    },

    setGeminiNegativePrompt: (negativePrompt: string) => set(s => ({ gemini: { ...s.gemini, negativePrompt } })),
    setGeminiAspectRatio: (aspectRatio: GeminiAspectRatio) => set(s => ({ gemini: { ...s.gemini, aspectRatio } })),
    setGeminiQuality: (quality: GeminiQuality) => set(s => ({ gemini: { ...s.gemini, quality } })),
    setGeminiDuration: (duration: GeminiVideoDuration) => set(s => ({ gemini: { ...s.gemini, duration } })),
    setGeminiResolution: (resolution: GeminiVideoResolution) => set(s => ({ gemini: { ...s.gemini, resolution } })),
    setGeminiStyleSelection: (id: string) => {
        if (id === GEMINI_TTS_STYLE_CUSTOM_ID) {
            set(s => ({ gemini: { ...s.gemini, styleSelection: GEMINI_TTS_STYLE_CUSTOM_ID } }));
            return;
        }
        if (getStyleInstructions().includes(id)) {
            set(s => ({ gemini: { ...s.gemini, styleSelection: id, styleInstruction: id } }));
        }
    },
    setGeminiStyleInstruction: (instruction: string) => {
        const isPreset = getStyleInstructions().includes(instruction);
        set(s => ({
            gemini: {
                ...s.gemini,
                styleInstruction: instruction,
                styleSelection: isPreset ? instruction : GEMINI_TTS_STYLE_CUSTOM_ID,
            },
        }));
    },
    setGeminiVoice: (voice: string) => set(s => ({ gemini: { ...s.gemini, voice } })),
    setGeminiImageTask: (imageTask: GeminiImageTask) => {
        // Upscaling offers only 2K and larger and works on the attached images
        // as they are, so the size is clamped and edit mode is turned off.
        const state = get();
        const modelDef = MODEL_DEFINITIONS.find(m => m.id === state.model);
        const quality = clampQuality(state.gemini.quality, modelDef, imageTask);
        set({
            gemini: { ...state.gemini, imageTask, quality },
            editMode: imageTask === 'upscale' ? false : state.editMode,
        });
    },
    setGeminiThinkingLevel: (thinkingLevel: GeminiThinkingLevel) =>
        set(s => ({ gemini: { ...s.gemini, thinkingLevel } })),
    setGeminiBackground: (background: GeminiImageBackground) => set(s => ({ gemini: { ...s.gemini, background } })),
    setGeminiReferenceAudio: (audioPath: string | null) => {
        const state = get();
        const modelDef = MODEL_DEFINITIONS.find(m => m.id === state.model);
        // A song being edited is itself the audio input, so it takes no other.
        if (audioPath && (!modelDef?.gemini?.supportsReferenceAudio || state.musicEditSource)) return;
        set({ gemini: { ...state.gemini, referenceAudioPath: audioPath } });
    },
    setGeminiReferenceAudioMode: (referenceAudioMode: GeminiReferenceAudioMode) =>
        set(s => ({ gemini: { ...s.gemini, referenceAudioMode } })),

    startMusicEdit: (entry: HistoryEntry) => {
        get().setModel(resolveRestoreModelId(entry.model));
        // The prompt now describes a change, so text written for a new song is
        // cleared rather than sent as an edit instruction.
        set(s => ({
            prompt: '',
            musicEditSource: entry,
            musicEditResult: null,
            gemini: { ...s.gemini, referenceAudioPath: null },
        }));
    },
    cancelMusicEdit: () => set({ prompt: '', musicEditSource: null, musicEditResult: null }),

    setOpenAISize: (size: OpenAIImageSize) => set(s => ({ openai: { ...s.openai, size } })),
    setOpenAIQuality: (quality: OpenAIImageQuality) => set(s => ({ openai: { ...s.openai, quality } })),
    setOpenAIOutputFormat: (outputFormat: OpenAIOutputFormat) => set(s => ({ openai: { ...s.openai, outputFormat } })),
    setOpenAIBackground: (background: OpenAIBackground) => {
        // Transparent backgrounds require an alpha-capable format; the panel
        // re-renders with JPEG removed, but if the user already had JPEG
        // selected, snap them to PNG silently.
        set(s => {
            const next = { ...s.openai, background };
            if (background === 'transparent' && next.outputFormat === 'jpeg') {
                next.outputFormat = 'png';
            }
            return { openai: next };
        });
    },
    setOpenAINegativePrompt: (negativePrompt: string) => set(s => ({ openai: { ...s.openai, negativePrompt } })),
    setOpenAIModeration: (moderation: OpenAIModeration) => set(s => ({ openai: { ...s.openai, moderation } })),
    setOpenAIComplexity: (complexity: OpenAIComplexity) => set(s => ({ openai: { ...s.openai, complexity } })),

    addReferenceImages: (paths: string[]) => {
        const state = get();
        const modelDef = MODEL_DEFINITIONS.find(m => m.id === state.model);
        if (!modelDef?.supportsReferenceFile) return;
        // Edit mode forces a single-slot behavior regardless of model cap so
        // the request body never carries more than one reference.
        const maxRefs = resolveMaxReferenceImages(modelDef, { editMode: state.editMode });
        if (maxRefs <= 0) return;
        // Single-slot (edit mode): latest attachment overwrites the prior one;
        // multi-slot models append uniquely.
        if (maxRefs === 1) {
            const next = paths[paths.length - 1];
            if (!next) return;
            set({ referenceImagePaths: [next], referenceImageThumbnails: new Map() });
            window.imaginai.getThumbnail(next).then(dataUrl => {
                if (dataUrl) get().setReferenceImageThumbnail(next, dataUrl);
            });
            return;
        }
        const existing = new Set(state.referenceImagePaths);
        const newPaths = paths.filter(p => !existing.has(p));
        const remainingSlots = Math.max(0, maxRefs - state.referenceImagePaths.length);
        const accepted = newPaths.slice(0, remainingSlots);
        if (accepted.length > 0) {
            set({ referenceImagePaths: [...state.referenceImagePaths, ...accepted] });
            for (const p of accepted) {
                window.imaginai.getThumbnail(p).then(dataUrl => {
                    if (dataUrl) get().setReferenceImageThumbnail(p, dataUrl);
                });
            }
        }
    },

    removeReferenceImage: (path: string) => {
        const state = get();
        const newThumbnails = new Map(state.referenceImageThumbnails);
        newThumbnails.delete(path);
        const nextRefs = state.referenceImagePaths.filter(p => p !== path);
        set({
            referenceImagePaths: nextRefs,
            referenceImageThumbnails: newThumbnails,
            // editMode auto-toggles off when attachments drop to zero.
            editMode: nextRefs.length === 0 ? false : state.editMode,
        });
    },

    clearReferenceImages: () => set({ referenceImagePaths: [], referenceImageThumbnails: new Map(), editMode: false }),

    setReferenceImageThumbnail: (path: string, dataUrl: string) => {
        const state = get();
        const newThumbnails = new Map(state.referenceImageThumbnails);
        newThumbnails.set(path, dataUrl);
        set({ referenceImageThumbnails: newThumbnails });
    },

    restoreParams: (params: Partial<GenerationParams>, musicEditSource: HistoryEntry | null = null) => {
        const state = get();
        const provider = params.provider ?? state.provider;
        // A restored entry may reference a retired model (e.g. Imagen 4, which
        // shut down). Retired models are not selectable for generation, so map
        // them to their declared successor (Nano Banana 2 for Imagen 4). For
        // active models this is a no-op. Provider follows the resolved model.
        const requestedModel = params.model ?? state.model;
        const model = resolveRestoreModelId(requestedModel);
        const modelDef = MODEL_DEFINITIONS.find(m => m.id === model);
        const resolvedProvider = modelDef?.provider ?? provider;

        let gemini: GeminiParamsState = { ...state.gemini, referenceAudioPath: null };
        if (params.gemini) {
            const g = params.gemini;
            // Clamp aspect ratio / quality against the resolved model so a
            // retired-model entry restored onto its successor never carries an
            // unsupported value. The successor may not expose the original
            // option set (no-op when it does).
            const gd = modelDef?.gemini;
            const aspectRatio =
                g.aspectRatio && (!gd?.supportedAspectRatios || gd.supportedAspectRatios.includes(g.aspectRatio))
                    ? g.aspectRatio
                    : (gd?.supportedAspectRatios?.[0] ?? state.gemini.aspectRatio);
            // Entries without an image task are ordinary generations.
            const imageTask = resolveGeminiImageTask(modelDef, g.imageTask);
            const quality = clampQuality(g.quality ?? state.gemini.quality, modelDef, imageTask);
            gemini = {
                ...state.gemini,
                negativePrompt: g.negativePrompt ?? state.gemini.negativePrompt,
                // Upscaling keeps the source aspect ratio, so an upscale entry
                // leaves the current selection unchanged.
                aspectRatio: imageTask === 'upscale' ? state.gemini.aspectRatio : aspectRatio,
                quality,
                imageTask,
                thinkingLevel: g.thinkingLevel ?? state.gemini.thinkingLevel,
                background: g.background ?? state.gemini.background,
                // Values outside the resolved model's range (e.g. from a retired
                // model) snap to the nearest supported setting.
                duration: clampDuration(g.duration ?? state.gemini.duration, gd?.supportedDurations),
                resolution: clampResolution(g.resolution ?? state.gemini.resolution, gd?.supportedResolutions),
                styleInstruction: g.styleInstruction ?? state.gemini.styleInstruction,
                styleSelection: g.styleInstruction
                    ? getStyleInstructions().includes(g.styleInstruction)
                        ? g.styleInstruction
                        : GEMINI_TTS_STYLE_CUSTOM_ID
                    : state.gemini.styleSelection,
                voice: g.voice ?? state.gemini.voice,
                referenceAudioPath: gd?.supportsReferenceAudio ? (g.referenceAudioPath ?? null) : null,
                referenceAudioMode: g.referenceAudioMode ?? state.gemini.referenceAudioMode,
            };
        }

        let openai = state.openai;
        if (params.openai) {
            // Clamp size / quality against the resolved model, the same way the
            // Gemini branch above does: a retired-model entry restored onto its
            // successor must never carry a value that model would reject (e.g.
            // the `max` quality tier, which earlier GPT Image models reject).
            const od = modelDef?.openai;
            const size =
                params.openai.size && (!od || od.supportedSizes.includes(params.openai.size))
                    ? params.openai.size
                    : (od?.supportedSizes[0] ?? state.openai.size);
            const quality =
                params.openai.quality && (!od || od.supportedQualities.includes(params.openai.quality))
                    ? params.openai.quality
                    : (od?.supportedQualities[0] ?? state.openai.quality);
            const p = params.openai;
            openai = {
                ...state.openai,
                negativePrompt: p.negativePrompt ?? state.openai.negativePrompt,
                background: p.background ?? state.openai.background,
                size,
                quality,
                outputFormat: p.outputFormat ?? state.openai.outputFormat,
                moderation: p.moderation ?? state.openai.moderation,
                complexity: p.complexity ?? state.openai.complexity,
            };
        }

        // Restore reference images: only swap when the source entry actually
        // carried them. The model may not accept references — setModel-style
        // clamping happens here so the new state never violates the model cap.
        const incomingRefs = params.referenceImagePaths ?? state.referenceImagePaths;
        const requestedEditMode = params.editMode ?? state.editMode;
        // Edit mode forces a single-slot behavior regardless of the model cap.
        const cap = resolveMaxReferenceImages(modelDef, { editMode: requestedEditMode });
        const referenceImagePaths = incomingRefs.slice(0, cap);
        const referenceImageThumbnails = new Map<string, string>();
        for (const p of referenceImagePaths) {
            const existing = state.referenceImageThumbnails.get(p);
            if (existing) referenceImageThumbnails.set(p, existing);
        }
        // editMode requires both the model to support it AND at least one ref,
        // and does not apply to upscaling.
        const editMode =
            requestedEditMode &&
            referenceImagePaths.length > 0 &&
            Boolean(modelDef?.supportsImageEdit) &&
            resolveGeminiImageTask(modelDef, gemini.imageTask) !== 'upscale';

        // Clamp the image count to the resolved model's cap (the successor of a
        // retired model may allow fewer than the original).
        const requestedCount = params.numberOfImages ?? state.numberOfImages;
        const numberOfImages = Math.min(requestedCount, modelDef?.maxImages ?? 1);

        set({
            provider: resolvedProvider,
            model,
            prompt: params.prompt ?? state.prompt,
            numberOfImages,
            referenceImagePaths,
            referenceImageThumbnails,
            editMode,
            gemini,
            openai,
            musicEditSource: modelDef?.gemini?.supportsMusicEdit ? musicEditSource : null,
            musicEditResult: null,
        });

        // Fetch any thumbnails we don't already have cached so the restored
        // attachments render in the panel after restore completes.
        for (const p of referenceImagePaths) {
            if (referenceImageThumbnails.has(p)) continue;
            window.imaginai.getThumbnail(p).then(dataUrl => {
                if (dataUrl) get().setReferenceImageThumbnail(p, dataUrl);
            });
        }
    },

    generate: async () => {
        const state = get();
        const modelDef = MODEL_DEFINITIONS.find(m => m.id === state.model);
        const isVideo = modelDef?.mediaType === 'video';
        const editSourceId = modelDef?.gemini?.supportsMusicEdit ? state.musicEditSource?.id : undefined;

        set({ isGenerating: true, error: null, generationProgress: null });

        const unsubProgress = window.imaginai.onGenerationProgress(progress => {
            set({ generationProgress: progress });
        });

        try {
            // Build provider-specific sub-object. The renderer never collects a
            // seed (the SDK rejects it in Developer API mode); the server may
            // still return one and it flows into the history entry on the main
            // side via the response, not the request.
            let geminiSub: GenerationParams['gemini'] | undefined;
            if (state.provider === 'gemini') {
                const isVoiceModel = modelDef?.mediaType === 'voice';
                // Duration/resolution only apply to video models that actually
                // expose them. Omitting what a model doesn't accept keeps the
                // request and the history entry honest.
                const hasDuration = isVideo && (modelDef?.gemini?.supportedDurations?.length ?? 0) > 0;
                const hasResolution = isVideo && (modelDef?.gemini?.supportedResolutions?.length ?? 0) > 0;
                // Nano Banana 3 settings are sent only to models that declare
                // them, and only where they apply: upscaling takes no prompt and
                // ignores thinking, and the background applies to ordinary
                // generation alone.
                const caps = modelDef?.gemini;
                const imageTask = caps?.supportedImageTasks?.length
                    ? resolveGeminiImageTask(modelDef, state.gemini.imageTask)
                    : undefined;
                const isUpscale = imageTask === 'upscale';
                const referenceAudioPath =
                    caps?.supportsReferenceAudio && !editSourceId
                        ? (state.gemini.referenceAudioPath ?? undefined)
                        : undefined;
                geminiSub = {
                    negativePrompt: isUpscale ? '' : state.gemini.negativePrompt,
                    aspectRatio: state.gemini.aspectRatio,
                    quality: state.gemini.quality,
                    duration: hasDuration ? state.gemini.duration : undefined,
                    resolution: hasResolution ? state.gemini.resolution : undefined,
                    styleInstruction: isVoiceModel ? state.gemini.styleInstruction : undefined,
                    voice: isVoiceModel ? state.gemini.voice : undefined,
                    imageTask,
                    thinkingLevel: caps?.supportsThinkingLevel && !isUpscale ? state.gemini.thinkingLevel : undefined,
                    background:
                        caps?.supportsBackground && (imageTask ?? DEFAULT_GEMINI_IMAGE_TASK) === 'generate'
                            ? state.gemini.background
                            : undefined,
                    referenceAudioPath,
                    referenceAudioMode: referenceAudioPath ? state.gemini.referenceAudioMode : undefined,
                    musicEditSourceId: editSourceId,
                };
            }
            const isUpscaleRequest = geminiSub?.imageTask === 'upscale';
            // Complexity is sent only to models that accept it, so the request
            // and the history entry carry exactly what applied.
            let openaiSub: GenerationParams['openai'] | undefined;
            if (state.provider === 'openai') {
                const o = state.openai;
                openaiSub = {
                    size: o.size,
                    quality: o.quality,
                    outputFormat: o.outputFormat,
                    background: o.background,
                    negativePrompt: o.negativePrompt,
                    moderation: o.moderation,
                    complexity: modelDef?.openai?.supportsComplexity ? o.complexity : undefined,
                };
            }

            const params: GenerationParams = {
                provider: state.provider,
                model: state.model,
                prompt: isUpscaleRequest ? '' : state.prompt,
                numberOfImages: state.numberOfImages,
                referenceImagePaths: state.referenceImagePaths,
                editMode: isUpscaleRequest ? false : state.editMode || editSourceId !== undefined,
                gemini: geminiSub,
                openai: openaiSub,
            };

            const result = await window.imaginai.executeGeneration(params);
            if (!result.success) {
                set({ error: result.error });
                throw new Error('Generation failed');
            }
            const [song] = result.entries;
            if (editSourceId && song?.gemini?.musicEditable && get().musicEditSource?.id === editSourceId) {
                set({ musicEditResult: song });
            }
        } catch (err) {
            if (!get().error) {
                set({
                    error: {
                        httpStatus: 0,
                        apiCode: null,
                        apiStatus: null,
                        apiMessage: err instanceof Error ? err.message : String(err),
                    },
                });
            }
            throw err;
        } finally {
            unsubProgress();
            set({ isGenerating: false, generationProgress: null });
        }
    },

    reportError: (apiStatus: string) => set({ error: { httpStatus: 0, apiCode: null, apiStatus, apiMessage: null } }),
    clearError: () => set({ error: null }),
}));
