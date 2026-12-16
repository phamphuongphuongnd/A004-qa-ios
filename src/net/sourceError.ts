/**
 * Why a media server or a network folder cannot be used; the text belongs to the screens (S-08, S-09, E-07, E-08).
 * `signIn`: wrong user name or password · `noAccess`: let in, but not into this folder (Samba takes an unknown name for a
 * guest and refuses only here) · `shareMissing`: no such shared folder · `notFound`: the file or folder is gone.
 */
export type SourceErrorCode =
  | 'unreachable'
  | 'signIn'
  | 'noAccess'
  | 'shareMissing'
  | 'notFound'
  | 'notOnThisPhone'
  | 'cancelled'
  | 'unknown';

export class SourceError extends Error {
  constructor(
    readonly code: SourceErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'SourceError';
  }
}

/** A subtitle file found next to a video. */
export interface SidecarSubtitle {
  uri: string;
  name: string;
  mime: string;
  /** `movie.vi.srt` → `vi`. */
  language?: string;
}
