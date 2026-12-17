import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { IpcApi } from '../shared/ipc';

// IPC channel definitions (local copy to avoid importing shared at runtime)
const CH = {
    APP_GET_INFO: 'app:getInfo',
    APP_SET_THEME: 'app:setTheme',
    APP_SET_LANGUAGE: 'app:setLanguage',
    WINDOW_MINIMIZE: 'window:minimize',
    WINDOW_MAXIMIZE_OR_RESTORE: 'window:maximizeOrRestore',
    WINDOW_CLOSE: 'window:close',
    WINDOW_IS_MAXIMIZED: 'window:isMaximized',
    MAIN_CONSOLE: 'main:console',
    SETTINGS_GET: 'settings:get',
    SETTINGS_SAVE: 'settings:save',
    SETTINGS_GET_HISTORY_DIR: 'settings:getHistoryDir',
    SETTINGS_CHANGE_HISTORY_DIR: 'settings:changeHistoryDir',
    API_KEYS_GET_DATA: 'apiKey:getData',
    API_KEYS_SAVE_DATA: 'apiKey:saveData',
    API_KEYS_SET_ACTIVE: 'apiKey:setActive',
    API_KEYS_GET_ACTIVE_INFO: 'apiKey:getActiveInfo',
    API_KEY_TEST: 'apiKey:test',
    GENERATION_EXECUTE: 'generation:execute',
    HISTORY_GET_ALL: 'history:getAll',
    HISTORY_GET_PAGE: 'history:getPage',
    HISTORY_GET_ENTRY: 'history:getEntry',
    HISTORY_DELETE: 'history:delete',
    HISTORY_DELETE_ALL: 'history:deleteAll',
    HISTORY_EXPORT_ALL: 'history:exportAll',
    HISTORY_SAVE_IMAGE_AS: 'history:saveImageAs',
    HISTORY_GET_COUNT: 'history:getCount',
    HISTORY_GET_THUMBNAIL: 'history:getThumbnail',
    HISTORY_GET_IMAGE: 'history:getImage',
    DISK_CHECK_SPACE: 'disk:checkSpace',
    DIALOG_SELECT_IMAGES: 'dialog:selectImages',
    DIALOG_SELECT_AUDIO: 'dialog:selectAudio',
    DIALOG_SELECT_DIRECTORY: 'dialog:selectDirectory',
    IMAGE_VIEWER_OPEN: 'imageViewer:open',
    VIDEO_VIEWER_OPEN: 'videoViewer:open',
    HISTORY_SAVE_VIDEO_AS: 'history:saveVideoAs',
    AUDIO_PLAYER_OPEN: 'audioPlayer:open',
    HISTORY_SAVE_AUDIO_AS: 'history:saveAudioAs',
    EXPORT_PROGRESS: 'export:progress',
    GENERATION_PROGRESS: 'generation:progress',
    UPDATER_CHECK: 'updater:check',
    UPDATER_DOWNLOAD: 'updater:download',
    UPDATER_QUIT_AND_INSTALL: 'updater:quitAndInstall',
    UPDATER_GET_STATE: 'updater:getState',
    UPDATER_STATE_CHANGED: 'updater:stateChanged',
} as const;

