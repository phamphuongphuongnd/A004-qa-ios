import { Stack } from 'expo-router';

import { NowPlaying } from '@/features/player/NowPlaying';

/** S-12 Now playing, S-16 for photos. Comes up over the app and folds down into the mini-player. */
export default function NowPlayingRoute() {
  return (
    <>
      <Stack.Screen options={{ animation: 'slide_from_bottom' }} />
      <NowPlaying />
    </>
  );
}
