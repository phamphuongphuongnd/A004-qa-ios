/** What screens use. The wiring (real providers, server, host) calls `initCast` with the CastDeps of ports.ts. */
export { cast, initCast, useCast, useMusic, usePosition } from './useCast';
export { systemClock } from './clock';
export { createMusicPlayer } from './musicPlayer';
export { phoneAudio } from './audioEngine';
export { listTvs } from './tvList';
export type { TvLine } from './tvList';
export { checkForTv } from './rules';
export { MediaError } from './ports';
export type { CaptionChoice, CastDeps, Clock, MediaErrorCode, MediaPreparer, MusicPlayer, MusicState, PreparedMedia, PrepareRequest } from './ports';
export type {
  CastOptions, CastPhase, CastProgress, CastPrompt, CastResult, CastSnapshot, ConnectedTv, ConnectResult, PlayStatus, Problem, ProblemCode,
} from './castTypes';
