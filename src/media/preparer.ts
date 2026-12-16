/**
 * From a media item to what a TV loads (contract: src/state/ports.ts): right format, right subtitles, published on the
 * phone's server. Everything made for an item goes away with `release()`.
 */
import { MediaError, type MediaPreparer, type PreparedMedia, type PrepareRequest } from '@/state/ports';
import type { FileServer } from '@/server/types';
import type { LoadRequest, TargetKind } from '@/targets/types';
import { checkFormat, isProtected } from './formatCheck';
import { mimeOf } from './mime';
import { photoForTv } from './photo';
import { probe } from './probe';
import { withReader } from './reader';
import { extractSubtitleTrack, loadSubtitleFile, toSrt, toVtt, type Cue } from './subtitles';
import type { MediaItem, MediaKind, MediaProfile } from './types';

export interface PreparerDeps {
  server: Pick<FileServer, 'publish' | 'unpublish'>;
  /** Brings a network item up to date first: new link of a media server, mounted SMB folder. Other items come back as they are. */
  resolveSource(item: MediaItem, signal: AbortSignal): Promise<MediaItem>;
  /** What DLNA TVs want to read with the file; undefined for every other target. */
  headersFor(targetKind: TargetKind, mediaKind: MediaKind, captionUrl?: string): Record<string, string> | undefined;
  /** The subtitle file with the same name next to a video, where the folder can be read (SMB, media server). */
  findSubtitleFile?(item: MediaItem, signal: AbortSignal): Promise<{ uri: string; name: string } | null>;
}

/** Subtitles chosen by the app, not the user, may hold up the start this long; after that the film starts without them. */
const AUTO_CAPTION_MS = 6_000;
const CAPTION_MS = 20_000;

/** To tell a broken photo from a NAS that is off. */
const ASK_AGAIN_MS = 4_000;

const NETWORK = new Set(['mediaServer', 'smb']);

/** What src/media and the sources throw → the three errors the app tells apart. */
function asMediaError(e: unknown, item: MediaItem): unknown {
  if (e instanceof MediaError) return e;
  const code = (e as { code?: string } | null)?.code;
  if (code === 'ERR_FILE_GONE') return new MediaError('notFound');
  return new MediaError(NETWORK.has(item.source) ? 'offline' : 'unreadable', (e as Error | null)?.message);
}

