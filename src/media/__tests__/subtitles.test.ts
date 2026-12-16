import { constants, deflateSync } from 'zlib';
import { inflate } from '../inflate';
import { memoryReader } from '../reader';
import { extractFrom, subtitleFilesFor, toSrt, toVtt } from '../subtitles';
import { WINDOWS } from '../subtitles/codePages';
import { parseSubtitles } from '../subtitles/cues';
import { assText, decodeSubtitleBytes } from '../subtitles/encoding';
import { be, box, bytes, mkv, mp4, tx3g, videoEntry, type MkvBlock } from '../testing/build';

const SRT = '1\r\n00:00:01,000 --> 00:00:02,500\r\nHello\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,000\r\n<i>Second</i>\r\nline\r\n';

describe('SRT and WebVTT', () => {
  it('SRT → WebVTT', () => {
    expect(toVtt(parseSubtitles(SRT))).toBe(
      'WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHello\n\n00:01:00.000 --> 00:01:02.000\n<i>Second</i>\nline\n',
    );
  });

  it('shifts both ways, at most 60 s, and drops what is over before the film starts', () => {
    const cues = parseSubtitles(SRT);
    expect(toVtt(cues, 500)).toContain('00:00:01.500 --> 00:00:03.000');
    expect(toVtt(cues, -2000)).toContain('00:00:00.000 --> 00:00:00.500\nHello');
    expect(toVtt(cues, -2500)).not.toContain('Hello');
    expect(toVtt(cues, 999_999)).toContain('00:02:00.000 --> 00:02:02.000');
  });

  it('markup that is not ours cannot get into the page', () => {
    const line = '<font color="red">A & B</font> <script>x</script> 1 < 2 <B>bold</B>';
    expect(toVtt(parseSubtitles(`1\n00:00:01,000 --> 00:00:02,000\n${line}\n`))).toContain('A &amp; B x 1 &lt; 2 <b>bold</b>');
  });

  it('sloppy files: no numbers, empty line inside, short fractions, backwards times, numbers as text', () => {
    const cues = parseSubtitles(
      [
        '00:00:01.5 --> 00:00:02,5', 'A', '', 'still A', '', '3', '0:00:05,000 --> 0:00:04,000 X1:100', '{\\an8}Top', '',
        '4', '00:00:09,000 --> 00:00:10,000', '1984', '', '5', '00:00:03,000 --> 00:00:04,000', '', '',
      ].join('\n'),
    );
    expect(cues).toEqual([
      { startMs: 1500, endMs: 2500, text: 'A\nstill A' },
      { startMs: 5000, endMs: 6000, text: 'Top', top: true },
      { startMs: 9000, endMs: 10000, text: '1984' },
    ]);
    expect(toVtt(cues)).toContain('00:00:05.000 --> 00:00:06.000 line:0\nTop');
    expect(parseSubtitles('just text')).toEqual([]);
  });

  it('reads WebVTT: short times, settings, notes, entities, voices', () => {
    const cues = parseSubtitles(
      [
        'WEBVTT - title', '', 'STYLE', '::cue{color:red}', '', 'NOTE 00:01 is not a time', '', 'intro',
        '00:01.000 --> 00:02.000 line:10% align:start', '<v Ana>Tom &amp; <c.red>Jerry</c> &lt;3', '', 'NOTE end', '',
      ].join('\n'),
    );
    expect(cues).toEqual([{ startMs: 1000, endMs: 2000, text: 'Tom & Jerry <3', top: true }]);
    expect(toSrt(cues, 1000)).toBe('1\r\n00:00:02,000 --> 00:00:03,000\r\nTom & Jerry <3\r\n');
    expect(toVtt(cues)).toContain('Tom &amp; Jerry &lt;3');
  });

  it('long films', () => {
    expect(toVtt(parseSubtitles('1\n02:03:04,005 --> 02:03:05,006\nx\n'))).toContain('02:03:04.005 --> 02:03:05.006');
  });
});

