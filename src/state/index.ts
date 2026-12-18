/** What screens use. The wiring (real providers, server, host) calls `initCast` with the CastDeps of ports.ts. */
export { cast, initCast, useCast, useMusic, usePhotoProgress, useNextItemIn, usePosition } from './useCast';
export { systemClock } from './clock';
export { createMusicPlayer } from './musicPlayer';
// Not here: audioEngine.ts. It loads expo-audio, which Jest cannot, and then no test could draw a screen.
export { listTvs } from './tvList';
export type { TvLine } from './tvList';
export { checkForTv } from './rules';
export { canGoNext, playerView, showsPause } from './view';
export type { PlayerView } from './view';
export { MediaError } from './ports';
export type { CaptionChoice, CastDeps, Clock, MediaErrorCode, MediaPreparer, MusicPlayer, MusicState, PreparedMedia, PrepareRequest } from './ports';
export type {
  CastNotice, CastOptions, CastPhase, CastProgress, CastPrompt, CastResult, CastSnapshot, ConnectedTv, ConnectResult, PlayStatus, Problem, ProblemCode,
} from './castTypes';
