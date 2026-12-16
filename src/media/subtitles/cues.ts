/** SRT and WebVTT: read leniently, written strictly. Between the two, a cue's text is plain with only <b> <i> <u>. */
export interface RawCue {
  startMs: number;
  endMs: number;
  text: string;
}
export interface Cue extends RawCue {
  /** Shown at the top of the picture ({\an8} in SRT and ASS, `line:` in WebVTT). */
  top?: boolean;
}

/** product.md §3.5. */
export const MAX_OFFSET_MS = 60_000;

const TIME = /^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[,.:](\d{1,3}))?\s*-->\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[,.:](\d{1,3}))?(.*)$/;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' };

const ms = (h: string | undefined, m: string, s: string, f: string | undefined) =>
  ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number((f ?? '').padEnd(3, '0'));

/** Both formats; what is neither gives no cues. */
export function parseSubtitles(source: string): Cue[] {
  const lines = source.replace(/^\ufeff/, '').split(/\r\n|\r|\n/);
  const vtt = /^WEBVTT/.test(lines[0] ?? '');
  const cues: Cue[] = [];
  for (let i = 0; i < lines.length; i++) {
    const t = TIME.exec(lines[i]!);
    if (!t) continue;
    const startMs = ms(t[1], t[2]!, t[3]!, t[4]);
    const endMs = ms(t[5], t[6]!, t[7]!, t[8]);
    const words: string[] = [];
    for (let k = i + 1; k < lines.length; k++) {
      const line = lines[k]!;
      if (vtt && !line.trim()) break; // NOTE, STYLE or the next cue's name may follow
      if (TIME.test(line)) break;
      // SRT: the number right above the next time is not text, but an empty line inside a cue is only sloppy.
      if (!vtt && /^\s*\d+\s*$/.test(line) && TIME.test(lines[k + 1] ?? '')) break;
      if (line.trim()) words.push(line.trim());
    }
    const raw = words.join('\n');
    if (!raw) continue;
    const top = /\{\\an?[789]\}/.test(raw) || (vtt && /\bline:(0|[0-3]?\d%)/.test(t[9]!));
    const text = (vtt ? raw.replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (_, n: string) => `\u0001${n};`) : raw)
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/<(\/?)([a-zA-Z][^>]*|\d[\d:.]*)>/g, (_, slash: string, tag: string) => {
        const name = /^[a-zA-Z]+/.exec(tag)?.[0].toLowerCase() ?? '';
        return /^[biu]$/.test(name) ? `<${slash}${name}>` : '';
      })
      .replace(/\u0001(\w+);/g, (_, n: string) => ENTITIES[n]!);
    if (text.trim()) cues.push({ startMs, endMs, text: text.trim(), ...(top && { top }) });
  }
  return tidy(cues);
}

/** Cues taken out of a film (RawCue) go through the same cleaning as files. */
export function fromTrack(raw: RawCue[]): Cue[] {
  const stamp = (t: number) => clock(t, ',');
  return parseSubtitles(raw.map((c, i) => `${i + 1}\n${stamp(c.startMs)} --> ${stamp(c.endMs)}\n${c.text}\n`).join('\n'));
}

function tidy(cues: Cue[]): Cue[] {
  return cues
    .map((c) => (c.endMs > c.startMs ? c : { ...c, endMs: c.startMs + 1000 }))
    .sort((a, b) => a.startMs - b.startMs);
}

function clock(t: number, dot: string): string {
  const two = (n: number) => String(Math.floor(n)).padStart(2, '0');
  return `${two(t / 3_600_000)}:${two((t / 60_000) % 60)}:${two((t / 1000) % 60)}${dot}${String(t % 1000).padStart(3, '0')}`;
}

/** Positive = the words come later. What ends before the film starts is left out. */
function shifted(cues: Cue[], offsetMs: number): Cue[] {
  const by = Math.round(Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, offsetMs)));
  return cues.flatMap((c) => (c.endMs + by > 0 ? [{ ...c, startMs: Math.max(0, c.startMs + by), endMs: c.endMs + by }] : []));
}

export function toVtt(cues: Cue[], offsetMs = 0): string {
  const safe = (text: string) =>
    text
      .split(/(<\/?[biu]>)/)
      .map((part, i) => (i % 2 ? part : part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')))
      .join('');
  const body = shifted(cues, offsetMs).map(
    (c) => `${clock(c.startMs, '.')} --> ${clock(c.endMs, '.')}${c.top ? ' line:0' : ''}\n${safe(c.text)}\n`,
  );
  return `WEBVTT\n\n${body.join('\n')}`;
}

/** For DLNA TVs, which read SRT (UTF-8). */
export function toSrt(cues: Cue[], offsetMs = 0): string {
  return shifted(cues, offsetMs)
    .map((c, i) => `${i + 1}\r\n${clock(c.startMs, ',')} --> ${clock(c.endMs, ',')}\r\n${c.text.replace(/\n/g, '\r\n')}\r\n`)
    .join('\r\n');
}
