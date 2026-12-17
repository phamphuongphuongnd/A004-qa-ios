/**
 * S-10 "Cast to" (product.md §5). Drawn once at the root (app/_layout.tsx): `openTvPicker()` from anywhere opens it.
 * This part is always there and keeps what must outlive the sheet: closing it while a TV is being connected lets that go on.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, useWindowDimensions, View } from 'react-native';

import { db, deviceName, forgetDevice, getSetting, listDevices, renameDevice, setPreferredKind, setSettings, useLive } from '@/db';
import { t } from '@/i18n';
import { openAppSettings, openWifiSettings } from '@/services/phoneSettings';
import { router } from '@/services/router';
import { cast, listTvs, useCast, type TvLine } from '@/state';
import { dlnaProvider } from '@/targets/dlna';
import type { TargetDevice, TargetKind } from '@/targets/types';
import { closeTvPicker, Dialog, IconButton, NameDialog, openPlayer, Sheet, showToast, Spinner, useCloseSheet, useTvPickerOpen } from '@/ui';
import { IS_IOS } from '@/ui/platform';

import { AirPlayRow } from './AirPlayRow';
import { canFindDlna, kindName, tvSearch } from './devices';
import { answerNotifications, shouldExplainNotifications } from './notifications';
import { PickerBody, type PickerView } from './PickerBody';
import { IpDialog, NotificationSheet, PublicWifiDialog, SwitchDialog, TvMenu } from './Questions';

/** A TV somebody wants, until it is connected. */
interface Wish {
  /** Line of the list, to show "Connecting…" there. */
  key: string;
  name: string;
  targets: readonly TargetDevice[];
  kind?: TargetKind;
  /** Once connected, in place of going to the player: "Test my TV". */
  then?: () => void;
}
type Question = { ask: 'publicWifi' | 'notifications' | 'switch'; wish: Wish };

export function TvPicker() {
  const open = useTvPickerOpen();
  const wish = useWish();
  const closed = () => {
    closeTvPicker();
    wish.setQuestion(null);
    const { phase, waitingForTv } = cast().getSnapshot();
    // Closed without choosing: what waited for a TV is dropped (docs/lanes/L3.md). While connecting it goes on.
    if (!wish.wentElsewhere() && waitingForTv && phase === 'disconnected') cast().cancelConnect();
  };
  return (
    <Sheet visible={open} onClose={closed} title={t('casting:s10.title')} close right={<Refresh />}>
      <Picker wish={wish} />
    </Sheet>
  );
}

function Refresh() {
  const searching = useSearch().searching;
  if (searching) {
    return (
      <View style={styles.refresh}>
        <Spinner size={20} color="ink2" label={t('casting:s10.looking')} />
      </View>
    );
  }
  return <IconButton icon="refresh" size={20} color="ink2" label={t('actions.searchAgain')} onPress={() => void tvSearch().search()} />;
}

const useSearch = () => useSyncExternalStore(tvSearch().subscribe, tvSearch().get);

// ---------------------------------------------------------------- from a tap to a TV

type Wishing = ReturnType<typeof useWish>;
function useWish() {
  const [connecting, setConnecting] = useState<string | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  /** Closes the sheet with its movement, while there is one. */
  const leave = useRef<((then?: () => void) => void) | null>(null);
  /** "Use a web browser": S-11 connects, so what waits for a TV goes on waiting. */
  const elsewhere = useRef(false);
  const goElsewhere = () => void (elsewhere.current = true);
  const wentElsewhere = () => {
    const went = elsewhere.current;
    elsewhere.current = false;
    return went;
  };

  const connect = async (wish: Wish, confirmed = false) => {
    const waited = cast().getSnapshot().waitingForTv;
    setConnecting(wish.key);
    const result = await cast().connect(wish.targets, { kind: wish.kind, confirmed });
    if (result === 'confirmSwitch') {
      setConnecting(null);
      return setQuestion({ ask: 'switch', wish });
    }
    if (result === 'cancelled') return; // "Cancel", or another TV was tapped: that one says what happens now
    setConnecting(null);
    if (result === 'connected') {
      const next = wish.then ?? (waited ? openPlayer : undefined);
      if (leave.current) leave.current(next);
      else next?.();
    } else if (!leave.current) showToast(t('casting:s10.failed.title', { tv: wish.name }));
  };

  /** What must be said before the first casting, one thing at a time. */
  const choose = async (wish: Wish, said: Question['ask'][] = []) => {
    if (!said.includes('publicWifi') && tvSearch().get().openWifi && !getSetting(db, 'publicWifiNoted')) return setQuestion({ ask: 'publicWifi', wish });
    if (!said.includes('notifications') && (await shouldExplainNotifications())) return setQuestion({ ask: 'notifications', wish });
    await connect(wish);
  };
  const cancel = () => {
    setConnecting(null);
    cast().cancelConnect();
  };
  return { connecting, question, setQuestion, leave, goElsewhere, wentElsewhere, connect, choose, cancel };
}

