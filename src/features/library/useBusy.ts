import { useState } from 'react';

/** product.md §5.0: what takes longer than 0.3 s shows that it is going on. */
export const PATIENCE_MS = 300;

/** `const [busy, run] = useBusy<'all' | 'shuffle'>()` → `run('all', () => castList(loader))`. One at a time. */
export function useBusy<K extends string>(): [K | null, (which: K, work: () => Promise<void>) => void] {
  const [state, setState] = useState<{ which: K; shown: boolean } | null>(null);
  const run = (which: K, work: () => Promise<void>) => {
    if (state) return;
    setState({ which, shown: false });
    const timer = setTimeout(() => setState({ which, shown: true }), PATIENCE_MS);
    void work().finally(() => {
      clearTimeout(timer);
      setState(null);
    });
  };
  return [state?.shown ? state.which : null, run];
}
