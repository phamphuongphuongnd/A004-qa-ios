import { checkFormat, formatKeyOf, isProtected, mayBeSilent } from '../formatCheck';
import { languageInName, languageTag } from '../languages';
import { extensionForMime, kindOf, mimeOf } from '../mime';
import { probe } from '../probe';
import { memoryReader, type ByteReader } from '../reader';
import { audioEntry, be, bytes, box, esds, mkv, mp4, videoEntry } from '../testing/build';

const read = (b: Uint8Array) => probe(memoryReader(b));

describe('MP4 and MOV', () => {
  const h264 = { handler: 'vide', entry: videoEntry('avc1', 1920, 1080) };
  const aac = { handler: 'soun', entry: audioEntry('mp4a', 2, esds(0x40)), language: 'vie' };

  it.each([false, true])('a phone video (index behind the film: %s)', async (moovLast) => {
    const p = await read(mp4('isom', [{ ...h264, matrix: [0, 1, -1, 0] }, aac], { moovLast }));
    expect(p).toEqual({
      container: 'mp4', videoCodec: 'h264', width: 1920, height: 1080, rotation: 90, durationMs: 90_000,
      audio: [{ codec: 'aac', language: 'vi', channels: 2 }], subtitles: [],
    });
    expect(checkFormat('video', p)).toMatchObject({ verdict: 'good', reasons: [], formatKey: 'mp4/h264/aac' });
  });

  it('every rotation', async () => {
    const turns = [[0, [1, 0, 0, 1]], [180, [-1, 0, 0, -1]], [270, [0, -1, 1, 0]]] as const;
    for (const [degrees, matrix] of turns) expect((await read(mp4('isom', [{ ...h264, matrix }])))!.rotation).toBe(degrees);
  });

  it('never reads the film itself, even over 4 GB', async () => {
    const head = mp4('isom', [h264, aac], { moovLast: true });
    const gap = 5_000_000_000;
    const mdat = 20;
    head.set(be(gap + 16, 8), mdat + 8);
    const moovAt = mdat + 16;
    let total = 0;
    const huge: ByteReader = {
      size: head.length + gap,
      read: async (position, length) => {
        total += length;
        const out = new Uint8Array(Math.max(0, Math.min(length, head.length + gap - position)));
        return out.map((_, i) => {
          const p = position + i;
          return p < moovAt ? head[p]! : p >= moovAt + gap ? head[p - gap]! : 0;
        });
      },
    };
    expect((await probe(huge))!.videoCodec).toBe('h264');
    expect(total).toBeLessThan(300_000);
  });

  it('codecs and containers', async () => {
    const hevc = { handler: 'vide', entry: videoEntry('hvc1', 3840, 2160) };
    const mov = await read(mp4('qt  ', [hevc, { handler: 'soun', entry: audioEntry('lpcm', 2) }]));
    expect(formatKeyOf(mov)).toBe('mov/hevc/pcm');
    expect(checkFormat('video', mov)).toMatchObject({ verdict: 'mayNotPlay', reasons: ['container', 'videoCodec', 'audioCodec'] });
    const entries: [Uint8Array, string][] = [
      [audioEntry('mp4a', 2, esds(0x6b)), 'mp3'],
      [audioEntry('mp4a', 2, box('wave', esds(0x40))), 'aac'],
      [audioEntry('mp4a', 6, esds(0xa9)), 'dts'],
      [audioEntry('mp4a', 2), 'aac'],
      [audioEntry('ac-3', 6), 'ac3'],
      [audioEntry('ec-3', 6), 'eac3'],
      [audioEntry('alac', 2), 'alac'],
    ];
    for (const [entry, codec] of entries) {
      const p = await read(mp4('M4A ', [{ handler: 'soun', entry }]));
      expect([p!.container, p!.audio[0]!.codec]).toEqual(['m4a', codec]);
    }
  });

  it('several sound tracks, text and picture subtitles; chapter titles are not subtitles', async () => {
    const p = await read(
      mp4('mp42', [
        { ...h264, chapters: [6] },
        { ...aac, language: 'eng' },
        { handler: 'soun', entry: audioEntry('ac-3', 6), language: 'fre' },
        { handler: 'sbtl', entry: box('tx3g', be(0, 4)), language: 'ger' },
        { handler: 'subp', entry: box('mp4s', be(0, 4)), language: 'spa' },
        { handler: 'text', entry: box('text', be(0, 4)), language: 'eng' },
      ]),
    );
    expect(p!.audio.map((a) => a.language)).toEqual(['en', 'fr']);
    expect(p!.subtitles).toEqual([
      { index: 3, codec: 'tx3g', language: 'de', text: true },
      { index: 4, codec: 'mp4s', language: 'es', text: false },
    ]);
  });

  it('copy-protected', async () => {
    expect(isProtected(await read(mp4('M4A ', [{ handler: 'soun', entry: audioEntry('drms', 2) }])))).toBe(true);
    expect(isProtected(await read(mp4('M4A ', [aac])))).toBe(false);
  });

  it('cut off before the index', async () => {
    expect(await read(mp4('isom', [h264], { moovLast: true }).subarray(0, 40))).toBeNull();
    expect(checkFormat('video', null)).toMatchObject({ verdict: 'unlikely', reasons: ['unreadable'], formatKey: 'unknown/-/-' });
  });
});

