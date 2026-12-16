/**
 * Data layer (product.md §7). Repositories are synchronous and take the database first:
 * `const recents = useLive(() => listRecents(db), [], ['recents'])` re-renders on writes.
 * Jest: import the repo files directly with `makeTestDb()` (this index opens the real database).
 * Named re-exports only — Metro's inline requires make each a lazy getter (A010 perf4).
 */
import { setBulkHook } from './repos/common';
import { markTablesChanged, suspendLiveUpdates } from './useLive';

export { db, DB_NAME } from './client';
export { ensureMigrated } from './migrate';
export { assertSchema, REQUIRED_TABLES } from './requiredTables';
export { useLive, useTablesVersion, markTablesChanged, suspendLiveUpdates, type LiveTable } from './useLive';
export { newId } from './ids';
export type { AppDb, DbOrTx, DeviceRow, FavoriteRow, NetworkFolderRow, PlaylistItemRow, PlaylistRow, RecentRow } from './types';
export type { TableName, TestResult } from './schema';
export { DEFAULT_SETTINGS, getSetting, getSettings, setSettings } from './repos/settings';
export type { AppSettings, SettingKey } from './repos/settings';
export {
  deviceName, findDevice, forgetDevice, formatMemoryOf, formatPlayed, getDevice, hideBetaNote, isSameTv, lastUsedTv, listDevices, mergeTargets,
  pickTarget, rememberDevice, rememberFormat, rememberRemote, renameDevice, saveTestResult, setPreferredKind, setRemoteMode,
} from './repos/devices';
export { addFavorites, favoriteKeys, isFavorite, listFavorites, removeFavorite, toggleFavorite } from './repos/favorites';
export { addRecent, clearRecents, listRecents, RECENTS_LIMIT, removeRecent } from './repos/recents';
export {
  addToPlaylist, checkPlaylistName, createPlaylist, deletePlaylist, getPlaylist, listPlaylistItems, listPlaylists, movePlaylistItem, PLAYLIST_LIMIT,
  PLAYLIST_NAME_MAX, removeMissingItems, removePlaylistItem, renamePlaylist, restorePlaylistItem,
} from './repos/playlists';
export type { PlaylistEntry, PlaylistNameError, PlaylistResult, PlaylistSummary, RemovedPlaylistItem } from './repos/playlists';
export { clearResume, getResume, getRotation, resumeProgress, saveResume, setRotation, trimResume } from './repos/resume';
export type { ResumePosition, Rotation } from './repos/resume';
export { addNetworkFolder, checkNetworkFolder, deleteNetworkFolder, getNetworkFolder, listNetworkFolders, smbSecretKey, updateNetworkFolder } from './repos/networkFolders';
export type { NetworkFolderCheck, NetworkFolderFields, NetworkFolderInput } from './repos/networkFolders';
export { QueueStore } from './repos/queue';
export type { SavedQueue } from './repos/queue';

// Writes of thousands of rows reach the screens as one change (repos/common.ts).
setBulkHook({ suspend: () => suspendLiveUpdates(), changed: (tables) => markTablesChanged(tables) });