describe('encodings', () => {
  const encode = (text: string, page: number) =>
    Uint8Array.from(Array.from(text, (c) => (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 128 + WINDOWS[page]!.indexOf(c))));

  it('UTF-8 and UTF-16, with and without the mark', () => {
    const text = '1\n00:00:01,000 --> 00:00:02,000\nKỳ nghỉ ở biển 🌊\n';
    const little = Uint8Array.from(Buffer.from(text, 'utf16le'));
    const big = Uint8Array.from(Buffer.from(text, 'utf16le').swap16());
    for (const b of [bytes(text), bytes([0xef, 0xbb, 0xbf], text), little, bytes([0xff, 0xfe], little), big, bytes([0xfe, 0xff], big)]) {
      expect(decodeSubtitleBytes(b)).toBe(text);
    }
  });

  it.each([
    [1252, 'Où étais-tu ? Ça va être très drôle, garçon. À bientôt, mon frère.'],
    [1252, '¿Dónde está el niño? ¡Mañana será otro día, señor!'],
    [1252, 'Wir müssen für die Gäste schöne Blumen mitbringen, sagte er groß.'],
    [1250, 'Dzień dobry, proszę pana. Gdzie są moje książki? Już idę, łatwo się zgubić.'],
    [1250, 'Příliš žluťoučký kůň úpěl ďábelské ódy. Děkuji, můžeš jít.'],
    [1250, 'Hol vagy? Nem tudom, hogy őt szeretném-e. Köszönöm, jól vagyok, fiú és nő.'],
    [1251, 'Привет, как дела? Я не знаю, где он сейчас. Пойдём домой.'],
    [1253, 'Καλημέρα, τι κάνεις; Δεν ξέρω πού είναι το σπίτι μου.'],
    [1254, 'Nasılsın? İyi değilim, çünkü çok yağmur yağıyor. Teşekkür ederim, şimdi gidiyorum.'],
    [1255, 'שלום, מה שלומך היום? אני לא יודע איפה הוא'],
    [1256, 'مرحبا، كيف حالك اليوم؟ لا أعرف أين هو الآن'],
    [1257, 'Labas rytas, kaip sekasi? Aš nežinau, kur jis yra. Ačiū, viskas gerai, ąžuolas.'],
  ])('Windows-%i is recognised: %s', (page, text) => {
    const b = encode(text, page);
    expect(Array.from(b)).not.toContain(127); // every letter exists on the page
    expect(decodeSubtitleBytes(b)).toBe(text);
  });

  it('Vietnamese without a language in the name: two bytes per toned letter outnumber the plain letters', () => {
    const viet = (text: string) =>
      encode(
        Array.from(text, (c) => {
          if (c.charCodeAt(0) < 128 || WINDOWS[1258]!.includes(c)) return c;
          const parts = c.normalize('NFD');
          const tone = /[\u0300\u0301\u0303\u0309\u0323]/.exec(parts)![0];
          return parts.replace(tone, '').normalize('NFC') + tone;
        }).join(''),
        1258,
      );
    for (const line of [
      'Đường về nhà xa quá, mẹ ơi!',
      'Những người lính đứng lặng giữa trời mưa.',
      'Đợi đã!',
      'Ừ, được rồi. Để đó đã.',
      'ắ ằ ẳ ẵ ặ ế ề ể ễ ệ ố ồ ổ ỗ ộ ứ ừ ử ữ ự',
    ]) {
      expect(decodeSubtitleBytes(viet(line))).toBe(line);
    }
  });

  it('the language in the name decides when there is little to go by', () => {
    expect(decodeSubtitleBytes(Uint8Array.from([0xf0]), 'tr')).toBe('ğ');
    expect(decodeSubtitleBytes(Uint8Array.from([0xe6]), 'ru')).toBe('ж');
    expect(decodeSubtitleBytes(Uint8Array.from([0x61, 0xec, 0x20, 0xd0]), 'vi')).toBe('á Đ');
  });
});

