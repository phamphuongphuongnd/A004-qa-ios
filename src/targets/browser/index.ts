import { fileServer } from '@/server';

import { BrowserProvider } from './provider';

export { browserDevice } from './provider';
export type { BrowserLinkInfo } from './link';

/** `CastDeps.providers.browser` */
export const browserProvider = new BrowserProvider(fileServer);
/** S-11: `useSyncExternalStore(browserLink.subscribe, browserLink.get)` */
export const browserLink = browserProvider.link;