describe('Matroska', () => {
  const tracks = [
    { type: 1, codec: 'V_MPEGH/ISO/HEVC', size: [3840, 1600] },
    { type: 2, codec: 'A_EAC3', channels: 6, language: 'vie' },
    { type: 2, codec: 'A_AAC', channels: 2 },
    { type: 17, codec: 'S_TEXT/UTF8', language: 'vie', name: 'Đầy đủ' },
    { type: 17, codec: 'S_HDMV/PGS', language: 'und' },
  ] as const;
  const film = [[{ track: 1, at: 0, data: new Uint8Array(50) }]];

  it.each([{}, { tracksLast: true }, { unknownSizes: true }])('tracks, %p', async (options) => {
    const p = await read(mkv([...tracks], film, options));
    expect(p).toEqual({
      container: 'mkv', videoCodec: 'hevc', width: 3840, height: 1600, rotation: 0, durationMs: 90_000,
      audio: [{ codec: 'eac3', language: 'vi', channels: 6 }, { codec: 'aac', language: 'en', channels: 2 }],
      subtitles: [
        { index: 3, codec: 'srt', language: 'vi', name: 'Đầy đủ', text: true },
        { index: 4, codec: 'pgs', language: undefined, name: undefined, text: false },
      ],
    });
    expect(mayBeSilent(p)).toBe(true);
    expect(checkFormat('video', p).verdict).toBe('mayNotPlay');
  });

  it('WebM and rotation', async () => {
    const p = await read(mkv([{ type: 1, codec: 'V_VP9', size: [640, 360], roll: 90 }], film, { docType: 'webm' }));
    expect(p).toMatchObject({ container: 'webm', videoCodec: 'vp9', rotation: 270 });
  });

  it('garbage after the signature', async () => {
    expect(await read(bytes([0x1a, 0x45, 0xdf, 0xa3], new Uint8Array(100).fill(255)))).toBeNull();
  });
});

