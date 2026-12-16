/**
 * THE place to switch a maker's remote off: `false` here, and it is gone from the search, from "pick the brand" and from
 * the saved TVs of the Remote tab; the other makers do not notice. Roku and Fire TV can be shut out by their makers at any
 * time (product.md §3.11).
 */
import { createAndroidTvRemote } from './androidtv';
import { createFireTvRemote } from './firetv';
import { createLgRemote } from './lg';
import { createRokuRemote } from './roku';
import { createSamsungRemote } from './samsung';
import type { RemoteDeps } from './shared';
import type { RemoteBrand, RemoteProvider } from './types';

export const BRAND_ON: Record<RemoteBrand, boolean> = {
  samsung: true,
  lg: true,
  androidtv: true,
  roku: true,
  firetv: true,
};

const MAKERS: Record<RemoteBrand, (deps: RemoteDeps) => RemoteProvider> = {
  samsung: createSamsungRemote,
  lg: createLgRemote,
  androidtv: createAndroidTvRemote,
  roku: createRokuRemote,
  firetv: createFireTvRemote,
};

/** For "pick the brand" in S-24, and to leave saved TVs of a switched-off maker out of the list in S-23. */
export const remoteBrands = (on: Record<RemoteBrand, boolean> = BRAND_ON): RemoteBrand[] => (Object.keys(MAKERS) as RemoteBrand[]).filter((b) => on[b]);

export const createProviders = (deps: RemoteDeps, on?: Record<RemoteBrand, boolean>): RemoteProvider[] => remoteBrands(on).map((b) => MAKERS[b](deps));

/** "Beta" until someone has used it with a real TV of that maker (product.md §3.11). */
export const BRAND_BETA: Record<RemoteBrand, boolean> = { samsung: true, lg: true, androidtv: true, roku: true, firetv: true };
