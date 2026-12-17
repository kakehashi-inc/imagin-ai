import React from 'react';
import {
    Box,
    Button,
    Collapse,
    IconButton,
    Menu,
    MenuItem,
    ToggleButton,
    ToggleButtonGroup,
    Tooltip,
    Typography,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import { useGenerationStore } from '../stores/generation-store';
import type { GeminiReferenceAudioMode } from '../../shared/types';
import CloseIcon from '@mui/icons-material/Close';
import MusicNoteIcon from '@mui/icons-material/MusicNote';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';

type MusicEditExample = { name: string; text: string };

type AudioCardProps = {
    label: string;
    title: string;
    removeLabel: string;
    onPlay: () => void;
    onRemove: () => void;
    children?: React.ReactNode;
};

// One audio file with play and remove buttons, and optional content below.
function AudioCard({ label, title, removeLabel, onPlay, onRemove, children }: AudioCardProps) {
    const { t } = useTranslation();
    return (
        <Box sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <MusicNoteIcon sx={{ fontSize: 20, color: 'text.secondary', flexShrink: 0 }} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant='caption' color='text.secondary' component='div'>
                        {label}
                    </Typography>
                    <Typography variant='body2' noWrap title={title}>
                        {title}
                    </Typography>
                </Box>
                <Tooltip title={t('music.play')}>
                    <IconButton size='small' onClick={onPlay} aria-label={t('music.play')}>
                        <PlayArrowIcon fontSize='small' />
                    </IconButton>
                </Tooltip>
                <Tooltip title={removeLabel}>
                    <IconButton size='small' onClick={onRemove} aria-label={removeLabel}>
                        <CloseIcon fontSize='small' />
                    </IconButton>
                </Tooltip>
            </Box>
            {children}
        </Box>
    );
}

// The attached reference recording and the choice of how it is used.
export function ReferenceAudioCard() {
    const { t } = useTranslation();
    const { gemini, setGeminiReferenceAudio, setGeminiReferenceAudioMode } = useGenerationStore();
    const audioPath = gemini.referenceAudioPath;
    if (!audioPath) return null;
    const fileName = audioPath.split(/[\\/]/).pop() ?? audioPath;

    return (
        <AudioCard
            label={t('music.reference.label')}
            title={fileName}
            removeLabel={t('referenceImages.removeTooltip')}
            onPlay={() => window.imaginai.openAudioPlayer(audioPath, fileName)}
            onRemove={() => setGeminiReferenceAudio(null)}
        >
            <ToggleButtonGroup
                size='small'
                exclusive
                fullWidth
                value={gemini.referenceAudioMode}
                onChange={(_e, mode: GeminiReferenceAudioMode | null) => mode && setGeminiReferenceAudioMode(mode)}
                sx={{ mt: 1, '& .MuiToggleButton-root': { py: 0.5, textTransform: 'none' } }}
            >
                <ToggleButton value='style'>{t('music.reference.mode.style')}</ToggleButton>
                <ToggleButton value='arrange'>{t('music.reference.mode.arrange')}</ToggleButton>
            </ToggleButtonGroup>
            <Typography variant='caption' color='text.secondary' component='div' sx={{ mt: 0.5 }}>
                {t(`music.reference.hint.${gemini.referenceAudioMode}`)}
            </Typography>
            <Typography variant='caption' color='text.secondary' component='div'>
                {t('music.reference.limits')}
            </Typography>
        </AudioCard>
    );
}

// The song being edited, with its song plan and lyrics for finding the passage
// to change.
export function MusicEditSourceCard() {
    const { t } = useTranslation();
    const { musicEditSource, musicEditResult, startMusicEdit, cancelMusicEdit } = useGenerationStore();
    const [showPlan, setShowPlan] = React.useState(false);
    if (!musicEditSource) return null;
    const audioPath = musicEditSource.generatedImagePaths[0];
    const texts = musicEditSource.gemini?.audioTexts ?? [];

    return (
        <AudioCard
            label={t('music.edit.source')}
            title={musicEditSource.prompt}
            removeLabel={t('music.edit.cancel')}
            onPlay={() =>
                window.imaginai.openAudioPlayer(
                    audioPath,
                    musicEditSource.prompt.substring(0, 60),
                    texts.length > 0 ? [{ items: texts }] : undefined
                )
            }
            onRemove={cancelMusicEdit}
        >
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 0.5 }}>
                {texts.length > 0 && (
                    <Button size='small' onClick={() => setShowPlan(prev => !prev)}>
                        {t(showPlan ? 'music.edit.hidePlan' : 'music.edit.showPlan')}
                    </Button>
                )}
                {musicEditResult && (
                    <Button size='small' variant='outlined' onClick={() => startMusicEdit(musicEditResult)}>
                        {t('music.edit.continueFromResult')}
                    </Button>
                )}
            </Box>
            <Collapse in={showPlan}>
                <Typography
                    variant='caption'
                    component='pre'
                    sx={{ m: 0, mt: 0.5, maxHeight: 200, overflow: 'auto', whiteSpace: 'pre-wrap', userSelect: 'text' }}
                >
                    {texts.join('\n\n')}
                </Typography>
            </Collapse>
            <Typography variant='caption' color='text.secondary' component='div' sx={{ mt: 0.5 }}>
                {t('music.edit.hint')}
            </Typography>
        </AudioCard>
    );
}

// Menu of example edit instructions. The chosen text is put into the prompt,
// replacing an untouched example and following anything else already written.
export function MusicEditExamplesButton() {
    const { t } = useTranslation();
    const { prompt, setPrompt } = useGenerationStore();
    const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
    const examples = t('music.edit.examples', { returnObjects: true }) as MusicEditExample[];

    const handleSelect = (text: string) => {
        const current = prompt.trim();
        const replaces = current === '' || examples.some(ex => ex.text === current);
        setPrompt(replaces ? text : `${current}\n${text}`);
        setAnchor(null);
    };

    return (
        <>
            <Button
                size='small'
                variant='outlined'
                onClick={e => setAnchor(e.currentTarget)}
                sx={{ py: 0, px: 1, minHeight: 22, fontSize: '0.75rem', lineHeight: 1.4 }}
            >
                {t('music.edit.examplesButton')}
            </Button>
            <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
                {examples.map(ex => (
                    <MenuItem key={ex.name} onClick={() => handleSelect(ex.text)} dense>
                        {ex.name}
                    </MenuItem>
                ))}
            </Menu>
        </>
    );
}
