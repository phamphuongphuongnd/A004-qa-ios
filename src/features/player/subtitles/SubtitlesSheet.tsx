/** S-17 "Subtitles" (product.md §5), opened from S-12. Choosing goes to the TV at once; the film goes on where it was. */
import { getDocumentAsync } from 'expo-document-picker';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { db, getSettings, useLive, type AppSettings } from '@/db';
import { t } from '@/i18n';
import type { MediaItem, MediaProfile } from '@/media/types';
import { cast, useCast, type CaptionChoice } from '@/state';
import { Divider, Icon, Note, OptionRow, Overline, RADIUS, Segmented, Sheet, Spinner, StepperRow, Txt, useLayoutInfo } from '@/ui';

import { activeCaption, filesNextTo, MAX_OFFSET, offsetText, trackName, whyNotFile, whyNotTrack, type ActiveCaption, type SubtitleFile } from './tracks';

/** A family at the beach: what the TV could be showing under the letters. */
const SCENE = require('../../../../assets/test-tv/preview.jpg') as number;
/** Each press would load the film again: only the last one is sent. */
const SETTLE_MS = 800;
/** The file is read before it plays; when that failed there is nothing more to wait for. */
const READ_MS = 20_000;

/** Picked by hand, kept while the app runs: "Off" must not make it vanish from the list. */
const picked = new Map<string, SubtitleFile[]>();

/** `item` = the film on the TV (S-12). */
export function SubtitlesSheet({ visible, item, onClose }: { visible: boolean; item: MediaItem; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t('player:s12.subtitles')}>
      <Choices key={item.key} item={item} />
    </Sheet>
  );
}

function Choices({ item }: { item: MediaItem }) {
  const profile = useCast((s) => s.profile);
  const caption = useCast((s) => s.caption);
  const kind = useCast((s) => s.tv?.target.kind ?? null);
  const can = useCast((s) => s.tv?.capabilities.subtitles ?? 'none');
  const offset = useCast((s) => s.captionOffsetMs);
  const settings = useLive(() => getSettings(db), [], ['settings']);
  const { files, looking, pick, picking, problem } = useFiles(item);
  const late = useLate(READ_MS);
  const choose = (choice: CaptionChoice) => cast().setCaption(choice);
  return (
    <SubtitlesView
      profile={profile}
      reading={!profile && !late}
      files={files}
      looking={looking}
      active={activeCaption(caption, profile, files)}
      dlna={kind === 'dlna'}
      style={can === 'styled' ? { size: settings.subtitleSize, background: settings.subtitleBackground } : null}
      offset={offset}
      picking={picking}
      problem={problem}
      on={{
        choose,
        pick,
        offset: (ms) => cast().setCaptionOffset(ms),
        style: (s) => cast().setSubtitleStyle(s),
      }}
    />
  );
}

function useLate(ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return late;
}

function useFiles(item: MediaItem) {
  const [nearby, setNearby] = useState<SubtitleFile[] | null>(item.source === 'smb' || item.source === 'mediaServer' ? null : []);
  const [own, setOwn] = useState(() => picked.get(item.key) ?? []);
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    const stop = new AbortController();
    void filesNextTo(item, stop.signal).then((f) => !stop.signal.aborted && setNearby(f));
    return () => {
      here.current = false;
      stop.abort();
    };
  }, [item]);

  const pick = async () => {
    if (picking) return;
    setProblem(null);
    setPicking(true);
    try {
      // Phones do not agree on the type of an .srt: every file may be picked, and it is read before it is used.
      const { assets } = await getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
      const file = assets?.[0];
      if (!file) return;
      const why = await whyNotFile(file.uri, file.name);
      if (why) return here.current && setProblem(`${file.name}: ${why}`);
      const all = [...(picked.get(item.key) ?? []).filter((f) => f.name !== file.name), { uri: file.uri, name: file.name, nearby: false }];
      picked.set(item.key, all);
      // Another film may be on the TV by now.
      const { queue } = cast().getSnapshot();
      if (queue.entries[queue.index]?.item.key === item.key) cast().setCaption({ source: 'file', uri: file.uri, name: file.name });
      if (here.current) setOwn(all);
    } catch {
      if (here.current) setProblem(t('player:s17.unreadable'));
    } finally {
      if (here.current) setPicking(false);
    }
  };
  return { files: [...(nearby ?? []), ...own], looking: nearby === null, pick: () => void pick(), picking, problem };
}

// ---------------------------------------------------------------- drawing

