import { useDark } from './appearance';
import { IS_IOS } from './platform';
import { DARK, FONT_FILES, LIGHT, type Colors, type Weight } from './tokens';

/** The colours of this part of the screen: `const c = useColors()`, then `c.surface`. */
export const useColors = (): Colors => (useDark() ? DARK : LIGHT);

export const family = (w: Weight): string => (IS_IOS ? FONT_FILES[w].postScript : FONT_FILES[w].file);
