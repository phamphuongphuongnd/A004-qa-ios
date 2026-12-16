import casting from './en/casting.json';
import common from './en/common.json';
import library from './en/library.json';
import player from './en/player.json';
import remote from './en/remote.json';
import saved from './en/saved.json';
import settings from './en/settings.json';

/**
 * One namespace per screen group so parallel lanes never edit the same JSON; keys by screen id (`s10.title`).
 * Texts come word for word from product.md §5; anything else needs a yes (testing/newTexts.ts).
 * - common   — tabs, shared actions, UI kit labels. Coordinator only.
 * - library  — S-01…S-09 · casting — S-10, S-11, S-22, notification · player — S-12…S-19, S-29
 * - saved    — S-20, S-21 · remote — S-23, S-24 · settings — S-25…S-28
 */
export const resources = { en: { common, library, casting, player, saved, remote, settings } } as const;
export const namespaces = ['common', 'library', 'casting', 'player', 'saved', 'remote', 'settings'] as const;
export type Namespace = (typeof namespaces)[number];
export const defaultNS = 'common' satisfies Namespace;