describe('subtitles inside films', () => {
  const picture = new Uint8Array(3000).fill(7);
  const clusters = (pack: (text: string, n: number) => Uint8Array, duration?: number): MkvBlock[][] =>
    Array.from({ length: 40 }, (_, c) => [
      { track: 1, at: c * 5000, data: picture },
      { track: 2, at: c * 5000 + 1000, duration, data: pack(`Câu số ${c}`, c) },
      { track: 1, at: c * 5000 + 2500, data: picture },
    ]);
  const tracks = (codec: string, compression?: 'zlib' | Uint8Array) => [
    { type: 1 as const, codec: 'V_MPEG4/ISO/AVC', size: [1280, 720] as const },
    { type: 17 as const, codec, compression },
  ];
  const plain = () => clusters((t) => bytes(t), 2000);

  it.each([
    { cues: 'full' as const }, { cues: 'old' as const }, {}, { unknownSizes: true },
  ])('MKV text, %p', async (options) => {
    const got = await extractFrom(memoryReader(mkv(tracks('S_TEXT/UTF8'), plain(), options)), 1);
    expect(got).toHaveLength(40);
    expect(got[0]).toEqual({ startMs: 1000, endMs: 3000, text: 'Câu số 0' });
    expect(got[39]).toEqual({ startMs: 196_000, endMs: 198_000, text: 'Câu số 39' });
  });

  it('with an index the film itself is not read', async () => {
    const r = memoryReader(mkv(tracks('S_TEXT/UTF8'), plain(), { cues: 'full' }));
    let read = 0;
    await extractFrom({ size: r.size, read: (p, n) => ((read = Math.max(read, p > 64_000 ? n : 0)), r.read(p, n)) }, 1);
    expect(read).toBeLessThan(64 * 1024);
  });

  it('zlib, stripped headers, and no duration', async () => {
    const zlib = mkv(tracks('S_TEXT/UTF8', 'zlib'), clusters((t) => Uint8Array.from(deflateSync(t)), 2000));
    expect((await extractFrom(memoryReader(zlib), 1))[7]!.text).toBe('Câu số 7');
    const prefix = bytes('Câu ');
    const stripped = mkv(tracks('S_TEXT/UTF8', prefix), clusters((t) => bytes(t).subarray(prefix.length)));
    expect((await extractFrom(memoryReader(stripped), 1))[7]).toEqual({ startMs: 36_000, endMs: 41_000, text: 'Câu số 7' });
  });

  it('ASS: styling goes, line breaks stay, drawings are left out', async () => {
    const styled = clusters((t, n) => bytes(`${n},0,Default,,0,0,0,,{\\an8\\b1}${t}, xin\\Nchào`), 2000);
    const cues = await extractFrom(memoryReader(mkv(tracks('S_TEXT/ASS'), styled)), 1);
    expect(cues[3]).toEqual({ startMs: 16_000, endMs: 18_000, text: 'Câu số 3, xin\nchào', top: true });
    expect(assText('1,0,D,,0,0,0,,{\\p1}m 0 0 l 5 5{\\p0}')).toBe('');
  });

  it('can be cancelled', async () => {
    const stop = new AbortController();
    stop.abort();
    const file = memoryReader(mkv(tracks('S_TEXT/UTF8'), plain()));
    await expect(extractFrom(file, 1, { signal: stop.signal })).rejects.toBeDefined();
  });

  it.each([false, true])('MP4 timed text (index last: %s), with empty samples and a late start', async (moovLast) => {
    const empty = bytes([0, 0]);
    const samples = [
      { data: empty, duration: 1000 }, { data: tx3g('Một <hai>'), duration: 1500 }, { data: empty, duration: 500 }, { data: tx3g('ba'), duration: 1000 },
    ];
    const file = mp4(
      'mp42',
      [
        { handler: 'vide', entry: videoEntry('avc1', 640, 360), samples: [{ data: picture, duration: 1000 }] },
        { handler: 'sbtl', entry: box('tx3g', be(0, 4)), delayMs: 500, samples },
      ],
      { moovLast },
    );
    const cues = await extractFrom(memoryReader(file), 1);
    expect(cues.map((c) => [c.startMs, c.endMs])).toEqual([[1500, 3000], [3500, 4500]]);
    expect(cues[1]!.text).toBe('ba');
  });

  it('MP4 WebVTT samples', async () => {
    const data = bytes(box('vttc', box('sttg', 'line:0'), box('payl', 'xin')), box('vttc', box('payl', 'chào')));
    const file = mp4('mp42', [{ handler: 'text', entry: box('wvtt', be(0, 4)), samples: [{ data, duration: 1000 }] }]);
    expect(await extractFrom(memoryReader(file), 0)).toEqual([{ startMs: 0, endMs: 1000, text: 'xin\nchào' }]);
  });

  it('picture subtitles are refused', async () => {
    await expect(extractFrom(memoryReader(mkv(tracks('S_HDMV/PGS'), plain())), 1)).rejects.toThrow();
  });
});

