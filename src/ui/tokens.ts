/**
 * Colours, text styles, corners and fonts, and the ONLY place for them. Light = design/hifi-2026-12-16/design-system/tokens.json.
 * Dark is derived: the same warm tones turned over, from `player`, `stage` and `accent-on-dark`. S-12, S-16 and
 * S-19 use the dark set always (`<Stage>`). theme.test.ts checks every pair that is drawn.
 */
const LIGHT_SET = {
  bg: '#FBF8F3',
  surface: '#FFFFFF',
  /** Secondary buttons, tracks, icon wells. */
  surface2: '#F2EDE4',
  /** Behind a picture that loads. */
  surface3: '#E9E2D7',
  /** Chosen part of a segmented switch. */
  segment: '#FFFFFF',
  line: '#E6DFD3',
  /** Outline of radios and checkboxes, switch that is off: darker than the mockup (#CFC7BA, 1.7:1) to reach 3:1. */
  control: '#8F8678',
  ink: '#1D1A16',
  ink2: '#5E574D',
  /** Placeholders and chevrons. */
  ink3: '#766E62',
  onInk: '#FFFFFF',
  /** Words and icons. */
  accent: '#1F6B4F',
  accentSoft: '#E2EFE7',
  onAccentSoft: '#123F2F',
  /** Fill of the one main button, a switch that is on, what is ticked. */
  primary: '#1F6B4F',
  onPrimary: '#FFFFFF',
  warning: '#8F5300',
  warningSoft: '#FCEBCB',
  onWarningSoft: '#4A2E00',
  error: '#B3361F',
  errorSoft: '#FBE4DE',
  onErrorSoft: '#5A1A0E',
  online: '#2E9E6B',
  offline: '#8F8678',
  grab: '#D6CEC1',
  /** Empty part of a seek bar. */
  track: '#E0D8CB',
  /** "−10 s" on a picture. */
  glass: 'rgba(29,26,22,0.06)',
  scrim: 'rgba(24,18,12,0.48)',
};
const DARK_SET: typeof LIGHT_SET = {
  bg: '#141210',
  surface: '#211E1A',
  surface2: '#2E2A25',
  surface3: '#38332C',
  segment: '#4A443B',
  line: '#3A352E',
  control: '#8F8678',
  ink: '#FAF7F2',
  ink2: '#C1B9AD',
  ink3: '#A2998C',
  onInk: '#1D1A16',
  accent: '#8FD8B4',
  accentSoft: '#1F352B',
  onAccentSoft: '#CDEEDD',
  primary: '#2A7F60',
  onPrimary: '#FFFFFF',
  warning: '#FFC879',
  warningSoft: '#3A2B13',
  onWarningSoft: '#FCE3B9',
  error: '#FF9A85',
  errorSoft: '#44221A',
  onErrorSoft: '#FFD8CE',
  online: '#4CC38A',
  offline: '#8F8678',
  grab: '#6B6458',
  track: 'rgba(255,255,255,0.24)',
  glass: 'rgba(255,255,255,0.1)',
  scrim: 'rgba(0,0,0,0.6)',
};
/** The same in light and dark: the dark mini-player and toast, and what lies on a picture. */
const ALWAYS = {
  player: '#26221D',
  onPlayer: '#FFFFFF',
  onPlayer2: '#C6C5C3',
  playerTrack: '#4D4A46',
  accentOnDark: '#8FD8B4',
  warningOnDark: '#FFC879',
  onPhoto: '#FFFFFF',
  photoTrack: 'rgba(255,255,255,0.4)',
  photoShade: 'rgba(0,0,0,0.28)',
  tickOnPhoto: '#1F6B4F',
  warnOnPhoto: '#FCEBCB',
  onWarnOnPhoto: '#8F5300',
  black: '#000000',
  none: 'transparent',
};
export type Colors = typeof LIGHT_SET & typeof ALWAYS;
export type ColorName = keyof Colors;
export const LIGHT: Colors = { ...LIGHT_SET, ...ALWAYS };
export const DARK: Colors = { ...DARK_SET, ...ALWAYS };

export type Weight = 400 | 500 | 600 | 700;
interface TextStyleToken {
  fontSize: number;
  lineHeight: number;
  weight: Weight;
  letterSpacing?: number;
  /** Where it stops growing with the phone's text size. Only titles, which are big already, and words on a small picture. */
  maxScale?: number;
}
/** Lines are at least 1.3 × the size: Figtree is 1.2 high, and a tail of g, j, p, q, y needs the rest (lineHeight.test.ts). Names as in tokens.json. `question` = the big questions of "Test my TV", read at arm's length. */
export const TYPE = {
  display: { fontSize: 28, lineHeight: 37, weight: 700, letterSpacing: -0.4, maxScale: 1.5 },
  question: { fontSize: 30, lineHeight: 39, weight: 700, letterSpacing: -0.4, maxScale: 1.5 },
  titleLg: { fontSize: 22, lineHeight: 29, weight: 700, letterSpacing: -0.2, maxScale: 1.6 },
  title: { fontSize: 18, lineHeight: 24, weight: 600, maxScale: 1.8 },
  bodyLg: { fontSize: 16, lineHeight: 24, weight: 400 },
  button: { fontSize: 16, lineHeight: 22, weight: 600 },
  body: { fontSize: 15, lineHeight: 22, weight: 500 },
  label: { fontSize: 14, lineHeight: 20, weight: 600 },
  caption: { fontSize: 13, lineHeight: 18, weight: 500 },
  micro: { fontSize: 12, lineHeight: 16, weight: 600 },
} as const satisfies Record<string, TextStyleToken>;
export type TextKind = keyof typeof TYPE;
export const typeOf = (k: TextKind): TextStyleToken => TYPE[k];

/** Screen margin 16 · big titles 20 · inside sheets 24. */
export const SPACE = { screen: 16, title: 20, sheet: 24 } as const;
export const RADIUS = { thumb: 10, field: 14, mini: 18, card: 20, sheet: 28 } as const;
export const SHADOW = {
  card: '0 1px 2px rgba(40,30,20,0.06)',
  float: '0 10px 24px -8px rgba(30,20,10,0.5)',
  stage: '0 30px 60px -18px rgba(0,0,0,0.75)',
} as const;
/** Smallest touch and accessibility frame, by the pressable's own size, never hitSlop (TalkBack ignores it: A008 B-75). */
export const HIT = 48;
/** Forms, texts and sheets on a tablet. */
export const CONTENT_MAX = 640;
export const TAB_BAR = 64;

/**
 * The fonts are part of the app (app.json, expo-font plugin): nothing to load. Android finds a font by its FILE name, iPhone
 * by the PostScript name inside.
 */
export const FONT_FILES: Record<Weight, { file: string; postScript: string }> = {
  400: { file: 'Figtree_400Regular', postScript: 'Figtree-Regular' },
  500: { file: 'Figtree_500Medium', postScript: 'Figtree-Medium' },
  600: { file: 'Figtree_600SemiBold', postScript: 'Figtree-SemiBold' },
  700: { file: 'Figtree_700Bold', postScript: 'Figtree-Bold' },
};

/** A colour of the palette (`#RRGGBB`) with an opacity: for the shade over pictures. */
export const withOpacity = (hex: string, alpha: number): string => {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};
