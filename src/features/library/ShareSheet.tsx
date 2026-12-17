/** S-05 "Cast to TV": what another app shared, over whatever was on screen. */
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import type { MediaItem } from '@/media/types';
import { router } from '@/services/router';
import { cast, useCast } from '@/state';
import { Button, goBack, Group, IconWell, Note, openTvPicker, RouteSheet, Row, SheetFrame, showToast, Status, Txt, useColors, useSheetFrameLook } from '@/ui';
import { Thumb } from '@/ui/Media';
import { IS_IOS } from '@/ui/platform';

import { addToQueue } from './actions';
import { doneWithShared, useShared } from './shared';

const SHOWN = 4;

export function ShareSheet() {
  const look = useSheetFrameLook();
  const files = useShared();
  // iPhone opens S-10 only after this sheet is gone; the files are needed when it comes back.
  const keep = useRef(false);
  /** "Cast now" waits for a TV or plays: coming back from S-12 closes this sheet. */
  const sent = useRef(false);
  useEffect(() => () => void (keep.current || doneWithShared()), []);
  useEffect(() => {
    if (!files) goBack();
  }, [files]);
  useFocusEffect(
    useCallback(() => {
      if (sent.current && cast().getSnapshot().phase !== 'disconnected') goBack();
    }, []),
  );
  const phase = useCast((s) => s.phase);
  const tv = useCast((s) => s.tv?.name ?? s.connectingTo);
  if (!files) return null;
  const { items, refused } = files;

  const pickTv = () => {
    if (!IS_IOS) return openTvPicker();
    keep.current = true;
    goBack();
    comeBackWithoutTv();
    openTvPicker();
  };
  const castNow = () => {
    const { result } = cast().cast(items);
    if (result === 'locked') return showToast(t('toast.allProtected'));
    sent.current = true;
    if (result === 'needsTv') pickTv();
    else if (result === 'started') router.replace('/player');
  };

  if (!items.length) {
    return (
      <SheetFrame {...look} onBackdropPress={goBack}>
        <RouteSheet onClose={goBack} title={t('library:s05.unsupportedTitle')} footer={<Button full label={t('actions.close')} onPress={goBack} />}>
          <Txt kind="bodyLg" color="ink2" style={styles.side}>
            {t('library:s05.unsupportedBody')}
          </Txt>
        </RouteSheet>
      </SheetFrame>
    );
  }
  const none = phase === 'disconnected';
  // On an iPhone S-10 cannot open over this sheet: with a TV there is no change of TV from here.
  const canChoose = !IS_IOS || none;
  return (
    <SheetFrame {...look} onBackdropPress={goBack}>
      <RouteSheet
        onClose={goBack}
        title={t('library:s05.title')}
        footer={
          <>
            <Button full label={t('library:s05.castNow')} onPress={castNow} />
            <Button
              full
              kind="secondary"
              label={t('menu.addToQueue')}
              onPress={() => {
                addToQueue(items);
                goBack();
              }}
            />
            <Button full kind="text" label={t('actions.cancel')} onPress={goBack} />
          </>
        }
      >
        <View style={[styles.side, styles.files]}>
          <Pile items={items} />
          <Txt weight={600} style={styles.shrink}>
            {t('counts.item', { count: items.length })}
          </Txt>
        </View>
        {refused ? <Note text={t('toast.leftOut', { count: refused })} style={styles.note} /> : null}
        <Group style={styles.tv}>
          <Row
            lead={<IconWell icon="tv" tone="accent" />}
            title={none ? t('actions.chooseTv') : (tv ?? 'TV')}
            sub={none ? undefined : <Status on={phase === 'connected'} text={t(phase === 'connected' ? 'library:s05.connected' : phase === 'connecting' ? 'tvButton.connecting' : 'tvButton.reconnecting')} />}
            a11yExtra={phase === 'connected' ? t('library:s05.connected') : undefined}
            chevron={canChoose}
            onPress={canChoose ? () => (IS_IOS ? castNow() : pickTv()) : undefined}
          />
        </Group>
      </RouteSheet>
    </SheetFrame>
  );
}

/** iPhone: S-10 was closed without choosing → this sheet again, with the same files. */
function comeBackWithoutTv(): void {
  const off = cast().subscribe(() => {
    const { phase, waitingForTv } = cast().getSnapshot();
    if (waitingForTv || phase === 'connecting') return;
    off();
    if (phase === 'disconnected') router.push('/share');
    else doneWithShared();
  });
}

/** Up to four pictures on a pile, "+8" on top. Only decoration: "12 items" stands beside it. */
function Pile({ items }: { items: readonly MediaItem[] }) {
  const c = useColors();
  const shown = items.slice(0, SHOWN);
  const more = items.length - shown.length;
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[styles.pile, { width: 70 + (shown.length - 1) * STEP + (more ? 8 : 0) }]}>
      {shown.map((item, i) => (
        <View key={item.key} style={[styles.photo, { left: i * STEP, top: TOPS[i], borderColor: c.surface, backgroundColor: c.surface, transform: shown.length > 1 ? [{ rotate: TURNS[i]! }] : undefined }]}>
          <Thumb item={item} size={58} />
        </View>
      ))}
      {more ? (
        <View style={[styles.more, { backgroundColor: c.ink }]}>
          <Txt kind="caption" weight={700} color="onInk" allowFontScaling={false}>
            {t('library:s05.more', { count: more })}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}
const STEP = 26;
const TOPS = [8, 0, 6, 2];
const TURNS = ['-6deg', '3deg', '-2deg', '5deg'];

const styles = StyleSheet.create({
  side: { paddingHorizontal: 24 },
  files: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingTop: 12 },
  shrink: { flexShrink: 1 },
  pile: { height: 76 },
  photo: { position: 'absolute', borderWidth: 3, borderRadius: 12, boxShadow: '0 4px 10px -2px rgba(0,0,0,0.25)' },
  more: { position: 'absolute', right: 0, top: 22, minWidth: 34, height: 28, paddingHorizontal: 9, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  note: { marginTop: 14 },
  tv: { marginTop: 20, marginBottom: 12 },
});
