import React from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    FormControl,
    FormControlLabel,
    IconButton,
    InputLabel,
    MenuItem,
    Select,
    TextField,
    Typography,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import { useGenerationStore } from '../stores/generation-store';
import { useAppStore } from '../stores/app-store';
import {
    GEMINI_TTS_STYLE_CUSTOM_ID,
    MODEL_DEFINITIONS,
    isReferenceAudioFile,
    resolveGeminiImageTask,
} from '../../shared/constants';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import CloseIcon from '@mui/icons-material/Close';
import AudioTagsDialog from './AudioTagsDialog';
import { MusicEditExamplesButton, MusicEditSourceCard, ReferenceAudioCard } from './MusicInputCards';

export default function PromptPanel() {
    const { t } = useTranslation();
    const {
        provider,
        model,
        prompt,
        gemini,
        openai,
        referenceImagePaths,
        referenceImageThumbnails,
        editMode,
        musicEditSource,
        setPrompt,
        addReferenceImages,
        removeReferenceImage,
        setGeminiNegativePrompt,
        setOpenAINegativePrompt,
        setGeminiStyleSelection,
        setGeminiStyleInstruction,
        setEditMode,
        setGeminiReferenceAudio,
    } = useGenerationStore();

    const currentModel = MODEL_DEFINITIONS.find(m => m.id === model);
    const supportsImageInput = currentModel?.supportsReferenceFile === true;
    // A song being edited is itself the audio input, so nothing else attaches.
    const supportsAudioInput = currentModel?.gemini?.supportsReferenceAudio === true && !musicEditSource;
    const supportsImageEdit = currentModel?.supportsImageEdit === true;
    // Common across providers. Negative prompt is wired to whichever provider
    // sub-state is active (gemini.negativePrompt / openai.negativePrompt).
    const supportsNegativePrompt = currentModel?.supportsNegativePrompt ?? false;
    const supportsAudioTags = currentModel?.gemini?.supportsAudioTags ?? false;
    const negativePromptValue = provider === 'openai' ? openai.negativePrompt : gemini.negativePrompt;
    const onNegativePromptChange = provider === 'openai' ? setOpenAINegativePrompt : setGeminiNegativePrompt;
    const isMusicModel = currentModel?.mediaType === 'music';
    const isVoiceModel = currentModel?.mediaType === 'voice';
    const isVideoModel = currentModel?.mediaType === 'video';
    // Upscaling sends the attached images alone: the prompt, negative prompt and
    // edit mode do not apply.
    const isUpscale = resolveGeminiImageTask(currentModel, gemini.imageTask) === 'upscale';

    const promptRef = React.useRef<HTMLTextAreaElement>(null);
    const [hasApiKey, setHasApiKey] = React.useState(true);
    const [audioTagsOpen, setAudioTagsOpen] = React.useState(false);

    const activeKeyInfo = useAppStore(s => s.activeKeyInfo);

    React.useEffect(() => {
        promptRef.current?.focus();
    }, []);

    React.useEffect(() => {
        if (activeKeyInfo) setHasApiKey(activeKeyInfo.hasKey);
    }, [activeKeyInfo]);

    const handleSelectFiles = async () => {
        const paths = await window.imaginai.selectImages();
        if (paths.length > 0) {
            addReferenceImages(paths);
        }
    };

    const handleSelectAudio = async () => {
        const audioPath = await window.imaginai.selectAudio();
        if (audioPath) setGeminiReferenceAudio(audioPath);
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        const paths = Array.from(e.dataTransfer.files)
            .map(f => window.imaginai.getPathForFile(f))
            .filter(Boolean);
        if (supportsImageInput) {
            const imagePaths = paths.filter(p => /\.(png|jpe?g|webp)$/i.test(p));
            if (imagePaths.length > 0) addReferenceImages(imagePaths);
        }
        if (supportsAudioInput) {
            const audioPath = paths.find(isReferenceAudioFile);
            if (audioPath) setGeminiReferenceAudio(audioPath);
        }
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
    };

    // The edit-mode checkbox shows only when references are attached AND the
    // model supports image edit. Both conditions matter so the toggle never
    // appears in a state where the user can't act on it.
    const showEditModeToggle = supportsImageEdit && referenceImagePaths.length > 0 && !isUpscale;

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {/* API key not set banner */}
            {!hasApiKey && (
                <Alert severity='warning' variant='outlined'>
                    {t('apiKeyBanner.message')}
                </Alert>
            )}

            {/* TTS-only: Style preset + Style instruction (above the prompt) */}
            {isVoiceModel && (
                <>
                    <FormControl size='small' fullWidth>
                        <InputLabel>{t('gemini.tts.style.label')}</InputLabel>
                        <Select
                            value={gemini.styleSelection}
                            label={t('gemini.tts.style.label')}
                            onChange={e => setGeminiStyleSelection(e.target.value)}
                        >
                            {(
                                t('gemini.tts.style.presets', { returnObjects: true }) as {
                                    name: string;
                                    effect: string;
                                    instruction: string;
                                }[]
                            ).map(p => (
                                <MenuItem key={p.instruction} value={p.instruction}>
                                    {`${p.name} : ${p.effect}`}
                                </MenuItem>
                            ))}
                            <MenuItem value={GEMINI_TTS_STYLE_CUSTOM_ID}>{t('gemini.tts.style.custom')}</MenuItem>
                        </Select>
                    </FormControl>
                    <TextField
                        size='small'
                        fullWidth
                        multiline
                        minRows={2}
                        maxRows={4}
                        label={t('gemini.tts.style.instructionLabel')}
                        value={gemini.styleInstruction}
                        onChange={e => setGeminiStyleInstruction(e.target.value)}
                    />
                </>
            )}

            {musicEditSource && <MusicEditSourceCard />}

            {/* Prompt label row (audio tags / edit examples button) */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography variant='body2' sx={{ fontWeight: 500 }}>
                    {t(isVoiceModel ? 'prompt.labelTts' : 'prompt.label')}
                </Typography>
                {supportsAudioTags && (
                    <Button
                        size='small'
                        variant='outlined'
                        onClick={() => setAudioTagsOpen(true)}
                        sx={{ py: 0, px: 1, minHeight: 22, fontSize: '0.75rem', lineHeight: 1.4 }}
                    >
                        {t('audioTags.button.label')}
                    </Button>
                )}
                {musicEditSource && <MusicEditExamplesButton />}
            </Box>

            {supportsAudioInput && gemini.referenceAudioPath && <ReferenceAudioCard />}

            {/* Reference image attachment block */}
            {supportsImageInput && referenceImagePaths.length > 0 && (
                <Box
                    sx={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 1,
                        p: 1,
                        borderRadius: 1,
                        bgcolor: 'action.hover',
                    }}
                >
                    {referenceImagePaths.map(imgPath => (
                        <Box
                            key={imgPath}
                            sx={{
                                position: 'relative',
                                width: 72,
                                height: 72,
                                borderRadius: 1,
                                overflow: 'hidden',
                                border: 1,
                                borderColor: 'divider',
                            }}
                        >
                            <Box
                                component='img'
                                src={referenceImageThumbnails.get(imgPath) || ''}
                                alt=''
                                sx={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                }}
                            />
                            <IconButton
                                size='small'
                                onClick={() => removeReferenceImage(imgPath)}
                                sx={{
                                    position: 'absolute',
                                    top: 0,
                                    right: 0,
                                    bgcolor: 'rgba(0,0,0,0.6)',
                                    color: 'white',
                                    p: 0.25,
                                    '&:hover': { bgcolor: 'rgba(0,0,0,0.8)' },
                                }}
                            >
                                <CloseIcon sx={{ fontSize: 14 }} />
                            </IconButton>
                        </Box>
                    ))}
                    {isVideoModel && (
                        <Typography variant='caption' color='text.secondary' sx={{ ml: 0.5 }}>
                            {t('prompt.videoReferenceHint', { count: currentModel?.maxReferenceImages ?? 0 })}
                        </Typography>
                    )}
                </Box>
            )}

            {/* Prompt textarea */}
            <Box onDrop={handleDrop} onDragOver={handleDragOver}>
                <TextField
                    inputRef={promptRef}
                    multiline
                    minRows={3}
                    maxRows={8}
                    fullWidth
                    size='small'
                    placeholder={t(
                        isVoiceModel
                            ? 'prompt.placeholderTts'
                            : musicEditSource
                              ? 'prompt.placeholderMusicEdit'
                              : isMusicModel
                                ? 'prompt.placeholderMusic'
                                : 'prompt.placeholder'
                    )}
                    value={prompt}
                    onChange={e => setPrompt(e.target.value)}
                    disabled={isUpscale}
                    helperText={isUpscale ? t('prompt.upscaleHint') : undefined}
                />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 0.5 }}>
                    <Typography variant='caption' color='text.secondary'>
                        {t('prompt.charCount', { count: prompt.length })}
                    </Typography>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        {showEditModeToggle && (
                            <FormControlLabel
                                control={
                                    <Checkbox
                                        size='small'
                                        checked={editMode}
                                        onChange={e => setEditMode(e.target.checked)}
                                    />
                                }
                                label={
                                    <Typography variant='caption' sx={{ whiteSpace: 'nowrap' }}>
                                        {t('parameter.editMode.label')}
                                    </Typography>
                                }
                                sx={{ m: 0 }}
                            />
                        )}
                        {supportsImageInput && (
                            <Button
                                size='small'
                                startIcon={<AttachFileIcon />}
                                onClick={handleSelectFiles}
                                variant='text'
                            >
                                {t('referenceImages.selectFiles')}
                            </Button>
                        )}
                        {supportsAudioInput && (
                            <Button
                                size='small'
                                startIcon={<AttachFileIcon />}
                                onClick={handleSelectAudio}
                                variant='text'
                            >
                                {t('music.reference.attach')}
                            </Button>
                        )}
                    </Box>
                </Box>
            </Box>

            {/* Negative Prompt - hidden when model does not support it */}
            {supportsNegativePrompt && !isUpscale && (
                <>
                    <Typography variant='body2' sx={{ fontWeight: 500 }}>
                        {t('negativePrompt.label')}
                    </Typography>
                    <TextField
                        multiline
                        minRows={2}
                        maxRows={4}
                        fullWidth
                        size='small'
                        placeholder={t('negativePrompt.placeholder')}
                        value={negativePromptValue}
                        onChange={e => onNegativePromptChange(e.target.value)}
                    />
                </>
            )}

            {supportsAudioTags && <AudioTagsDialog open={audioTagsOpen} onClose={() => setAudioTagsOpen(false)} />}
        </Box>
    );
}
