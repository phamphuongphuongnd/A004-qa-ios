/** S-01: what the app does, what it needs, and the question for access. */
import { useEffect, useRef } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from '@/i18n';
import { Button, Dots, Footer, Note, Screen, Txt, useLayoutInfo } from '@/ui';
import { IS_IOS } from '@/ui/platform';

import { OnboardingArt } from './OnboardingArt';
import { PAGES, useOnboarding } from './useOnboarding';

const pages = () => [
  { title: t('library:s01.welcome.title'), body: t('library:s01.welcome.body') },
  { title: t('library:s01.wifi.title'), body: t(IS_IOS ? 'library:s01.wifi.ios' : 'library:s01.wifi.android'), note: t('library:s01.wifi.note') },
  { title: t('library:s01.access.title'), body: t('library:s01.access.body') },
];

export function Onboarding() {
  const o = useOnboarding();
  const window = useLayoutInfo();
  const insets = useSafeAreaInsets();
  const width = window.width - insets.left - insets.right;
  const texts = pages();
  const last = o.page === PAGES - 1;

  const pager = useRef<ScrollViewInstance>(null);
  // Only a finger turns the page by itself; the end of `scrollTo` says nothing new.
  const dragged = useRef(false);
  const was = useRef({ page: 0, width });
  const title = texts[o.page]!.title;
  useEffect(() => {
    const turned = was.current.page !== o.page;
    if (!turned && was.current.width === width) return;
    was.current = { page: o.page, width };
    pager.current?.scrollTo({ x: o.page * width, animated: turned });
    if (turned) AccessibilityInfo.announceForAccessibility(title);
  }, [o.page, width, title]);

  return (
    <Screen
      testID="onboarding"
      header={<View style={styles.head}>{last ? null : <Button kind="text" size="sm" label={t('library:s01.skip')} onPress={o.skip} />}</View>}
      footer={
        <Footer>
          <View style={styles.dots}>
            <Dots count={PAGES} at={o.page} />
          </View>
          {last ? (
            <>
              <Button full label={t('actions.allowAccess')} busy={o.asking} onPress={() => void o.allow()} />
              <Button full kind="text" label={t('actions.notNow')} disabled={o.asking} onPress={o.notNow} />
            </>
          ) : (
            <Button full label={t('library:s01.next')} onPress={o.next} />
          )}
        </Footer>
      }
    >
      <ScrollView
        ref={pager}
        testID="pages"
        horizontal
        pagingEnabled
        scrollEnabled={!o.asking}
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => void (dragged.current = true)}
        onMomentumScrollEnd={(e) => {
          if (!dragged.current) return;
          dragged.current = false;
          const at = Math.round(e.nativeEvent.contentOffset.x / width);
          was.current = { page: at, width };
          o.goTo(at);
        }}
      >
        {texts.map((text, i) => (
          <Page key={i} page={i} {...text} width={width} height={window.height} front={i === o.page} bigText={window.stacked} />
        ))}
      </ScrollView>
    </Screen>
  );
}

function Page({ page, title, body, note, width, height, front, bigText }: { page: number; title: string; body: string; note?: string; width: number; height: number; front: boolean; bigText: boolean }) {
  // Tablets and phones on their side: picture left, words right.
  const beside = width >= 600 && width > height;
  const artWidth = beside ? Math.min(520, width / 2 - 48) : Math.min(width - 32, 560);
  // Big text needs the room more than the picture.
  const artHeight = beside ? Math.min(artWidth, height * 0.62) : Math.min(artWidth * 1.1, Math.max(180, height * (bigText ? 0.28 : 0.42)));
  return (
    <ScrollView
      style={{ width }}
      contentContainerStyle={[styles.page, beside && styles.beside]}
      importantForAccessibility={front ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!front}
    >
      <OnboardingArt page={page} width={artWidth} height={artHeight} />
      <View style={beside ? styles.side : styles.under}>
        <Txt kind="display">{title}</Txt>
        <Txt kind="bodyLg" color="ink2">
          {body}
        </Txt>
        {note ? <Note tone="warning" text={note} style={styles.note} /> : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  head: { minHeight: 48, alignItems: 'flex-end', paddingRight: 8 },
  dots: { paddingBottom: 12 },
  page: { flexGrow: 1, alignItems: 'center', paddingBottom: 16 },
  beside: { flexDirection: 'row', justifyContent: 'center', gap: 40, paddingHorizontal: 24 },
  under: { width: '100%', maxWidth: 560, paddingHorizontal: 24, paddingTop: 24, gap: 10 },
  side: { flex: 1, maxWidth: 480, gap: 10 },
  note: { marginHorizontal: 0, marginTop: 4 },
});
