/**
 * Media item (CONTEXT.md): one photo, video or track that TVBeam can cast, with the Source it came from. The same JSON
 * is stored in favorites / recents / playlists / the saved queue, so every field must stay readable by later versions.
 */
export type MediaKind = 'photo' | 'video' | 'audio';
export type SourceKind = 'library' | 'files' | 'shared' | 'mediaServer' | 'smb';

export interface MediaItem {
  /**
   * Stable identity across app starts, built by the source (`library:<asset id>`, `smb:<folder id>/<path>`…). Keys
   * favorites, resume positions and video rotation. Never put a token or a password in it.
   */
  key: string;
  kind: MediaKind;
  source: SourceKind;
  /** What the server opens: content:// · ph:// · file:// · http:// (media server) · smb:// (no credentials inside). */
  uri: string;
  /** File name or track title, as shown. */
  name: string;
  /** Folder / album line under the title. */
  folder?: string;
  artist?: string;
  album?: string;
  mime?: string;
  sizeBytes?: number;
  durationMs?: number;
  width?: number;
  height?: number;
  /** Epoch ms. */
  modifiedAt?: number;
  thumbUri?: string;
  /** Remembered media server / network folder this item belongs to. */
  sourceId?: string;
  /** Copy-protected track: shown dimmed, never cast. */
  locked?: boolean;
}

// ---------------------------------------------------------------- format check (product.md §3.4)

export interface AudioTrackInfo {
  codec: string;
  language?: string;
  channels?: number;
}
export interface SubtitleTrackInfo {
  /** Index to pass to the extractor. */
  index: number;
  codec: string;
  language?: string;
  name?: string;
  /** false = picture subtitles (PGS, VobSub): cannot be sent. */
  text: boolean;
}
/** What the probe read from a file. Unknown = undefined, never guessed. */
export interface MediaProfile {
  container?: string;
  videoCodec?: string;
  width?: number;
  height?: number;
  /** Degrees stored in the file (phones record portrait as 90). */
  rotation?: number;
  durationMs?: number;
  audio: AudioTrackInfo[];
  subtitles: SubtitleTrackInfo[];
}

export type Verdict = 'good' | 'mayNotPlay' | 'unlikely';
export type VerdictReason = 'container' | 'videoCodec' | 'audioCodec' | 'unreadable' | 'failedBefore';
export interface FormatCheck {
  verdict: Verdict;
  reasons: VerdictReason[];
  /** `container/videoCodec/audioCodec`, remembered per TV (format_memory). */
  formatKey: string;
  profile: MediaProfile | null;
}