const api: IpcApi = {
    // App info & settings
    async getAppInfo() {
        return ipcRenderer.invoke(CH.APP_GET_INFO);
    },
    async setTheme(theme) {
        return ipcRenderer.invoke(CH.APP_SET_THEME, theme);
    },
    async setLanguage(language) {
        return ipcRenderer.invoke(CH.APP_SET_LANGUAGE, language);
    },

    // Window controls
    async minimize() {
        return ipcRenderer.invoke(CH.WINDOW_MINIMIZE);
    },
    async maximizeOrRestore() {
        return ipcRenderer.invoke(CH.WINDOW_MAXIMIZE_OR_RESTORE);
    },
    async isMaximized() {
        return ipcRenderer.invoke(CH.WINDOW_IS_MAXIMIZED);
    },
    async close() {
        return ipcRenderer.invoke(CH.WINDOW_CLOSE);
    },

    // Settings
    async getSettings() {
        return ipcRenderer.invoke(CH.SETTINGS_GET);
    },
    async saveSettings(settings) {
        return ipcRenderer.invoke(CH.SETTINGS_SAVE, settings);
    },
    async getHistoryDir() {
        return ipcRenderer.invoke(CH.SETTINGS_GET_HISTORY_DIR);
    },
    async changeHistoryDir(newDir, moveExisting) {
        return ipcRenderer.invoke(CH.SETTINGS_CHANGE_HISTORY_DIR, newDir, moveExisting);
    },

    // API Keys (multi-key)
    async getApiKeysData() {
        return ipcRenderer.invoke(CH.API_KEYS_GET_DATA);
    },
    async saveApiKeysData(data) {
        return ipcRenderer.invoke(CH.API_KEYS_SAVE_DATA, data);
    },
    async setActiveApiKeyId(id) {
        return ipcRenderer.invoke(CH.API_KEYS_SET_ACTIVE, id);
    },
    async getActiveKeyInfo() {
        return ipcRenderer.invoke(CH.API_KEYS_GET_ACTIVE_INFO);
    },
    async testApiKey(provider, rawKey) {
        return ipcRenderer.invoke(CH.API_KEY_TEST, provider, rawKey);
    },

    // Generation
    async executeGeneration(params) {
        return ipcRenderer.invoke(CH.GENERATION_EXECUTE, params);
    },

    // History
    async getAllHistory() {
        return ipcRenderer.invoke(CH.HISTORY_GET_ALL);
    },
    async getHistoryPage(offset, limit) {
        return ipcRenderer.invoke(CH.HISTORY_GET_PAGE, offset, limit);
    },
    async getHistoryEntry(id) {
        return ipcRenderer.invoke(CH.HISTORY_GET_ENTRY, id);
    },
    async deleteHistory(id) {
        return ipcRenderer.invoke(CH.HISTORY_DELETE, id);
    },
    async deleteAllHistory() {
        return ipcRenderer.invoke(CH.HISTORY_DELETE_ALL);
    },
    async exportAllHistory() {
        return ipcRenderer.invoke(CH.HISTORY_EXPORT_ALL);
    },
    async saveImageAs(imagePath) {
        return ipcRenderer.invoke(CH.HISTORY_SAVE_IMAGE_AS, imagePath);
    },
    async getHistoryCount() {
        return ipcRenderer.invoke(CH.HISTORY_GET_COUNT);
    },
    async getThumbnail(imagePath) {
        return ipcRenderer.invoke(CH.HISTORY_GET_THUMBNAIL, imagePath);
    },
    async getImage(imagePath) {
        return ipcRenderer.invoke(CH.HISTORY_GET_IMAGE, imagePath);
    },

    // Disk space
    async checkDiskSpace() {
        return ipcRenderer.invoke(CH.DISK_CHECK_SPACE);
    },

    // File dialogs
    async selectImages() {
        return ipcRenderer.invoke(CH.DIALOG_SELECT_IMAGES);
    },
    async selectAudio() {
        return ipcRenderer.invoke(CH.DIALOG_SELECT_AUDIO);
    },
    async selectDirectory() {
        return ipcRenderer.invoke(CH.DIALOG_SELECT_DIRECTORY);
    },
    getPathForFile(file) {
        return webUtils.getPathForFile(file);
    },

    // Image viewer window
    async openImageViewer(imagePath, title) {
        return ipcRenderer.invoke(CH.IMAGE_VIEWER_OPEN, imagePath, title);
    },

    // Video viewer window
    async openVideoViewer(videoPath, title) {
        return ipcRenderer.invoke(CH.VIDEO_VIEWER_OPEN, videoPath, title);
    },

    // Save video as
    async saveVideoAs(videoPath) {
        return ipcRenderer.invoke(CH.HISTORY_SAVE_VIDEO_AS, videoPath);
    },

    // Audio player window
    async openAudioPlayer(audioPath, title, sections) {
        return ipcRenderer.invoke(CH.AUDIO_PLAYER_OPEN, audioPath, title, sections);
    },

    // Save audio as
    async saveAudioAs(audioPath) {
        return ipcRenderer.invoke(CH.HISTORY_SAVE_AUDIO_AS, audioPath);
    },

    // Event listeners
    onExportProgress(callback) {
        const handler = (_event: Electron.IpcRendererEvent, percent: number) => callback(percent);
        ipcRenderer.on(CH.EXPORT_PROGRESS, handler);
        return () => {
            ipcRenderer.removeListener(CH.EXPORT_PROGRESS, handler);
        };
    },
    onGenerationProgress(callback) {
        const handler = (_event: Electron.IpcRendererEvent, progress: import('../shared/types').GenerationProgress) =>
            callback(progress);
        ipcRenderer.on(CH.GENERATION_PROGRESS, handler);
        return () => {
            ipcRenderer.removeListener(CH.GENERATION_PROGRESS, handler);
        };
    },

    // Auto-updater
    updater: {
        async getState() {
            return ipcRenderer.invoke(CH.UPDATER_GET_STATE);
        },
        async check() {
            return ipcRenderer.invoke(CH.UPDATER_CHECK);
        },
        async download() {
            return ipcRenderer.invoke(CH.UPDATER_DOWNLOAD);
        },
        async quitAndInstall() {
            return ipcRenderer.invoke(CH.UPDATER_QUIT_AND_INSTALL);
        },
        onStateChanged(callback) {
            const handler = (_event: Electron.IpcRendererEvent, state: import('../shared/types').UpdateState) =>
                callback(state);
            ipcRenderer.on(CH.UPDATER_STATE_CHANGED, handler);
            return () => {
                ipcRenderer.removeListener(CH.UPDATER_STATE_CHANGED, handler);
            };
        },
    },
};

contextBridge.exposeInMainWorld('imaginai', api);

// Forward main process console messages to DevTools
ipcRenderer.on(
    CH.MAIN_CONSOLE,
    (
        _event,
        data: {
            level: string;
            args: Array<{ type: string; value?: string; message?: string; stack?: string; name?: string }>;
        }
    ) => {
        const { level, args } = data;
        const deserializedArgs = args.map(arg => {
            if (arg.type === 'error') {
                const error = new Error(arg.message || 'Unknown error');
                if (arg.stack) error.stack = arg.stack;
                if (arg.name) error.name = arg.name;
                return error;
            } else if (arg.type === 'object') {
                try {
                    return JSON.parse(arg.value || '{}');
                } catch {
                    return arg.value;
                }
            } else {
                return arg.value;
            }
        });

        // Each main-process level is replayed with the console method of the
        // same name so DevTools keeps its level filter; log / info / debug are
        // therefore needed alongside warn / error.
        /* eslint-disable no-console */
        switch (level) {
            case 'log':
                console.log('[Main]', ...deserializedArgs);
                break;
            case 'error':
                console.error('[Main]', ...deserializedArgs);
                break;
            case 'warn':
                console.warn('[Main]', ...deserializedArgs);
                break;
            case 'info':
                console.info('[Main]', ...deserializedArgs);
                break;
            case 'debug':
                console.debug('[Main]', ...deserializedArgs);
                break;
            default:
                console.log('[Main]', ...deserializedArgs);
        }
        /* eslint-enable no-console */
    }
);
