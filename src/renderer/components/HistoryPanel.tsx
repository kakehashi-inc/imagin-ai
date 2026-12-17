import React from 'react';
import {
    Box,
    Button,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogContentText,
    DialogTitle,
    FormControl,
    IconButton,
    InputAdornment,
    LinearProgress,
    Menu,
    MenuItem,
    Select,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
    Typography,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import { useHistoryStore } from '../stores/history-store';
import { useGenerationStore } from '../stores/generation-store';
import { useAppStore } from '../stores/app-store';
import type { HistoryEntry, MediaType } from '../../shared/types';
import {
    ALL_MODEL_DEFINITIONS,
    DEFAULT_OPENAI_MODERATION,
    MODEL_DEFINITIONS,
    isReferenceAudioFile,
} from '../../shared/constants';
import ProviderIcon from './ProviderIcon';
import ImageIcon from '@mui/icons-material/Image';
import VideocamIcon from '@mui/icons-material/Videocam';
import MusicNoteIcon from '@mui/icons-material/MusicNote';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutlined';
import RecordVoiceOverIcon from '@mui/icons-material/RecordVoiceOver';
import SearchIcon from '@mui/icons-material/Search';

type ContextMenuState = {
    mouseX: number;
    mouseY: number;
    entry: HistoryEntry;
} | null;

type ConfirmDialogState = {
    open: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
};

function formatFileSize(bytes: number): string {
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${bytes} B`;
}

function formatDecimal(value: number): string {
    return String(Math.round(value * 100) / 100);
}

function formatElapsedTime(ms: number): string {
    const totalSeconds = ms / 1000;

    if (totalSeconds < 60) {
        return `${formatDecimal(totalSeconds)}s`;
    }
    if (totalSeconds < 3600) {
        const m = Math.floor(totalSeconds / 60);
        const s = totalSeconds % 60;
        return `${m}m${formatDecimal(s)}s`;
    }
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    return `${h}h${m}m${formatDecimal(s)}s`;
}

export default function HistoryPanel() {
    const { t } = useTranslation();
    const {
        entries,
        thumbnails,
        searchQuery,
        setSearchQuery,
        filterModel,
        setFilterModel,
        filterProvider,
        setFilterProvider,
        filterMediaType,
        setFilterMediaType,
        deleteEntry,
        deleteAll,
        exportAll,
        getFilteredEntries,
        loadThumbnail,
        loadMore,
        hasMore,
        isLoading,
    } = useHistoryStore();
    const {
        model,
        musicEditSource,
        addReferenceImages,
        setGeminiReferenceAudio,
        startMusicEdit,
        restoreParams,
        reportError,
    } = useGenerationStore();
    const activeProvider = useAppStore(s => s.activeKeyInfo?.provider);

    const currentModel = MODEL_DEFINITIONS.find(m => m.id === model);
    const supportsImageInput = currentModel?.supportsReferenceFile === true;
    const supportsAudioInput = currentModel?.gemini?.supportsReferenceAudio === true && !musicEditSource;

    const [contextMenu, setContextMenu] = React.useState<ContextMenuState>(null);
    const [headerMenuAnchor, setHeaderMenuAnchor] = React.useState<HTMLElement | null>(null);
    const [confirmDialog, setConfirmDialog] = React.useState<ConfirmDialogState>({
        open: false,
        title: '',
        message: '',
        onConfirm: () => {},
    });
    const [exportProgress, setExportProgress] = React.useState<number | null>(null);
    const [panelHeight, setPanelHeight] = React.useState(300);
    const resizeRef = React.useRef<{ startY: number; startHeight: number } | null>(null);

    // Build unique model list for the filter dropdown. The list is narrowed by
    // the active provider and mediaType filters so the user only sees models
    // they can still pick after the other filters are applied. provider /
    // mediaType ride along so the row renderer can show matching icons.
    const modelOptions = React.useMemo(() => {
        const usedModels = new Set(entries.map(e => e.model));
        // Merge active + retired definitions, then narrow to models that
        // actually appear in the history. Retired models (e.g. Imagen 4) stay
        // selectable as a filter so past entries remain reachable, but only when
        // such entries exist — the `usedModels` gate keeps the list honest.
        return ALL_MODEL_DEFINITIONS.filter(m => {
            if (!usedModels.has(m.id)) return false;
            if (filterProvider !== 'all' && m.provider !== filterProvider) return false;
            if (filterMediaType !== 'all' && m.mediaType !== filterMediaType) return false;
            return true;
        }).map(m => ({
            id: m.id,
            name: m.displayName,
            provider: m.provider,
            mediaType: m.mediaType,
        }));
    }, [entries, filterProvider, filterMediaType]);

    const renderMediaTypeIcon = (mediaType: MediaType) => {
        const sx = { fontSize: 16, color: 'text.secondary', flexShrink: 0 };
        switch (mediaType) {
            case 'video':
                return <VideocamIcon sx={sx} />;
            case 'music':
                return <MusicNoteIcon sx={sx} />;
            case 'voice':
                return <RecordVoiceOverIcon sx={sx} />;
            case 'image':
            default:
                return <ImageIcon sx={sx} />;
        }
    };

    // Listen for export progress events
    React.useEffect(() => {
        const unsubscribe = window.imaginai.onExportProgress((percent: number) => {
            setExportProgress(percent);
        });
        return unsubscribe;
    }, []);

    const filteredEntries = getFilteredEntries();

    // Lazy load thumbnails for visible entries
    const loadingRef = React.useRef(new Set<string>());
    React.useEffect(() => {
        for (const entry of filteredEntries) {
            // Audio entries show an icon and have no thumbnail.
            if (entry.mediaType === 'music' || entry.mediaType === 'voice') continue;
            const thumbPath = entry.generatedImagePaths[0];
            if (thumbPath && !thumbnails.has(thumbPath) && !loadingRef.current.has(thumbPath)) {
                loadingRef.current.add(thumbPath);
                loadThumbnail(thumbPath).finally(() => {
                    loadingRef.current.delete(thumbPath);
                });
            }
        }
    }, [filteredEntries, thumbnails, loadThumbnail]);

    // Infinite scroll: IntersectionObserver on sentinel element
    const sentinelRef = React.useRef<HTMLDivElement | null>(null);
    const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);

    React.useEffect(() => {
        const sentinel = sentinelRef.current;
        const container = scrollContainerRef.current;
        if (!sentinel || !container) return;

        const observer = new IntersectionObserver(
            entries => {
                if (entries[0].isIntersecting && hasMore && !isLoading && !searchQuery.trim()) {
                    loadMore();
                }
            },
            { root: container, rootMargin: '200px' }
        );

        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [hasMore, isLoading, loadMore, searchQuery]);

    // Resize handler
    const handleResizeStart = (e: React.MouseEvent) => {
        e.preventDefault();
        resizeRef.current = { startY: e.clientY, startHeight: panelHeight };

        const handleMouseMove = (ev: MouseEvent) => {
            if (resizeRef.current) {
                const delta = resizeRef.current.startY - ev.clientY;
                const newHeight = Math.max(150, Math.min(800, resizeRef.current.startHeight + delta));
                setPanelHeight(newHeight);
            }
        };

        const handleMouseUp = () => {
            resizeRef.current = null;
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
        };

        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
    };

    // Context menu handlers
    const handleContextMenu = (e: React.MouseEvent, entry: HistoryEntry) => {
        e.preventDefault();
        setContextMenu({ mouseX: e.clientX, mouseY: e.clientY, entry });
    };

    const handleCloseContextMenu = () => setContextMenu(null);

    // Whether an entry's result can be attached to the prompt of the current
    // model: images as reference images, songs as a reference recording.
    const canAddToPrompt = (entry: HistoryEntry | undefined): boolean => {
        if (entry?.mediaType === 'image') return supportsImageInput;
        if (entry?.mediaType === 'music') {
            return supportsAudioInput && isReferenceAudioFile(entry.generatedImagePaths[0] ?? '');
        }
        return false;
    };

    const handleAddToPrompt = () => {
        const entry = contextMenu?.entry;
        if (entry?.mediaType === 'music') {
            setGeminiReferenceAudio(entry.generatedImagePaths[0]);
        } else if (entry) {
            addReferenceImages(entry.generatedImagePaths);
        }
        handleCloseContextMenu();
    };

    const handleEditMusic = () => {
        if (contextMenu?.entry) startMusicEdit(contextMenu.entry);
        handleCloseContextMenu();
    };

    const handleSaveAs = async () => {
        if (contextMenu?.entry) {
            const mediaType = contextMenu.entry.mediaType;
            for (const filePath of contextMenu.entry.generatedImagePaths) {
                if (mediaType === 'music' || mediaType === 'voice') {
                    await window.imaginai.saveAudioAs(filePath);
                } else if (mediaType === 'video') {
                    await window.imaginai.saveVideoAs(filePath);
                } else {
                    await window.imaginai.saveImageAs(filePath);
                }
            }
        }
        handleCloseContextMenu();
    };

    const handleSaveSvgAs = async () => {
        const svgPath = contextMenu?.entry?.gemini?.svgPath;
        if (svgPath) await window.imaginai.saveImageAs(svgPath);
        handleCloseContextMenu();
    };

    const handleRestoreParams = async () => {
        const e = contextMenu?.entry;
        handleCloseContextMenu();
        if (e) {
            const editSourceId = e.gemini?.musicEditSourceId;
            const editSource = editSourceId ? await window.imaginai.getHistoryEntry(editSourceId) : null;
            // Restore per-provider sub-objects symmetrically; restoreParams in
            // the generation store merges the values into its own sub-state.
            restoreParams(
                {
                    provider: e.provider,
                    model: e.model,
                    prompt: e.prompt,
                    numberOfImages: e.numberOfImages,
                    referenceImagePaths: e.referenceImagePaths,
                    editMode: e.editMode,
                    gemini: e.gemini
                        ? {
                              negativePrompt: e.gemini.negativePrompt,
                              aspectRatio: e.gemini.aspectRatio,
                              quality: e.gemini.quality,
                              duration: e.gemini.videoDuration,
                              resolution: e.gemini.videoResolution,
                              styleInstruction: e.gemini.styleInstruction,
                              voice: e.gemini.voice,
                              imageTask: e.gemini.imageTask,
                              thinkingLevel: e.gemini.thinkingLevel,
                              background: e.gemini.background,
                              referenceAudioPath: e.gemini.referenceAudioPath,
                              referenceAudioMode: e.gemini.referenceAudioMode,
                          }
                        : undefined,
                    openai: e.openai
                        ? {
                              size: e.openai.size,
                              quality: e.openai.quality,
                              outputFormat: e.openai.outputFormat,
                              background: e.openai.background,
                              negativePrompt: e.openai.negativePrompt,
                              // An entry without a moderation value was generated
                              // with the API default.
                              moderation: e.openai.moderation ?? DEFAULT_OPENAI_MODERATION,
                              complexity: e.openai.complexity,
                          }
                        : undefined,
                },
                editSource
            );
            // Without its source song the restored prompt would create a new
            // song instead of editing one, so say that the source is gone.
            if (editSourceId && !editSource) reportError('EDIT_SOURCE_MISSING');
        }
    };

    const handleDeleteEntry = () => {
        if (contextMenu?.entry) {
            const entryId = contextMenu.entry.id;
            setConfirmDialog({
                open: true,
                title: t('common.confirm'),
                message: t('history.deleteConfirm'),
                onConfirm: () => {
                    deleteEntry(entryId);
                    setConfirmDialog(prev => ({ ...prev, open: false }));
                },
            });
        }
        handleCloseContextMenu();
    };

    // Header menu handlers
    const handleDeleteAll = () => {
        setHeaderMenuAnchor(null);
        setConfirmDialog({
            open: true,
            title: t('common.confirm'),
            message: t('history.deleteAllConfirm'),
            onConfirm: async () => {
                await deleteAll();
                setConfirmDialog(prev => ({ ...prev, open: false }));
            },
        });
    };

    const handleExportAll = () => {
        setHeaderMenuAnchor(null);
        setExportProgress(0);
        exportAll().finally(() => setExportProgress(null));
    };

    // Click to open viewer - open all generated images/videos/audio as separate modeless windows
    const handleEntryClick = (entry: HistoryEntry) => {
        const mediaType = entry.mediaType;
        const baseTitle =
            entry.prompt.substring(0, 60) ||
            (mediaType === 'voice'
                ? 'Generated Speech'
                : mediaType === 'music'
                  ? 'Generated Music'
                  : mediaType === 'video'
                    ? 'Generated Video'
                    : 'Generated Image');
        for (let i = 0; i < entry.generatedImagePaths.length; i++) {
            const title =
                entry.generatedImagePaths.length > 1
                    ? `${baseTitle} (${i + 1}/${entry.generatedImagePaths.length})`
                    : baseTitle;
            if (mediaType === 'music' || mediaType === 'voice') {
                // Sections are separate groups (each with its own heading box) — not concatenated.
                const sections: { label?: string; items: string[] }[] = [];
                if (mediaType === 'voice') {
                    if (entry.prompt) {
                        sections.push({
                            label: t('audioPlayer.section.spokenText'),
                            items: [entry.prompt],
                        });
                    }
                    if (entry.gemini?.audioTexts && entry.gemini.audioTexts.length > 0) {
                        sections.push({
                            label: t('audioPlayer.section.apiText'),
                            items: entry.gemini.audioTexts,
                        });
                    }
                } else if (entry.gemini?.audioTexts && entry.gemini.audioTexts.length > 0) {
                    sections.push({ items: entry.gemini.audioTexts });
                }
                window.imaginai.openAudioPlayer(
                    entry.generatedImagePaths[i],
                    title,
                    sections.length > 0 ? sections : undefined
                );
            } else if (mediaType === 'video') {
                window.imaginai.openVideoViewer(entry.generatedImagePaths[i], title);
            } else {
                window.imaginai.openImageViewer(entry.generatedImagePaths[i], title);
            }
        }
    };

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column' }}>
            {/* Resize handle */}
            <Box
                onMouseDown={handleResizeStart}
                sx={{
                    height: 6,
                    cursor: 'ns-resize',
                    bgcolor: 'divider',
                    '&:hover': { bgcolor: 'primary.main', opacity: 0.5 },
                    flexShrink: 0,
                }}
            />

            {/* Header */}
            <Box
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    px: 2,
                    py: 1,
                    flexShrink: 0,
                }}
            >
                <Typography variant='subtitle2' sx={{ fontWeight: 600, flexShrink: 0 }}>
                    {t('history.title')}
                </Typography>
                <IconButton size='small' onClick={e => setHeaderMenuAnchor(e.currentTarget)}>
                    <MoreHorizIcon fontSize='small' />
                </IconButton>

                {/* Provider filter — ProviderIcon-marked toggle group */}
                <ToggleButtonGroup
                    size='small'
                    exclusive
                    value={filterProvider}
                    onChange={(_e, v) => v && setFilterProvider(v)}
                    sx={{ ml: 1, flexShrink: 0, '& .MuiToggleButton-root': { py: 0.25, px: 0.75 } }}
                >
                    <ToggleButton value='all'>
                        <Tooltip title={t('history.filter.allProviders')}>
                            <Typography variant='caption' sx={{ fontSize: '0.7rem' }}>
                                {t('history.filter.all')}
                            </Typography>
                        </Tooltip>
                    </ToggleButton>
                    <ToggleButton value='gemini'>
                        <Tooltip title={t('provider.gemini')}>
                            <Box sx={{ display: 'flex', alignItems: 'center' }}>
                                <ProviderIcon provider='gemini' fontSize='small' />
                            </Box>
                        </Tooltip>
                    </ToggleButton>
                    <ToggleButton value='openai'>
                        <Tooltip title={t('provider.openai')}>
                            <Box sx={{ display: 'flex', alignItems: 'center' }}>
                                <ProviderIcon provider='openai' fontSize='small' />
                            </Box>
                        </Tooltip>
                    </ToggleButton>
                </ToggleButtonGroup>

                {/* MediaType filter — mediaType-icon toggle group */}
                <ToggleButtonGroup
                    size='small'
                    exclusive
                    value={filterMediaType}
                    onChange={(_e, v) => v && setFilterMediaType(v)}
                    sx={{ flexShrink: 0, '& .MuiToggleButton-root': { py: 0.25, px: 0.75 } }}
                >
                    <ToggleButton value='all'>
                        <Tooltip title={t('history.filter.allMediaTypes')}>
                            <Typography variant='caption' sx={{ fontSize: '0.7rem' }}>
                                {t('history.filter.all')}
                            </Typography>
                        </Tooltip>
                    </ToggleButton>
                    <ToggleButton value='image'>
                        <Tooltip title={t('history.filter.mediaType.image')}>
                            <ImageIcon sx={{ fontSize: 16 }} />
                        </Tooltip>
                    </ToggleButton>
                    <ToggleButton value='video'>
                        <Tooltip title={t('history.filter.mediaType.video')}>
                            <VideocamIcon sx={{ fontSize: 16 }} />
                        </Tooltip>
                    </ToggleButton>
                    <ToggleButton value='music'>
                        <Tooltip title={t('history.filter.mediaType.music')}>
                            <MusicNoteIcon sx={{ fontSize: 16 }} />
                        </Tooltip>
                    </ToggleButton>
                    <ToggleButton value='voice'>
                        <Tooltip title={t('history.filter.mediaType.voice')}>
                            <RecordVoiceOverIcon sx={{ fontSize: 16 }} />
                        </Tooltip>
                    </ToggleButton>
                </ToggleButtonGroup>

                <FormControl size='small' sx={{ minWidth: 140, ml: 'auto', flexShrink: 0 }}>
                    <Select
                        value={filterModel}
                        onChange={e => setFilterModel(e.target.value)}
                        displayEmpty
                        sx={{ fontSize: '0.8rem' }}
                        renderValue={value => {
                            if (!value) return t('history.allModels');
                            const opt = modelOptions.find(m => m.id === value);
                            if (!opt) return value;
                            return (
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                    <ProviderIcon provider={opt.provider} sx={{ fontSize: 16 }} />
                                    {renderMediaTypeIcon(opt.mediaType)}
                                    <Typography variant='caption' sx={{ fontSize: '0.8rem' }}>
                                        {opt.name}
                                    </Typography>
                                </Box>
                            );
                        }}
                    >
                        <MenuItem value=''>{t('history.allModels')}</MenuItem>
                        {modelOptions.map(m => (
                            <MenuItem key={m.id} value={m.id} sx={{ fontSize: '0.8rem' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                    <ProviderIcon provider={m.provider} sx={{ fontSize: 16 }} />
                                    {renderMediaTypeIcon(m.mediaType)}
                                    <span>{m.name}</span>
                                </Box>
                            </MenuItem>
                        ))}
                    </Select>
                </FormControl>
                <TextField
                    size='small'
                    type='search'
                    placeholder={t('history.searchPlaceholder')}
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    slotProps={{
                        input: {
                            startAdornment: (
                                <InputAdornment position='start'>
                                    <SearchIcon fontSize='small' />
                                </InputAdornment>
                            ),
                        },
                    }}
                    sx={{ maxWidth: 280 }}
                />
            </Box>

            {/* Thumbnail grid */}
            <Box
                ref={scrollContainerRef}
                sx={{
                    height: panelHeight,
                    overflowY: 'auto',
                    overflowX: 'hidden',
                    px: 2,
                    pb: 2,
                }}
            >
                {filteredEntries.length === 0 && !isLoading ? (
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}>
                        <Typography variant='body2' color='text.secondary'>
                            {t('history.empty')}
                        </Typography>
                    </Box>
                ) : (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5 }}>
                        {filteredEntries.map(entry => {
                            const thumbPath = entry.generatedImagePaths[0];
                            const thumbUrl = thumbPath ? thumbnails.get(thumbPath) : undefined;

                            return (
                                <Box
                                    key={entry.id}
                                    onClick={() => handleEntryClick(entry)}
                                    onContextMenu={e => handleContextMenu(e, entry)}
                                    sx={{
                                        width: 160,
                                        cursor: 'pointer',
                                        borderRadius: 1,
                                        overflow: 'hidden',
                                        border: 1,
                                        borderColor: 'divider',
                                        transition: 'box-shadow 0.2s',
                                        '&:hover': {
                                            boxShadow: 4,
                                            borderColor: 'primary.main',
                                        },
                                    }}
                                >
                                    <Box
                                        sx={{
                                            width: '100%',
                                            height: 120,
                                            bgcolor: 'action.hover',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            position: 'relative',
                                        }}
                                    >
                                        {entry.mediaType === 'voice' ? (
                                            <RecordVoiceOverIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
                                        ) : entry.mediaType === 'music' ? (
                                            <MusicNoteIcon sx={{ fontSize: 48, color: 'text.disabled' }} />
                                        ) : thumbUrl ? (
                                            <Box
                                                component='img'
                                                src={thumbUrl}
                                                alt=''
                                                sx={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                            />
                                        ) : (
                                            <Typography variant='caption' color='text.disabled'>
                                                ...
                                            </Typography>
                                        )}
                                        {entry.mediaType === 'video' && (
                                            <PlayCircleOutlineIcon
                                                sx={{
                                                    position: 'absolute',
                                                    top: '50%',
                                                    left: '50%',
                                                    transform: 'translate(-50%, -50%)',
                                                    fontSize: 40,
                                                    color: 'rgba(255,255,255,0.85)',
                                                    filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.5))',
                                                }}
                                            />
                                        )}
                                        {/* Provider badge — top-left corner of thumbnail */}
                                        <Box
                                            sx={{
                                                position: 'absolute',
                                                top: 4,
                                                left: 4,
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                width: 18,
                                                height: 18,
                                                borderRadius: '50%',
                                                bgcolor: 'rgba(0,0,0,0.55)',
                                                color: 'white',
                                            }}
                                        >
                                            <ProviderIcon provider={entry.provider} sx={{ fontSize: 12 }} />
                                        </Box>
                                        {/* Edit-mode badge — to the right of the provider badge */}
                                        {entry.editMode && (
                                            <Chip
                                                size='small'
                                                color='primary'
                                                label={t('history.editBadge')}
                                                sx={{
                                                    position: 'absolute',
                                                    top: 4,
                                                    left: 26,
                                                    height: 16,
                                                    fontSize: '0.6rem',
                                                    '& .MuiChip-label': { px: 0.5 },
                                                }}
                                            />
                                        )}
                                    </Box>
                                    <Box sx={{ p: 0.75 }}>
                                        <Typography
                                            variant='caption'
                                            sx={{
                                                display: '-webkit-box',
                                                WebkitLineClamp: 2,
                                                WebkitBoxOrient: 'vertical',
                                                overflow: 'hidden',
                                                lineHeight: 1.3,
                                                fontSize: '0.7rem',
                                            }}
                                        >
                                            {entry.prompt}
                                        </Typography>
                                        <Box sx={{ mt: 0.5, display: 'flex', justifyContent: 'space-between' }}>
                                            <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                                                <Typography
                                                    variant='caption'
                                                    color='text.secondary'
                                                    sx={{ fontSize: '0.6rem', lineHeight: 1.3 }}
                                                >
                                                    {entry.modelDisplayName}
                                                </Typography>
                                                {entry.mediaType === 'music' || entry.mediaType === 'voice' ? (
                                                    <Typography
                                                        variant='caption'
                                                        color='text.secondary'
                                                        sx={{ fontSize: '0.6rem', lineHeight: 1.3 }}
                                                    >
                                                        {(
                                                            entry.generatedImagePaths[0]
                                                                ?.toLowerCase()
                                                                .split('.')
                                                                .pop() ?? 'mp3'
                                                        ).toUpperCase()}
                                                    </Typography>
                                                ) : entry.mediaType === 'video' && entry.gemini?.videoDuration ? (
                                                    <Typography
                                                        variant='caption'
                                                        color='text.secondary'
                                                        sx={{ fontSize: '0.6rem', lineHeight: 1.3 }}
                                                    >
                                                        {entry.gemini.videoDuration}s{' '}
                                                        {entry.gemini.videoResolution ?? ''}
                                                    </Typography>
                                                ) : entry.imageWidth && entry.imageHeight ? (
                                                    <Typography
                                                        variant='caption'
                                                        color='text.secondary'
                                                        sx={{ fontSize: '0.6rem', lineHeight: 1.3 }}
                                                    >
                                                        {entry.imageWidth} x {entry.imageHeight}
                                                    </Typography>
                                                ) : null}
                                                {entry.fileSize != null ? (
                                                    <Typography
                                                        variant='caption'
                                                        color='text.secondary'
                                                        sx={{ fontSize: '0.6rem', lineHeight: 1.3 }}
                                                    >
                                                        {formatFileSize(entry.fileSize)}
                                                    </Typography>
                                                ) : null}
                                            </Box>
                                            <Box
                                                sx={{
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    alignItems: 'flex-end',
                                                }}
                                            >
                                                <Typography
                                                    variant='caption'
                                                    color='text.secondary'
                                                    sx={{ fontSize: '0.6rem', lineHeight: 1.3 }}
                                                >
                                                    {new Date(entry.updatedAt).toLocaleDateString()}
                                                </Typography>
                                                <Typography
                                                    variant='caption'
                                                    color='text.secondary'
                                                    sx={{ fontSize: '0.6rem', lineHeight: 1.3 }}
                                                >
                                                    {new Date(entry.updatedAt).toLocaleTimeString()}
                                                </Typography>
                                                {entry.elapsedMs != null && (
                                                    <Typography
                                                        variant='caption'
                                                        color='text.secondary'
                                                        sx={{ fontSize: '0.6rem', lineHeight: 1.3 }}
                                                    >
                                                        ({formatElapsedTime(entry.elapsedMs)})
                                                    </Typography>
                                                )}
                                            </Box>
                                        </Box>
                                    </Box>
                                </Box>
                            );
                        })}

                        {/* Sentinel for infinite scroll (hidden, triggers loadMore) */}
                        {!searchQuery.trim() && (
                            <Box ref={sentinelRef} sx={{ width: '100%', height: 1, flexShrink: 0 }} />
                        )}

                        {/* Loading indicator */}
                        {isLoading && (
                            <Box sx={{ width: '100%', display: 'flex', justifyContent: 'center', py: 2 }}>
                                <CircularProgress size={24} />
                            </Box>
                        )}
                    </Box>
                )}
            </Box>

            {/* Context menu */}
            <Menu
                open={contextMenu !== null}
                onClose={handleCloseContextMenu}
                anchorReference='anchorPosition'
                anchorPosition={contextMenu ? { top: contextMenu.mouseY, left: contextMenu.mouseX } : undefined}
            >
                <MenuItem onClick={handleAddToPrompt} disabled={!canAddToPrompt(contextMenu?.entry)}>
                    {t('contextMenu.addToPrompt')}
                </MenuItem>
                {contextMenu?.entry?.gemini?.musicEditable && (
                    <MenuItem onClick={handleEditMusic} disabled={activeProvider !== contextMenu.entry.provider}>
                        {t('contextMenu.editMusic')}
                    </MenuItem>
                )}
                {/* A layered SVG entry offers its PNG preview and its SVG as separate saves. */}
                {contextMenu?.entry?.gemini?.svgPath ? (
                    [
                        <MenuItem key='png' onClick={handleSaveAs}>
                            {t('contextMenu.saveAsPng')}
                        </MenuItem>,
                        <MenuItem key='svg' onClick={handleSaveSvgAs}>
                            {t('contextMenu.saveAsSvg')}
                        </MenuItem>,
                    ]
                ) : (
                    <MenuItem onClick={handleSaveAs}>{t('contextMenu.saveAs')}</MenuItem>
                )}
                <MenuItem onClick={handleRestoreParams}>{t('contextMenu.restoreParams')}</MenuItem>
                <MenuItem onClick={handleDeleteEntry}>{t('contextMenu.delete')}</MenuItem>
            </Menu>

            {/* Header menu */}
            <Menu
                anchorEl={headerMenuAnchor}
                open={Boolean(headerMenuAnchor)}
                onClose={() => setHeaderMenuAnchor(null)}
            >
                <MenuItem onClick={handleExportAll}>{t('historyMenu.exportAll')}</MenuItem>
                <MenuItem onClick={handleDeleteAll}>{t('historyMenu.deleteAll')}</MenuItem>
            </Menu>

            {/* Confirm dialog */}
            <Dialog open={confirmDialog.open} onClose={() => setConfirmDialog(prev => ({ ...prev, open: false }))}>
                <DialogTitle>{confirmDialog.title}</DialogTitle>
                <DialogContent>
                    <DialogContentText>{confirmDialog.message}</DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setConfirmDialog(prev => ({ ...prev, open: false }))}>
                        {t('common.cancel')}
                    </Button>
                    <Button onClick={confirmDialog.onConfirm} color='error' variant='contained'>
                        {t('common.confirm')}
                    </Button>
                </DialogActions>
            </Dialog>

            {/* Export progress dialog */}
            <Dialog open={exportProgress !== null}>
                <DialogTitle>{t('history.exporting')}</DialogTitle>
                <DialogContent sx={{ minWidth: 320 }}>
                    <Typography variant='body2' sx={{ mb: 1 }}>
                        {t('history.exportProgress', { percent: exportProgress ?? 0 })}
                    </Typography>
                    <LinearProgress variant='determinate' value={exportProgress ?? 0} />
                </DialogContent>
            </Dialog>
        </Box>
    );
}
