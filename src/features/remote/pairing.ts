/**
 * S-24 "Add TV" without a look: find a TV or type its address, then pair. Three steps on one route; Back goes one step
 * back. `useAddTv(tv)` with an id = "Pair" of S-23: that TV at once, and Back leaves.
 */
import { useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { db, getDevice } from '@/db';
import { t } from '@/i18n';
import { homeIp, remoteBrands, remotes, useRemote, type PairingState, type RemoteBrand, type RemoteDevice } from '@/remotes';
import { useBackStep } from '@/ui/backHandler';
import { useFormCheck } from '@/ui/form';
import { goBack, goToTab } from '@/ui/navigation';

import { brandName, deviceKind, pairingError } from './names';

export type AddTvStep = 'list' | 'ip' | 'pair';

/**
 * What step "pair" shows. `contact` = spinner + "Connecting…" · `allow` = "Look at your TV and choose Allow." with
 * `useSecondsLeft(endsAt)` · `code` = the boxes (`useCodeBoxes`), `checking` = a spinner on "Pair" · `failed` = title, body, "Try again".
 */
export type PairingView =
  | { step: 'contact' }
  | { step: 'allow'; endsAt: number }
  | { step: 'code'; length: number; digitsOnly: boolean; wrong: boolean; checking: boolean }
  | { step: 'failed'; title: string; body: string };

export function pairingView(p: PairingState | null): PairingView {
  if (p?.phase === 'failed') return { step: 'failed', ...pairingError(p.device.brand, p.error) };
  if (p?.phase === 'allow' && p.endsAt) return { step: 'allow', endsAt: p.endsAt };
  if (p?.code && (p.phase === 'code' || p.phase === 'checking')) return { step: 'code', ...p.code, wrong: p.wrongCode, checking: p.phase === 'checking' };
  return { step: 'contact' };
}

/** Where the list of step 1 is. `noWifi` = E-01, `notAllowed` = iPhone keeps the app off the network (as in S-10). */
export type FoundView = 'noWifi' | 'notAllowed' | 'looking' | 'none' | 'found';

export function useAddTv(tv?: string) {
  const again = useRef(tv);
  const [step, setStep] = useState<AddTvStep>(() => (tv && getDevice(db, tv)?.remote ? 'pair' : 'list'));
  const [target, setTarget] = useState<RemoteDevice | null>(() => (tv ? (getDevice(db, tv)?.remote ?? null) : null));
  const [from, setFrom] = useState<'list' | 'ip' | null>(null);
  const [brand, setBrand] = useState<RemoteBrand>('samsung');
  const [ip, setIp] = useState('');
  const [looking, setLooking] = useState(false);
  const asking = useRef<AbortController | null>(null);
  const focused = useIsFocused();

  const search = useRemote((s) => s.search);
  const noWifi = useRemote((s) => s.noWifi);
  const pairing = useRemote((s) => s.pairing);
  const form = useFormCheck(['ip'], () => ({ ip: homeIp(ip) ? null : t('casting:s10.ip.error') }));

  const pair = useCallback(async (device: RemoteDevice) => {
    const id = await remotes().pair(device);
    // null = it failed (the screen says so) or the person left.
    if (id) goToTab('remote');
  }, []);

  // Step 1 looks for TVs by itself, again when the Wi-Fi is back; it stops with the step and with the screen.
  useFocusEffect(
    useCallback(() => {
      if (step !== 'list' || noWifi) return;
      void remotes().search();
      return () => remotes().stopSearch();
    }, [step, noWifi]),
  );
  // "Pair" from S-23.
  useEffect(() => {
    const device = again.current ? getDevice(db, again.current)?.remote : null;
    again.current = undefined;
    if (device) void pair(device);
  }, [pair]);
  useEffect(
    () => () => {
      asking.current?.abort();
      asking.current = null;
      remotes().cancelPairing();
    },
    [],
  );

  const begin = (device: RemoteDevice, where: 'list' | 'ip') => {
    setTarget(device);
    setFrom(where);
    setStep('pair');
    void pair(device);
  };
  /** One step back; false = there is none, the page leaves. */
  const stepBack = (): boolean => {
    if (step === 'list') return false;
    if (step === 'ip') {
      asking.current?.abort();
      asking.current = null;
      setLooking(false);
      setStep('list');
      return true;
    }
    remotes().cancelPairing();
    if (!from) return false;
    setStep(from);
    return true;
  };
  useBackStep(focused && step !== 'list', stepBack);

  const foundView: FoundView = noWifi ? 'noWifi' : search.blocked ? 'notAllowed' : search.found.length ? 'found' : search.running ? 'looking' : 'none';
  return {
    step,
    /** ← and "Cancel". */
    back: () => {
      if (!stepBack()) goBack();
    },
    list: {
      view: foundView,
      /** The refresh button turns; also while some TVs are there already. */
      running: search.running,
      refresh: () => void remotes().search(),
      found: search.found.map((device) => ({ key: `${device.brand}:${device.id}`, name: device.name, kind: deviceKind(device), device })),
      pick: (device: RemoteDevice) => begin(device, 'list'),
      brands: remoteBrands().map((b) => ({ brand: b, name: brandName(b) })),
      pickBrand: (b: RemoteBrand) => {
        setBrand(b);
        form.show({});
        setStep('ip');
      },
    },
    ip: {
      brand,
      value: ip,
      change: (value: string) => {
        setIp(value);
        form.changed('ip');
      },
      /** `error` and `ref` for the field. */
      field: form.field('ip'),
      /** A spinner on "Add TV". */
      looking,
      submit: async (): Promise<void> => {
        if (looking || !form.submit()) return;
        const end = new AbortController();
        asking.current = end;
        setLooking(true);
        const device = await remotes().findByIp(brand, ip, end.signal).catch(() => null);
        // The person went back meanwhile, or asks about another address by now.
        if (asking.current !== end) return;
        asking.current = null;
        setLooking(false);
        if (device) begin(device, 'ip');
        else form.show({ ip: t('casting:s10.ip.notFound') });
      },
    },
    pair: {
      name: target?.name ?? '',
      view: pairingView(pairing),
      tryAgain: () => target && void pair(target),
    },
  };
}

/** For "Waiting… 24 s" only: the one part that changes every second. */
export function useSecondsLeft(endsAt: number): number {
  const [left, setLeft] = useState(() => secondsTo(endsAt));
  useEffect(() => {
    const look = () => setLeft(secondsTo(endsAt));
    look();
    const h = setInterval(look, 250);
    return () => clearInterval(h);
  }, [endsAt]);
  return left;
}
const secondsTo = (at: number) => Math.max(0, Math.ceil((at - Date.now()) / 1000));

/** What may stand in the boxes: pasted spaces and dashes fall out, small letters are fine. */
export const cleanCode = (text: string, { length, digitsOnly }: { length: number; digitsOnly: boolean }): string =>
  text.toUpperCase().replace(digitsOnly ? /[^0-9]/g : /[^0-9A-Z]/g, '').slice(0, length);

/**
 * The boxes are drawn from `boxes`; ONE invisible field over them takes the typing, so that paste and the keyboard's Delete
 * work. `error`: red boxes; `incomplete`: "It has 6 letters and numbers." turns red.
 */
export function useCodeBoxes(view: Extract<PairingView, { step: 'code' }>) {
  const [value, setValue] = useState('');
  const [incomplete, setIncomplete] = useState(false);
  const [checked, setChecked] = useState(view.checking);
  // Back from the check: that code was wrong, the next one starts with empty boxes.
  if (checked !== view.checking) {
    setChecked(view.checking);
    if (!view.checking && view.wrong) setValue('');
  }
  return {
    value,
    boxes: Array.from({ length: view.length }, (_, i) => value[i] ?? ''),
    /** The box that gets the next character; -1 = all full. */
    next: value.length < view.length ? value.length : -1,
    change: (text: string) => {
      if (view.checking) return;
      setValue(cleanCode(text, view));
      setIncomplete(false);
    },
    hint: t(view.digitsOnly ? 'remote:s24.code.digits' : 'remote:s24.code.letters', { length: view.length }),
    error: view.wrong && !value ? t('remote:s24.code.wrong') : null,
    incomplete,
    /** false = not all boxes are full: put the cursor back into the field. */
    submit: (): boolean => {
      if (view.checking) return true;
      if (value.length < view.length) {
        setIncomplete(true);
        return false;
      }
      remotes().submitCode(value);
      return true;
    },
  };
}
