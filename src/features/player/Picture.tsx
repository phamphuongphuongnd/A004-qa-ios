/** What stands above the controls: strips ("Reconnecting…"), then the picture or the message that takes its place. */
import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { hasNext } from '@/queue/queue';
import { openAppSettings } from '@/services/phoneSettings';
import { router } from '@/services/router';
import { cast, playerView, useCast, useNextItemIn, type PlayerView } from '@/state';
import { Button, goToTab, Icon, kindIcon, Note, openTvPicker, RADIUS, SHADOW, Spinner, togglePlay, Txt, useColors, useLayoutInfo, type ColorName, type IconName } from '@/ui';
import { smallPlaceholder } from '@/sources/thumbs';

import { useIphoneNotes } from './useIphoneNotes';
import { usePhotoSwipe } from './usePhotoSwipe';
import { problemWords, type ProblemButton, type ProblemWords } from './words';

export function Picture({ item }: { item: MediaItem }) {
  const view = useCast(playerView);
  const problem = useCast((s) => s.problem);
  const next = useCast((s) => hasNext(s.queue));
  // While the connection is being mended, nothing else about the film matters.
  const words = problem && view !== 'reconnecting' && view !== 'connecting' ? problemWords(problem, next) : null;
  const battery = useCast((s) => s.batteryHint);
  return (
    <View style={styles.area}>
      <Strips view={view} />
      {words ? <ProblemCard words={words} /> : battery ? <BatteryCard /> : view === 'finished' ? <FinishedCard /> : view === 'stoppedOnTv' ? <StoppedCard /> : <Art item={item} view={view} />}
    </View>
  );
}

// ---------------------------------------------------------------- strips

function Strips({ view }: { view: PlayerView }) {
  const c = useColors();
  const ending = useCast((s) => s.sleep?.warning ?? false);
  const iphone = useIphoneNotes();
  return (
    <>
      {view === 'reconnecting' ? (
        <View testID="reconnecting" accessibilityLiveRegion="polite" style={[styles.strip, { backgroundColor: c.warningSoft }]}>
          <Spinner size={18} color="warning" />
          <Txt kind="label" color="onWarningSoft" style={styles.shrink}>
            {t('player:s12.reconnecting')}
          </Txt>
        </View>
      ) : null}
      {ending ? <Note live tone="card" icon="moon" text={t('player:s14.stopping')} action={<Button size="sm" kind="soft" label={t('player:s14.add')} onPress={() => cast().addSleep()} />} /> : null}
      {iphone.paused ? <Note live tone="warning" icon="info" text={t('player:iphone.paused')} action={<Button size="sm" kind="plain" label={t('player:iphone.resume')} onPress={iphone.resume} />} /> : null}
      {iphone.keepOpen ? <Note icon="phone" text={t('player:iphone.keepOpen')} /> : null}
    </>
  );
}

// ---------------------------------------------------------------- messages

interface CardProps {
  icon: IconName;
  color: ColorName;
  title: string;
  body?: string;
  more?: ReactNode;
  children: ReactNode;
}
function Card({ icon, color, title, body, more, children }: CardProps) {
  const c = useColors();
  return (
    <View style={styles.message}>
      <View testID="message" style={[styles.card, { backgroundColor: c.surface, borderColor: c.line }]}>
        <View style={styles.cardHead}>
          <Icon name={icon} size={26} color={color} />
          <View accessibilityLiveRegion="polite" style={styles.fill}>
            <Txt kind="title">{title}</Txt>
          </View>
        </View>
        {body ? <Txt color="ink2">{body}</Txt> : null}
        {more}
        <View style={styles.buttons}>{children}</View>
      </View>
    </View>
  );
}