it('inflate matches zlib for every kind of block', () => {
  const texts = ['', 'a', 'abc'.repeat(500), Array.from({ length: 3000 }, (_, i) => `${i * 7919}`).join(' ')];
  for (const t of texts) {
    for (const options of [{ level: 0 }, { level: 1 }, { level: 9 }, { strategy: constants.Z_FIXED }]) {
      expect(Buffer.from(inflate(Uint8Array.from(deflateSync(t, options)))).toString()).toBe(t);
    }
  }
  expect(() => inflate(Uint8Array.from(deflateSync('abcabcabc')).subarray(0, 5))).toThrow();
});

it('subtitle files next to a film', () => {
  const names = [
    'Family film 2025.mkv', 'Family film 2025.en.srt', 'Family film 2025.srt', 'family film 2025.pt-BR.VTT', 'Other.srt', 'Family film 20255.srt',
  ];
  expect(subtitleFilesFor('Family film 2025.mkv', names)).toEqual([
    { name: 'Family film 2025.srt', language: undefined },
    { name: 'Family film 2025.en.srt', language: 'en' },
    { name: 'family film 2025.pt-BR.VTT', language: 'pt-BR' },
  ]);
});

it('a number after the name is another film of the series', () => {
  const others = [
    'Movie 2.srt', 'Movie-2.srt', 'Movie_2.srt', 'Movie.2.srt', 'Movie - 2.srt', 'Movie 2.vi.srt', 'Movie 2 - English.srt', 'Movie 12 (1080p).srt',
  ];
  expect(subtitleFilesFor('Movie.mkv', others)).toEqual([]);
  const own = [
    'Movie.srt', 'Movie - English.srt', 'Movie.vi.srt', 'Movie_vi.srt', 'Movie.en.forced.srt', 'Movie (1080p).srt', 'Movie.1080p.srt',
    'Movie (2).srt', 'Movie 2025.srt', 'Movie.vi.2.srt',
  ];
  expect(subtitleFilesFor('Movie.mkv', [...others, ...own]).map((f) => f.name).sort()).toEqual([...own].sort());
  expect(subtitleFilesFor('Movie 2.mkv', ['Movie.srt', 'Movie 2.srt', 'Movie 2.vi.srt', 'Movie 2 3.srt']).map((f) => f.name)).toEqual([
    'Movie 2.srt', 'Movie 2.vi.srt',
  ]);
});

it('a subtitle goes to the film with the longest matching name', () => {
  const of = (video: string, names: string[]) => subtitleFilesFor(video, names).map((f) => f.name);
  const subtitles = ['Movie.srt', 'Movie.vi.srt', 'Movie II.srt', 'Movie Returns.vi.srt'];
  const folder = [...subtitles, 'Movie.mkv', 'movie ii.MP4', 'Movie Returns.avi', 'Movie Returns.jpg'];
  expect(of('Movie.mkv', folder)).toEqual(['Movie.srt', 'Movie.vi.srt']);
  expect(of('movie ii.MP4', folder)).toEqual(['Movie II.srt']);
  expect(of('Movie Returns.avi', folder)).toEqual(['Movie Returns.vi.srt']);
  // Without the other films nothing says whose they are: offered as before.
  expect(of('Movie.mkv', [...subtitles, 'Movie.mkv', 'Movie II.jpg']).sort()).toEqual([...subtitles].sort());
  const blade = ['Blade Runner.mkv', 'Blade Runner 2049.mkv', 'Blade Runner.srt', 'Blade Runner 2049.srt'];
  expect(of('Blade Runner.mkv', blade)).toEqual(['Blade Runner.srt']);
  expect(of('Blade Runner 2049.mkv', blade)).toEqual(['Blade Runner 2049.srt']);
  // The same film twice, and a film whose longer name does not fit the subtitle.
  expect(of('Movie.mkv', ['Movie.mkv', 'Movie.mp4', 'Movie Trailer.mp4', 'Movie.en.srt'])).toEqual(['Movie.en.srt']);
});