// ---------------------------------------------------------------- the sheet

type Small = { open: 'menu' | 'rename' | 'forget'; line: TvLine } | { open: 'ip' } | null;

function Picker({ wish }: { wish: Wishing }) {
  const leave = useCloseSheet();
  const { leave: leaveRef } = wish;
  useEffect(() => {
    leaveRef.current = leave;
    return () => void (leaveRef.current = null);
  });
  // iPhone asks by itself at the first look; its question is explained before (product.md §6).
  const [asked, setAsked] = useState(() => !IS_IOS || getSetting(db, 'localNetworkAsked'));
  const search = useSearch();
  useEffect(() => {
    if (!asked) return;
    tvSearch().open();
    // Back from the settings, where the permission may have been given.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && (tvSearch().get().refused || tvSearch().get().wifi === false)) void tvSearch().search();
    });
    return () => {
      sub.remove();
      tvSearch().close();
    };
  }, [asked]);

  const remembered = useLive(() => listDevices(db), [], ['devices']);
  const phase = useCast((s) => s.phase);
  const tv = useCast((s) => s.tv);
  const connectingTo = useCast((s) => s.connectingTo);
  const problem = useCast((s) => s.problem);
  const [small, setSmall] = useState<Small>(null);

  const lists = listTvs(remembered, search.found);
  const isCurrent = (l: TvLine) => !!tv && (l.device?.id === tv.deviceId || l.targets.some((x) => x.kind === tv.target.kind && x.id === tv.target.id));
  const yours = lists.yours.filter((l) => !isCurrent(l));
  const nearby = lists.nearby.filter((l) => !isCurrent(l));
  // "Reconnect" was tapped on another screen: the line is known by its name only.
  const connecting = phase !== 'connecting' ? null : (wish.connecting ?? [...yours, ...nearby].find((l) => l.name === connectingTo)?.key ?? null);
  const view: PickerView = {
    step: !asked ? 'ask' : search.wifi === false ? 'noWifi' : search.refused ? 'refused' : 'list',
    ios: IS_IOS,
    wifi: search.wifi,
    current: tv ? { name: tv.name, kind: kindName(tv.target.kind), reconnecting: phase === 'reconnecting' } : null,
    failed: problem?.code === 'E-05' && phase === 'disconnected' ? (problem.tvName ?? '') : null,
    yours,
    nearby,
    connecting,
    searching: search.searching,
    searched: search.searched,
    noGoogleCast: search.noGoogleCast && !IS_IOS,
    noDlna: IS_IOS && !canFindDlna(),
  };
  const wishOf = (line: TvLine, kind?: TargetKind): Wish => ({ key: line.key, name: line.name, targets: line.targets, kind });
  const close = () => setSmall(null);
  const line = small && small.open !== 'ip' ? small.line : null;
  const { question } = wish;
  const { height } = useWindowDimensions();

  return (
    <View style={{ minHeight: height * 0.9 - SHEET_HEAD }}>
      <PickerBody
        view={view}
        on={{
          choose: (l) => void wish.choose(wishOf(l)),
          more: (l) => setSmall({ open: 'menu', line: l }),
          cancel: wish.cancel,
          disconnect: () => void cast().stopCasting(),
          tryAgain: () => {
            const again = [...yours, ...nearby].find((l) => l.name === problem?.tvName);
            void (again ? wish.choose(wishOf(again)) : cast().reconnect().then((r) => r === 'connected' && leave()));
          },
          dropFailure: () => void cast().stopCasting(),
          search: () => void tvSearch().search(),
          allow: () => {
            setSettings(db, { localNetworkAsked: true });
            setAsked(true);
          },
          openWifi: () => void openWifiSettings(),
          openSettings: () => void openAppSettings(),
          browser: () => {
            wish.goElsewhere();
            leave(() => router.push('/browser'));
          },
          enterIp: () => setSmall({ open: 'ip' }),
          mirroring: () => leave(() => router.push('/mirroring')),
        }}
        airplay={IS_IOS ? <AirPlayRow onPicked={(device) => void wish.choose({ key: 'airplay', name: device.name, targets: [device] })} /> : null}
      />

      <TvMenu
        line={small?.open === 'menu' ? line : null}
        onClose={() => setSmall((s) => (s?.open === 'menu' ? null : s))}
        onConnect={(l, kind) => {
          if (l.device) setPreferredKind(db, l.device.id, kind === 'cast' ? null : kind);
          void wish.choose(wishOf(l, kind));
        }}
        onRename={(l) => setSmall({ open: 'rename', line: l })}
        onTest={(l) => void wish.choose({ ...wishOf(l), then: () => router.push('/test-tv') })}
        onForget={(l) => setSmall({ open: 'forget', line: l })}
      />
      <NameDialog
        visible={small?.open === 'rename'}
        title={t('renameTv.title')}
        confirmLabel={t('actions.save')}
        initial={line?.device ? deviceName(line.device) : ''}
        check={(name) => (name ? null : t('renameTv.error'))}
        onConfirm={(name) => {
          if (line?.device) renameDevice(db, line.device.id, name);
          close();
        }}
        onCancel={close}
      />
      {small?.open === 'forget' ? (
        <Dialog
          visible
          danger
          title={t('forgetTv.title', { tv: small.line.name })}
          body={t('forgetTv.body')}
          confirmLabel={t('actions.forget')}
          onConfirm={() => {
            // Its remote, if it has one, stays in the Remote tab.
            if (small.line.device) forgetDevice(db, small.line.device.id, 'cast');
            close();
          }}
          onCancel={close}
        />
      ) : null}
      <IpDialog
        visible={small?.open === 'ip'}
        find={(ip, signal) => dlnaProvider.probe(ip, signal)}
        onFound={(device) => {
          close();
          tvSearch().add(device);
          const all = listTvs(listDevices(db), [device]);
          const found = [...all.yours, ...all.nearby].find((l) => l.targets.some((x) => x.kind === device.kind && x.id === device.id));
          if (found) void wish.choose(wishOf(found));
        }}
        onClose={close}
      />

      <PublicWifiDialog
        visible={question?.ask === 'publicWifi'}
        onGoOn={() => {
          setSettings(db, { publicWifiNoted: true });
          wish.setQuestion(null);
          if (question) void wish.choose(question.wish, ['publicWifi']);
        }}
        onCancel={() => wish.setQuestion(null)}
      />
      <NotificationSheet
        visible={question?.ask === 'notifications'}
        onAnswer={(wants) => {
          wish.setQuestion(null);
          const then = question?.wish;
          void answerNotifications(wants).then(() => then && wish.choose(then, ['publicWifi', 'notifications']));
        }}
      />
      {question?.ask === 'switch' ? (
        <SwitchDialog
          tv={question.wish.name}
          from={tv?.name ?? ''}
          onSwitch={() => {
            wish.setQuestion(null);
            void wish.connect(question.wish, true);
          }}
          onCancel={() => wish.setQuestion(null)}
        />
      ) : null}
    </View>
  );
}

/** Bar, title line and the space under the sheet: with them it is about 90 % of the screen, however little it has found. */
const SHEET_HEAD = 110;

const styles = StyleSheet.create({
  refresh: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