const LABEL: Record<ProblemButton, string> = {
  skip: 'actions.skip', tryAgain: 'actions.tryAgain', testMyTv: 'actions.testMyTv', remove: 'actions.remove', chooseTv: 'actions.chooseTv', chooseAnotherTv: 'actions.chooseAnotherTv', reconnect: 'actions.reconnect',
};
function run(b: ProblemButton): void {
  const c = cast();
  switch (b) {
    case 'skip':
      return void c.next();
    case 'tryAgain':
      return c.getSnapshot().problem?.tooMany ? void c.play() : c.tryAgain();
    case 'testMyTv':
      return router.push('/test-tv');
    case 'remove': {
      const { entries, index } = c.getSnapshot().queue;
      if (entries[index]) c.removeFromQueue(entries[index].id);
      return;
    }
    case 'reconnect':
      return void c.reconnect();
    case 'chooseTv':
    case 'chooseAnotherTv':
      return openTvPicker();
  }
}
function ProblemCard({ words }: { words: ProblemWords }) {
  return (
    <Card icon="warn" color="warning" title={words.title} body={words.body} more={<NextIn />}>
      {words.buttons.map((b, i) => (
        <Button key={b} size="sm" kind={i ? 'secondary' : 'primary'} label={t(LABEL[b] as 'actions.skip')} onPress={() => run(b)} />
      ))}
    </Card>
  );
}

const COUNT = 3;
/** "Next item in 3 s", with a bar that empties. Drawn alone, four times a second. */
function NextIn() {
  const c = useColors();
  const seconds = useNextItemIn();
  if (seconds === null) return null;
  return (
    <View style={styles.nextIn}>
      <Txt kind="caption" nums color="ink2">
        {t('player:s12.nextIn', { seconds })}
      </Txt>
      <View style={[styles.track, { backgroundColor: c.track }]}>
        <View style={[styles.part, { width: `${Math.round((Math.min(seconds, COUNT) / COUNT) * 100)}%`, backgroundColor: c.ink }]} />
      </View>
    </View>
  );
}

function FinishedCard() {
  const tv = useCast((s) => s.tv?.name ?? '');
  return (
    <Card icon="check" color="accent" title={t('player:s12.finished')} body={t('player:s12.stillConnected', { tv })}>
      <Button size="sm" label={t('player:s12.playAgain')} onPress={togglePlay} />
      <Button size="sm" kind="secondary" label={t('actions.browseLibrary')} onPress={() => goToTab('index')} />
    </Card>
  );
}

/** The phone ended the app in the middle of the last film. Said once. */
function BatteryCard() {
  const done = () => cast().batteryHintDone();
  return (
    <Card icon="battery" color="warning" title={t('player:battery.title')} body={t('player:battery.body')}>
      <Button
        size="sm" label={t('player:battery.fix')}
        onPress={() => {
          done();
          void openAppSettings();
        }}
      />
      <Button size="sm" kind="secondary" label={t('actions.notNow')} onPress={done} />
    </Card>
  );
}

/** Not an error: somebody used the TV's own remote, or another phone. */
function StoppedCard() {
  return (
    <Card icon="tv" color="ink2" title={t('player:s12.takenOver')}>
      <Button size="sm" label={t('player:s12.playAgain')} onPress={() => void cast().playAgain()} />
      <Button size="sm" kind="secondary" label={t('actions.chooseAnotherTv')} onPress={openTvPicker} />
    </Card>
  );
}

// ---------------------------------------------------------------- the picture itself

/** Size of a picture of `ratio` (width : height) inside a box. */
export function fitInside(ratio: number, width: number, height: number): { width: number; height: number } {
  const w = Math.min(width, height * ratio);
  return { width: Math.round(w), height: Math.round(w / ratio) };
}
/** Films 16:9 and covers square until the file says otherwise; nothing thinner than a phone held upright. */
export function ratioOf(item: Pick<MediaItem, 'kind' | 'width' | 'height'>): number {
  if (item.kind === 'audio') return 1;
  const own = item.width && item.height ? item.width / item.height : item.kind === 'video' ? 16 / 9 : 4 / 5;
  return Math.min(2.4, Math.max(9 / 16, own));
}

