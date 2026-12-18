import { requireNativeModule } from 'expo';
import { Platform } from 'react-native';

export interface LibraryQuery {
  kind: 'photo' | 'video' | 'audio';
  sort: 'newest' | 'oldest' | 'name' | 'largest';
  by?: 'folder' | 'artist' | 'album';
  group?: string;
  search?: string;
  offset: number;
  limit: number;
}

/** One library entry or one opened file, as the phone describes it. What it does not know is missing or 0. */
export interface NativeEntry {
  /** Library only. */
  id?: string;
  uri: string;
  name?: string | null;
  title?: string | null;
  mime?: string | null;
  sizeBytes?: number | null;
  date?: number | null;
  folder?: string | null;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  artist?: string | null;
  album?: string | null;
  thumbUri?: string | null;
  locked?: boolean | null;
  /** Opened files: still readable after the app was closed. */
  kept?: boolean;
}

export interface NativeGroup {
  id: string;
  name: string;
  detail?: string | null;
  count: number;
  newest: number;
  coverUri?: string | null;
}

/** modules/tvbeam-server, `TvbeamLibrary`. */
interface NativeLibrary {
  /** `durationMs`: of the whole list; comes with the first page only. */
  list(query: LibraryQuery): Promise<{ total: number; durationMs?: number; items: NativeEntry[] }>;
  groups(kind: LibraryQuery['kind'], by: NonNullable<LibraryQuery['by']>, search?: string): Promise<NativeGroup[]>;
  refresh(): void;
  describe(uris: string[]): Promise<NativeEntry[]>;
  release(uri: string): Promise<void>;
  /** Without opening the file; `unknown` = cannot be told cheaply. Android: content://, iPhone: ph:// and file://. */
  exists(uri: string): Promise<'yes' | 'gone' | 'unknown'>;
  /** iPhone: the system's picker, with a bookmark for each file. Android uses expo-document-picker. */
  pickFiles(types: string[]): Promise<NativeEntry[]>;
  /** iPhone: the music library has its own permission. */
  musicAccess(ask: boolean): Promise<'all' | 'ask' | 'blocked'>;
  /** Android; iPhone uses the share extension of expo-share-intent. */
  takeShare(): Promise<NativeEntry[]>;
  /** Android 10+: `content://…thumbs/` + `photo/<id>` or `video/<id>` gives the system's small picture of that file. Missing in apps from before. */
  thumbBase?(): string | null;
  addListener(event: 'onShare', listener: () => void): { remove(): void };
}

export const nativeLibrary = () => requireNativeModule<NativeLibrary>('TvbeamLibrary');
export const isIos = Platform.OS === 'ios';
