/** The dark screens: S-12 and S-16 with the photo blurred behind them, S-19 plain black. Everything inside uses the dark colours. */
import { Image } from 'expo-image';
import { useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppearanceProvider } from './appearance';
import { IS_ANDROID } from './platform';
import { Shade } from './Shade';
import { useSystemBarsStyle } from './systemBars';
import { useColors } from './theme';
import { smallPicture } from '@/sources/thumbs';

interface StageProps {
  /** The small picture of what is on the TV. */
  uri?: string;
  /** Black, nothing behind (S-19). */
  plain?: boolean;
  children: ReactNode;
}
const inJest = process.env.NODE_ENV === 'test';
/** A screen that comes up from below is at the top of the phone after about this long. 0 in Jest: a timer left over from a test that never unmounts would log after it. */
const RISE_MS = inJest ? 0 : 350;
/**
 * When one page takes the place of another. Android fades the new one in, from 50 to 133 ms, and only then is it still
 * moving (rns_default_enter_in.xml): waiting for the end left white icons on the light queue (pictures, 17/12). The
 * iPhone pushes the page over the bar for 350 ms.
 */
const SWAP_MS = inJest ? 0 : IS_ANDROID ? 80 : 350;
/** A page that opens over this one has to be built first: its fade starts about 120 ms later. */
const COVER_MS = inJest ? 0 : IS_ANDROID ? 200 : 350;

/**
 * `useIsFocused`, but only once the other screen has the top of the phone: icons of the bars belong to the screen they
 * stand on. Changing at once gave dark icons on the dark player for a moment, before the queue was there (L6, 17/12).
 * `firstMs`: until this screen itself is there; `coverMs`: until another is over it; `backMs`: until that one is gone.
 */
export function useSettledFocus(firstMs = SWAP_MS, coverMs = COVER_MS, backMs = SWAP_MS): boolean {
  const focused = useIsFocused();
  const [settled, setSettled] = useState<boolean | null>(null);
  const ms = settled === null ? firstMs : focused ? backMs : coverMs;
  useEffect(() => {
    if (ms <= 0 || focused === settled) return;
    const h = setTimeout(() => setSettled(focused), ms);
    return () => clearTimeout(h);
  }, [focused, settled, ms]);
  return ms <= 0 ? focused : !!settled;
}

/** `rises`: the route comes up from below (`animation: 'slide_from_bottom'`, S-12). */
export function Stage({ rises, ...props }: StageProps & { rises?: boolean }) {
  // Another page over this one (the queue) has the app's own bars again.
  const front = useSettledFocus(rises ? RISE_MS : SWAP_MS);
  return (
    <>
      {front ? <LightBars /> : null}
      <StageView {...props} />
    </>
  );
}
/** White icons in the bars while a dark screen is in front. */
function LightBars() {
  useSystemBarsStyle(true);
  return <StatusBar style="light" />;
}

/** Without the bars: qa gallery. */
export function StageView({ uri, plain, children }: StageProps) {
  return (
    <AppearanceProvider preference="dark">
      <Dark uri={uri} plain={plain}>
        {children}
      </Dark>
    </AppearanceProvider>
  );
}

function Dark({ uri, plain, children }: StageProps) {
  const c = useColors();
  return (
    <View style={[styles.fill, { backgroundColor: plain ? c.black : c.bg }]}>
      {uri && !plain ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.clip]}>
          <View style={[StyleSheet.absoluteFill, styles.vivid]}>
            <Image source={{ uri: smallPicture(uri) }} blurRadius={24} contentFit="cover" accessible={false} transition={300} style={styles.photo} />
          </View>
          <DarkShade />
        </View>
      ) : null}
      {children}
    </View>
  );
}

/**
 * Black, as in the mockup (its lower half is near black with the warm colour of the photo left in it), and dark enough
 * everywhere for the words over a white photo, darker towards the buttons. theme.test.ts has the numbers: the top
 * cannot be lighter than ~0.57 or "Casting to" fails over a white photo.
 */
export const SHADE = [
  [0, 0.58],
  [0.35, 0.66],
  [0.55, 0.72],
  [0.75, 0.84],
  [1, 0.93],
] as const;
function DarkShade() {
  return <Shade color={useColors().black} stops={SHADE} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: 'hidden' },
  // Blur and shade make the photo grey; with this its colours are as strong as in the mockup (measured 17/12). Android;
  // the iPhone does not know this filter and draws the photo as it is.
  vivid: { filter: [{ saturate: 1.4 }] },
  photo: { position: 'absolute', left: -40, right: -40, top: -40, bottom: -40 },
});