type Style = { size: AppSettings['subtitleSize']; background: AppSettings['subtitleBackground'] };
export interface SubtitlesViewProps {
  profile: MediaProfile | null;
  reading: boolean;
  files: readonly SubtitleFile[];
  looking: boolean;
  active: ActiveCaption;
  dlna: boolean;
  /** null = this TV draws them its own way. */
  style: Style | null;
  offset: number;
  picking: boolean;
  problem: string | null;
  on: { choose: (c: CaptionChoice) => void; pick: () => void; offset: (ms: number) => void; style: (s: Style) => void };
}
export function SubtitlesView({ profile, reading, files, looking, active, dlna, style, offset, picking, problem, on }: SubtitlesViewProps) {
  const tracks = profile?.subtitles ?? [];
  return (
    <>
      <View accessibilityRole="radiogroup">
        <OptionRow mark="radio" label={t('player:s17.off')} selected={active.on === 'off'} onPress={() => on.choose('off')} />
        <Overline title={t('player:s17.inVideo')} right={reading ? <Spinner size={16} color="ink2" label={t('a11y.loading')} /> : undefined} />
        {!reading && !tracks.length ? (
          <Txt color="ink2" style={styles.none}>
            {t('player:s17.noText')}
          </Txt>
        ) : null}
        {tracks.map((track, i) => {
          const why = whyNotTrack(track);
          return (
            <OptionRow
              key={track.index}
              mark="radio"
              label={trackName(track, i, tracks)}
              sub={why ?? undefined}
              disabled={!!why}
              selected={active.on === 'track' && active.index === track.index}
              onPress={() => on.choose({ source: 'embedded', index: track.index })}
            />
          );
        })}
        <Overline title={t('player:s17.files')} right={looking || picking ? <Spinner size={16} color="ink2" label={t('a11y.loading')} /> : undefined} />
        {files.map((f) => (
          <OptionRow
            key={f.uri}
            mark="radio"
            label={f.name}
            sub={f.nearby ? t('player:s17.foundNext') : undefined}
            selected={active.on === 'file' && active.uri === f.uri}
            onPress={() => on.choose({ source: 'file', uri: f.uri, name: f.name })}
          />
        ))}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={t('player:s17.chooseFile')} onPress={on.pick} style={({ pressed }) => [styles.choose, { opacity: pressed ? 0.6 : 1 }]}>
        <Icon name="folder" size={22} color="accent" />
        <Txt weight={600} color="accent">
          {t('player:s17.chooseFile')}
        </Txt>
      </Pressable>
      {problem ? <Note tone="error" icon="warn" text={problem} live style={styles.note} /> : null}
      {dlna ? <Note tone="warning" text={t('player:s17.dlnaNote')} style={styles.note} /> : null}
      {active.on === 'off' ? null : (
        <>
          <Divider />
          <Timing offset={offset} onChange={on.offset} />
          {style ? <Look style={style} onChange={on.style} /> : null}
        </>
      )}
    </>
  );
}

function Timing({ offset, onChange }: { offset: number; onChange: (ms: number) => void }) {
  const [draft, setDraft] = useState<number | null>(null);
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; ms: number } | null>(null);
  const send = useRef(onChange);
  useEffect(() => {
    send.current = onChange;
  });
  // Closed right after the last press: it still counts.
  useEffect(
    () => () => {
      if (!waiting.current) return;
      clearTimeout(waiting.current.timer);
      send.current(waiting.current.ms);
      waiting.current = null;
    },
    [],
  );
  const now = draft ?? offset;
  const move = (by: number) => {
    const ms = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, now + by));
    if (ms === now) return;
    setDraft(ms);
    if (waiting.current) clearTimeout(waiting.current.timer);
    waiting.current = {
      ms,
      timer: setTimeout(() => {
        waiting.current = null;
        send.current(ms);
        setDraft(null);
      }, SETTLE_MS),
    };
  };
  return <StepperRow title={t('player:s17.timing')} value={offsetText(now)} lessLabel={t('player:s17.earlier')} moreLabel={t('player:s17.later')} onLess={() => move(-500)} onMore={() => move(500)} />;
}

const SIZES = ['small', 'medium', 'large'] as const;
const BACKGROUNDS = ['none', 'dim', 'black'] as const;
const PREVIEW = { small: 13, medium: 16, large: 20 } as const;
const BEHIND = { none: 'transparent', dim: 'rgba(0,0,0,0.55)', black: '#000000' } as const;

function Look({ style, onChange }: { style: Style; onChange: (s: Style) => void }) {
  return (
    <>
      <Choice title={t('player:s17.textSize')}>
        <Segmented label={t('player:s17.textSize')} value={style.size} onChange={(size) => onChange({ ...style, size })} items={SIZES.map((value) => ({ value, label: t(`player:s17.sizes.${value}`) }))} />
      </Choice>
      <Choice title={t('player:s17.background')}>
        <Segmented label={t('player:s17.background')} value={style.background} onChange={(background) => onChange({ ...style, background })} items={BACKGROUNDS.map((value) => ({ value, label: t(`player:s17.backgrounds.${value}`) }))} />
      </Choice>
      {/* A picture of what the TV will show: its letters do not grow with the phone's text. */}
      <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.preview}>
        <Image source={SCENE} style={styles.scene} />
        <View style={[styles.line, { backgroundColor: BEHIND[style.background] }]}>
          <Txt weight={600} maxFontSizeMultiplier={1} style={[styles.sample, { fontSize: PREVIEW[style.size], lineHeight: PREVIEW[style.size] * 1.35 }, style.background === 'none' && styles.outlined]}>
            {t('player:s17.sample')}
          </Txt>
        </View>
      </View>
    </>
  );
}

function Choice({ title, children }: { title: string; children: React.ReactNode }) {
  const { stacked } = useLayoutInfo();
  return (
    <View style={[styles.choice, stacked && styles.choiceStacked]}>
      <Txt weight={600}>{title}</Txt>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  none: { paddingHorizontal: 24, paddingVertical: 8 },
  note: { marginTop: 8 },
  choice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingLeft: 24, paddingRight: 16, paddingVertical: 4 },
  choiceStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  preview: { height: 96, marginHorizontal: 16, marginTop: 12, marginBottom: 8, borderRadius: RADIUS.field, overflow: 'hidden', justifyContent: 'flex-end', alignItems: 'center' },
  choose: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52, paddingHorizontal: 24, paddingVertical: 6 },
  scene: { ...StyleSheet.absoluteFill, width: '100%', height: '100%', resizeMode: 'cover' },
  line: { marginBottom: 10, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 2 },
  sample: { color: '#FFFFFF' },
  outlined: { textShadowColor: '#000000', textShadowRadius: 4, textShadowOffset: { width: 0, height: 1 } },
});