/** Photos of the phone in full; what lies on a server only as its small picture. */
const sourceOf = (item: MediaItem) => (item.kind === 'photo' && /^(content|file|ph):/.test(item.uri) ? item.uri : item.thumbUri);
/** Covers: 256 on a phone, as in the mockup; more where there is room. */
const COVER_MAX = { phone: 256, tablet: 400 };
const MARGIN = 12;

function Art({ item, view }: { item: MediaItem; view: PlayerView }) {
  const c = useColors();
  const { width, height, medium, stacked } = useLayoutInfo();
  const [box, setBox] = useState({ width: width - 2 * MARGIN, height: Math.round(height * 0.34) });
  const measured = useRef(false);
  const onLayout = (e: LayoutChangeEvent) => {
    const { width: w, height: h } = e.nativeEvent.layout;
    if (!measured.current || Math.abs(w - box.width) > 1 || Math.abs(h - box.height) > 1) setBox({ width: w, height: h });
    measured.current = true;
  };
  // Big text or a narrow window: the page scrolls, and the picture must not shrink to a stamp.
  const floor = stacked || width < 360 ? Math.round(Math.min(width - 2 * MARGIN, 360) * 0.56) : 104;
  const limit = item.kind === 'audio' ? Math.min(medium ? COVER_MAX.tablet : COVER_MAX.phone, box.width) : box.width;
  const size = fitInside(ratioOf(item), limit, box.height);
  const swipe = usePhotoSwipe(item.kind === 'photo');
  // MediaStore gives an album-art address to every song, cover or not: a picture that cannot be loaded gives way to the icon.
  const [failed, setFailed] = useState<string | null>(null);
  const found = sourceOf(item);
  const uri = found && found !== failed ? found : undefined;
  const waiting = view === 'loading' || view === 'connecting';
  return (
    <View onLayout={onLayout} {...swipe} style={[styles.art, { minHeight: floor, flexBasis: floor }]}>
      {/* Out of the flow: its size must not hold its own place open. */}
      <View style={[StyleSheet.absoluteFill, styles.center]}>
        <View testID="art" style={[styles.frame, size, { backgroundColor: c.surface2, boxShadow: SHADOW.stage }]}>
          {uri ? (
            <Image source={{ uri }} placeholder={smallPlaceholder(item.thumbUri)} placeholderContentFit="cover" recyclingKey={item.key} onError={() => setFailed(uri)} contentFit="cover" accessible={false} transition={200} style={StyleSheet.absoluteFill} />
          ) : (
            <Icon name={kindIcon(item.kind)} size={Math.min(64, size.height / 2)} color="ink3" width={1.4} />
          )}
          {waiting ? (
            <Late ms={item.kind === 'photo' ? 1500 : 0}>
              <View accessibilityLiveRegion="polite" style={[StyleSheet.absoluteFill, styles.waiting, { backgroundColor: c.scrim }]}>
                <Spinner size={32} color="onPhoto" />
                <Txt kind="label" color="onPhoto" center>
                  {t(view === 'loading' ? 'player:s12.loading' : 'tvButton.connecting')}
                </Txt>
              </View>
            </Late>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** A slideshow loads a photo every few seconds: only one that takes long says so. */
function Late({ ms, children }: { ms: number; children: ReactNode }) {
  const [shown, setShown] = useState(ms === 0);
  useEffect(() => {
    if (!ms) return;
    const h = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(h);
  }, [ms]);
  return shown ? children : null;
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  area: { flexGrow: 1, gap: 8, paddingBottom: 12 },
  strip: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 44, borderRadius: RADIUS.field, marginHorizontal: 16, paddingHorizontal: 14, paddingVertical: 8 },
  art: { flexGrow: 1, marginHorizontal: MARGIN },
  center: { alignItems: 'center', justifyContent: 'center' },
  frame: { borderRadius: 24, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  waiting: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 8 },
  message: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16 },
  card: { width: '100%', maxWidth: 480, borderRadius: RADIUS.card, borderWidth: 1, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 10, gap: 8 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 },
  nextIn: { gap: 6 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  part: { height: 4, borderRadius: 2 },
});