describe('other files', () => {
  const pad = (b: Uint8Array) => bytes(b, new Uint8Array(1000));
  const mp3Frame = bytes([0xff, 0xfb, 0x90, 0x00], new Uint8Array(413)); // 128 kbps, 44.1 kHz: 417 bytes
  const aacFrame = bytes([0xff, 0xf1, 0x50, 0x80, 0x0c, 0x80, 0xfc], new Uint8Array(93)); // 100 bytes
  it.each<[string, Uint8Array, string, string]>([
    ['avi', pad(bytes('RIFF', be(0, 4), 'AVI LIST')), 'avi/-/-', 'unlikely'],
    ['wmv', pad(bytes(be(0x3026b275, 4), be(0x8e66cf11, 4))), 'wmv/-/-', 'unlikely'],
    ['flv', pad(bytes('FLV', 1)), 'flv/-/-', 'unlikely'],
    ['wav', pad(bytes('RIFF', be(0, 4), 'WAVEfmt ', [16, 0, 0, 0, 1, 0])), 'wav/-/pcm', 'mayNotPlay'],
    ['flac', pad(bytes('fLaC')), 'flac/-/flac', 'mayNotPlay'],
    ['flac behind a tag', pad(bytes('ID3', [3, 0, 0, 0, 0, 0, 5], 'cover', 'fLaC')), 'flac/-/flac', 'mayNotPlay'],
    ['opus', pad(bytes('OggS', new Uint8Array(24), 'OpusHead')), 'ogg/-/opus', 'mayNotPlay'],
    ['mp3', bytes(mp3Frame, mp3Frame), 'mp3/-/mp3', 'good'],
    ['mp3 behind a tag', bytes('ID3', [3, 0, 0, 0, 0, 1, 72], new Uint8Array(200), mp3Frame, mp3Frame), 'mp3/-/mp3', 'good'],
    ['aac', bytes(aacFrame, aacFrame), 'aac/-/aac', 'good'],
    ['mpeg-ps', pad(bytes(be(0x1ba, 4))), 'mpg/mpeg2/-', 'mayNotPlay'],
  ])('%s', async (_, file, key, verdict) => {
    const p = await read(file);
    expect(formatKeyOf(p)).toBe(key);
    expect(checkFormat('video', p).verdict).toBe(verdict);
  });

  it('a TV recording: codecs from its tables', async () => {
    const packet = (pid: number, body: Uint8Array) =>
      bytes(0x47, 0x40 | (pid >> 8), pid & 255, 0x10, 0, body, new Uint8Array(183 - body.length).fill(255));
    const section = (id: number, body: Uint8Array) => bytes(id, be(0xb000 | (body.length + 9), 2), be(1, 2), 0xc1, 0, 0, body, be(0, 4));
    const pat = packet(0, section(0, bytes(be(1, 2), be(0xe100, 2))));
    const streams = bytes([0x1b, 0xe1, 1, 0xf0, 0], [6, 0xe1, 2, 0xf0, 3, 0x6a, 1, 0]);
    const pmt = packet(0x100, section(2, bytes(be(0xe101, 2), be(0xf000, 2), streams)));
    const filler = bytes(0x47, 0x1f, 0xff, 0x10, new Uint8Array(184));
    const p = await read(bytes(filler, pat, pmt, filler, filler));
    expect(p).toEqual({ container: 'ts', videoCodec: 'h264', audio: [{ codec: 'ac3' }], subtitles: [] });
  });

  it('text, empty and random files are not films', async () => {
    for (const f of ['', 'hello world, this is text', 'ÿû nope']) expect(await read(bytes(f))).toBeNull();
  });
});

it('photos are always good', () => expect(checkFormat('photo', null).verdict).toBe('good'));

describe('names', () => {
  it('types', () => {
    expect(mimeOf('a.MKV', 'application/octet-stream')).toBe('video/x-matroska');
    expect(mimeOf('a', 'audio/mp3; charset=x')).toBe('audio/mpeg');
    expect(mimeOf('a.b/c', 'video/*')).toBeUndefined();
    expect(extensionForMime('audio/x-m4a')).toBe('m4a');
    const kinds = ['image/heic', 'video/mp4', 'audio/flac', 'application/pdf', 'image/svg+xml', undefined].map(kindOf);
    expect(kinds).toEqual(['photo', 'video', 'audio', undefined, undefined, undefined]);
  });
  it('languages', () => {
    expect(['eng', 'fre', 'fra', 'pt-BR', 'und', '', 'xx1'].map(languageTag)).toEqual(['en', 'fr', 'fr', 'pt-BR', undefined, undefined, undefined]);
    const names = ['Film.en.srt', 'Film_vie.srt', 'Film.pt-BR.srt', 'Film.en.forced.srt', 'Film.2025.srt', 'The end.srt', 'Film.srt'];
    expect(names.map(languageInName)).toEqual(['en', 'vi', 'pt-BR', 'en', undefined, undefined, undefined]);
  });
});
