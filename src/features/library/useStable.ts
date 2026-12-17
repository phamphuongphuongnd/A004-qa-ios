import { useCallback, useLayoutEffect, useRef } from 'react';

/** The same function for as long as the component lives, always running the newest `f`: cards of a long list are `memo`. */
export function useStable<A extends unknown[]>(f: (...args: A) => void): (...args: A) => void {
  const newest = useRef(f);
  useLayoutEffect(() => {
    newest.current = f;
  });
  return useCallback((...args: A) => newest.current(...args), []);
}