/** Rejects as soon as the signal fires, whatever the work does. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

const within = <T>(work: Promise<T>, ms: number): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work, new Promise<null>((r) => (timer = setTimeout(() => r(null), ms)))]).finally(() => clearTimeout(timer));
};

export function createMediaPreparer(deps: PreparerDeps): MediaPreparer {
  const { server } = deps;

  /** The last item's profile and subtitles: changing the timing or the style loads the same film again. */
  let known: { id: string; profile?: MediaProfile | null; cues: Map<string, Promise<Cue[]>>; stop: AbortController } | null = null;
  const memoryOf = (item: MediaItem) => {
    const id = `${item.key}|${item.modifiedAt ?? ''}|${item.sizeBytes ?? ''}`;
    if (known?.id !== id) {
      known?.stop.abort();
      known = { id, cues: new Map(), stop: new AbortController() };
    }
    return known;
  };

  const guarded = async <T>(item: MediaItem, signal: AbortSignal, work: () => Promise<T>): Promise<T> => {
    try {
      signal.throwIfAborted();
      if (item.locked) throw new MediaError('unreadable', 'protected');
      return await abortable(work(), signal);
    } catch (e) {
      throw signal.aborted ? signal.reason : asMediaError(e, item);
    }
  };

  /** Opens the file every time, so that a deleted one is noticed, but reads it only once. */
  const profileOf = async (item: MediaItem): Promise<MediaProfile | null> => {
    const memory = memoryOf(item);
    return withReader(item.uri, async (reader) => {
      if (memory.profile === undefined) memory.profile = await probe(reader);
      return memory.profile;
    });
  };

  async function cuesFor(request: PrepareRequest, item: MediaItem, profile: MediaProfile | null, signal: AbortSignal) {
    const { caption } = request;
    if (caption === 'off') return null;
    const memory = memoryOf(item);
    const once = (id: string, load: () => Promise<Cue[]>) => {
      const before = memory.cues.get(id);
      if (before) return before;
      // Goes on when the film starts without it: the next load of the same film then has it at once.
      const work = load();
      memory.cues.set(id, work);
      work.catch(() => memory.cues.delete(id));
      return work;
    };
    const track = (index: number) => once(`track ${index}`, () => extractSubtitleTrack(item.uri, index, { signal: memory.stop.signal }));
    const file = (uri: string, name: string) => once(uri, () => loadSubtitleFile(uri, name));
    if (caption !== 'auto') {
      const language = caption.source === 'embedded' ? profile?.subtitles.find((s) => s.index === caption.index)?.language : undefined;
      const cues = await within(caption.source === 'embedded' ? track(caption.index) : file(caption.uri, caption.name), CAPTION_MS);
      return cues && { cues, language };
    }
    const inside = profile?.subtitles.filter((s) => s.text) ?? [];
    if (inside.length === 1) {
      const cues = await within(track(inside[0]!.index), AUTO_CAPTION_MS);
      return cues && { cues, language: inside[0]!.language };
    }
    const beside = async () => {
      const found = await deps.findSubtitleFile?.(item, signal);
      return found ? file(found.uri, found.name) : null;
    };
    const cues = await within(beside(), AUTO_CAPTION_MS);
    return cues && { cues, language: undefined };
  }

  return {
    check: (item, signal) =>
      guarded(item, signal, async () => {
        if (item.kind === 'photo') return checkFormat('photo', null);
        const profile = await profileOf(await deps.resolveSource(item, signal));
        if (isProtected(profile)) throw new MediaError('unreadable', 'protected');
        return checkFormat(item.kind, profile);
      }),

    async prepare(request, signal): Promise<PreparedMedia> {
      const { targetKind, capabilities } = request;
      const made: (() => void)[] = [];
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        for (const undo of made.splice(0)) undo();
      };
      /** Also right for a piece that is ready only after the request was cancelled. */
      const keep = (undo: () => void) => {
        if (released) undo();
        else made.push(undo);
      };
      const publish = (file: Parameters<FileServer['publish']>[0]) => {
        const url = server.publish(file);
        keep(() => server.unpublish(url));
        return url;
      };

      try {
        return await guarded(request.item, signal, async () => {
          const item = await deps.resolveSource(request.item, signal);
          signal.throwIfAborted();

          if (item.kind === 'photo') {
            const photo = await photoForTv(item, request.photoQuality, request.rotation, signal).catch(async (e: unknown) => {
              signal.throwIfAborted();
              // The phone says ERR_FILE_READ both for no answer and for a picture it cannot decode. If the file still opens, it is the picture.
              const opens = NETWORK.has(item.source) && (await within(withReader(item.uri, (r) => r.read(0, 1)).then(() => true, () => false), ASK_AGAIN_MS));
              throw opens ? new MediaError('unreadable', (e as Error | null)?.message) : e;
            });
            keep(photo.discard);
            signal.throwIfAborted();
            const url = publish({ mime: photo.mime, fileName: photo.fileName, body: { uri: photo.uri }, headers: deps.headersFor(targetKind, 'photo') });
            return { url, mime: photo.mime, release };
          }

          const profile = await profileOf(item);
          signal.throwIfAborted();
          const mime = mimeOf(item.name, item.mime) ?? (item.kind === 'video' ? 'video/mp4' : 'audio/mpeg');
          const durationMs = item.durationMs ?? profile?.durationMs;
          // AirPlay plays the file itself, with the subtitles the film brings along.
          if (targetKind === 'airplay') return { url: '', mime, durationMs, release };

          let caption: LoadRequest['caption'];
          if (item.kind === 'video' && capabilities.subtitles !== 'none') {
            // A film without its subtitles is better than no film: `caption` is then simply missing.
            const found = await cuesFor(request, item, profile, signal).catch(() => null);
            signal.throwIfAborted();
            if (found?.cues.length) {
              const srt = targetKind === 'dlna';
              const text = (srt ? toSrt : toVtt)(found.cues, request.captionOffsetMs);
              const captionMime = srt ? 'text/srt' : 'text/vtt';
              const fileName = `${item.name.replace(/\.[^.]+$/, '')}.${srt ? 'srt' : 'vtt'}`;
              const url = publish({ mime: captionMime, fileName, body: { text } });
              caption = { url, mime: captionMime, language: found.language, style: request.subtitleStyle };
            }
          }
          // Every track has a cover link, not every album has a cover: a dead link can leave a broken picture on the TV.
          const cover = item.thumbUri && item.thumbUri !== item.uri ? item.thumbUri : undefined;
          const poster = cover && (await withReader(cover, async () => cover).catch(() => undefined));
          signal.throwIfAborted();
          const posterUrl = poster && publish({ mime: 'image/jpeg', fileName: 'cover.jpg', body: { uri: poster } });
          const headers = deps.headersFor(targetKind, item.kind, caption?.url);
          const url = publish({ mime, fileName: item.name, body: { uri: item.uri, sizeBytes: item.sizeBytes }, headers });
          return { url, mime, durationMs, posterUrl, caption, release };
        });
      } catch (e) {
        release();
        throw e;
      }
    },
  };
}
