import { parseProtocolList } from '@/net/upnp/protocolInfo';
import { parseDidl } from '@/net/upnp/didlParse';

import { buildDidl, dlnaHeaders, mimeForTv } from '../didl';
import { request } from '../testing';

const caption = { url: 'http://192.168.1.20:8735/token/s.srt?a=1&b=2', mime: 'text/srt', style: { size: 'medium', background: 'dim' } as const };

it('escapes everything a file name can contain', () => {
  const title = `Kỳ nghỉ & "biển" <2026> 'hè'`;
  const x = buildDidl(request('video', { title, url: 'http://h/t/a b&c.mp4', caption, durationMs: 61_250 }, { sizeBytes: 5_000_000_000 }), []);
  const [o] = parseDidl(x);
  expect(o).toMatchObject({ title, upnpClass: 'object.item.videoItem', captions: [caption.url] });
  expect(o.res[0]).toMatchObject({ url: 'http://h/t/a b&c.mp4', sizeBytes: 5_000_000_000, durationMs: 61_250, info: { mime: 'video/mp4' } });
  expect(o.res[1].info.mime).toBe('text/srt');
  expect(x).toContain('sec:CaptionInfoEx sec:type="srt"');
});
it('leaves subtitles out when asked, and the original size of a photo always', () => {
  expect(buildDidl(request('video', { caption }), [], 'noCaption')).not.toMatch(/sec:Caption|text\/srt/);
  const photo = buildDidl(request('photo', {}, { sizeBytes: 9 }), []);
  expect(photo).not.toContain('size=');
  expect(photo).toContain('object.item.imageItem.photo');
});
it('adds artist and album to music', () => {
  expect(buildDidl(request('audio', {}, { artist: 'A & B', album: 'C' }), [])).toContain('<upnp:artist>A &amp; B</upnp:artist><upnp:album>C</upnp:album>');
});
it('uses the name the TV has for a format', () => {
  const sink = parseProtocolList('http-get:*:video/x-mkv:*,http-get:*:audio/mp3:*');
  expect([mimeForTv('video/x-matroska', sink), mimeForTv('audio/MPEG', sink), mimeForTv('video/mp4', sink), mimeForTv('video/x-matroska', [])]).toEqual([
    'video/x-mkv', 'audio/mp3', 'video/mp4', 'video/x-matroska',
  ]);
});
it('gives the server its headers', () => {
  expect(dlnaHeaders('photo')).toEqual({ 'transferMode.dlna.org': 'Interactive', 'contentFeatures.dlna.org': expect.stringContaining('DLNA.ORG_OP=01') });
  expect(dlnaHeaders('video', 'http://h/s.srt')['CaptionInfo.sec']).toBe('http://h/s.srt');
});
