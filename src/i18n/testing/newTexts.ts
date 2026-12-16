/** Texts of src/i18n/en that product.md does not have word for word. texts.test.ts fails on any other. */

/**
 * Shown on a screen, not in product.md: empty, and meant to stay so. Add a line only while the coordinator's yes is on its
 * way into product.md.
 */
export const NEW_TEXTS: readonly string[] = [];

/** product.md names them without quotes or shortened: "No videos…", "Previous / Play-Pause", 'the box "Allow / Deny"'. */
export const SHORTENED_IN_PRODUCT: readonly string[] = [
  'TVBeam can’t see your videos',
  'TVBeam can’t see your music',
  'No videos on this phone',
  'No music on this phone',
  'No albums on this phone',
  'No folders on this phone',
  '{{kinds}} · Last used yesterday',
  'Video',
  'Deny',
  'OK',
];

/** Only read aloud by a screen reader: product.md §5.2 leaves them to the code. */
export const SPOKEN_ONLY: readonly string[] = [
  'Search',
  'Loading…',
  'Sort',
  'Cancel selection',
  'Clear text',
  'More for {{name}}',
  'Reorder {{name}}',
  'Show password',
  'Hide password',
  'More options',
  'Close player',
  'Playback position',
  'Previous',
  'Play',
  'Pause',
  'Unmute TV',
  'TV volume',
  'Hide this note',
  'Power',
  'Up',
  'Down',
  'Left',
  'Right',
  'Volume down',
  'Channel up',
  'Channel down',
  'Rewind',
  'Fast forward',
  'Touchpad. Swipe to move, tap for OK',
  'Character {{n}}',
  'Playing now',
  'Might not play',
  'Optional',
  'Opens the player',
  'Connect to a TV',
  'Connecting to {{tv}}',
  'Connected to {{tv}}',
  'Reconnecting to {{tv}}',
];
