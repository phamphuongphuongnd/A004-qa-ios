/** The sheets of S-23 without a look: "Type on TV", "Open an app", "Channel number". Each hook goes INSIDE its sheet. */
import { useEffect, useRef, useState } from 'react';

import { t } from '@/i18n';
import { remotes, useRemote, type RemoteApp, type RemoteKey } from '@/remotes';
import { showToast } from '@/ui/toasts';

import { buzz } from './keys';

/** The sentence when the link is gone while a sheet is open. */
const lost = (tv: string) => t('remote:s23.offline.title', { tv });

/** Nothing typed here is kept or logged: it lives in this state and goes with the sheet. */
export function useTypeOnTv(tv: string) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** One after the other, none lost: quick taps on "Delete" each take a letter away, in their order with "Send". */
  const line = useRef<Promise<void>>(Promise.resolve());
  const run = (work: () => Promise<void>) => {
    line.current = line.current.then(work).catch(() => setError(lost(tv)));
    return line.current;
  };
  return {
    text,
    change: (value: string) => {
      setText(value);
      setError(null);
    },
    /** Under the field. */
    error,
    /** A spinner on "Send" when it takes longer than a moment. */
    busy,
    /** false = there is nothing to send: put the cursor into the field. */
    send: (): boolean => {
      if (!text) return false;
      if (busy) return true;
      setError(null);
      setBusy(true);
      void run(async () => {
        const result = await remotes().sendText(text);
        // 'unknown': sent, and the TV does not say whether it arrived. Nor do we.
        if (result === 'noTextBox') setError(t('remote:s23.keyboard.noTextBox'));
        // What was typed meanwhile stays.
        else setText((now) => (now === text ? '' : now));
      }).then(() => setBusy(false));
      return true;
    },
    deleteOne: () => {
      buzz();
      void run(() => remotes().deleteChar());
    },
    enter: () => {
      buzz();
      void run(() => remotes().enter());
    },
  };
}

/** The letter on an app's tile; its logo is never used. */
export const appLetter = (name: string): string => (/[\p{L}\p{N}]/u.exec(name)?.[0] ?? '?').toUpperCase();
/** 0 … colours - 1, the same for the same name every time. */
export const appColour = (name: string, colours: number): number => [...name].reduce((n, c) => (n * 31 + c.codePointAt(0)!) % 9973, 7) % colours;

export function useTvApps(tv: string) {
  const list = useRemote((s) => s.features?.apps ?? null);
  const [apps, setApps] = useState<RemoteApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [opening, setOpening] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    let here = true;
    remotes()
      .listApps()
      .then(
        (found) => here && setApps(found),
        () => here && setError(lost(tv)),
      );
    return () => {
      here = false;
    };
  }, [attempt, tv]);

  return {
    /** null and no `error` = "Loading apps…". */
    apps,
    error,
    /** "Try again" beside `error`. */
    reload: () => {
      setError(null);
      setApps(null);
      setAttempt((n) => n + 1);
    },
    /** "Apps on this TV", or "Popular apps. Some may not be on this TV." */
    note: t(list === 'list' ? 'remote:s23.apps.onTv' : 'remote:s23.apps.popular'),
    /** Id of the app that is being opened: a spinner on its tile. */
    opening,
    /** true = it opens on the TV: close the sheet. Otherwise a toast has said it did not. */
    open: async (app: RemoteApp): Promise<boolean> => {
      if (busy.current) return false;
      busy.current = true;
      buzz();
      setOpening(app.id);
      const opened = await remotes().openApp(app);
      busy.current = false;
      setOpening(null);
      if (!opened) showToast(t('remote:s23.apps.failed', { app: app.name }));
      return opened;
    },
  };
}

/** Longer than any channel. */
export const CHANNEL_MAX = 4;

/**
 * The number is put together here and goes to the TV with "Enter": a TV has no key to take a digit back. "Enter" ends it
 * with OK, so that the TV does not wait for more digits; alone it is OK, as on a real remote.
 */
export function useChannelNumber(tv: string) {
  const [number, setNumber] = useState('');
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  return {
    number,
    sending,
    digit: (d: number) => {
      buzz();
      setNumber((n) => (n.length < CHANNEL_MAX ? `${n}${d}` : n));
    },
    deleteOne: () => {
      buzz();
      setNumber((n) => n.slice(0, -1));
    },
    enter: async (): Promise<void> => {
      if (busy.current) return;
      busy.current = true;
      buzz();
      setSending(true);
      let ok = true;
      for (const key of [...[...number].map((d) => `num${d}` as RemoteKey), 'ok' as const]) {
        ok = await remotes().press(key);
        if (!ok) break;
      }
      busy.current = false;
      setSending(false);
      if (ok) setNumber('');
      else showToast(lost(tv));
    },
  };
}
