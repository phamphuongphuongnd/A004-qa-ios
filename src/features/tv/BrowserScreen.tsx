/**
 * S-11 "Web browser", the side of the phone (product.md §5). Being here = waiting for somebody to open the link on the TV;
 * leaving while nobody has = the link is closed. Once connected it stays, like any other TV.
 */
import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import { lanNetwork } from '@/net';
import { openWifiSettings } from '@/services/phoneSettings';
import { router } from '@/services/router';
import { attempt } from '@/startup/lazy';
import { noNetwork } from '@/startup/spares';
import { cast, useCast } from '@/state';
import { browserDevice, browserLink, type BrowserLinkInfo } from '@/targets/browser';
import { Button, Empty, Footer, goBack, goToTab, Loading, Note, RADIUS, Screen, Spinner, TopBar, Txt, useColors, useLayoutInfo } from '@/ui';

import { copy } from './clipboard';
import { QrCode } from './QrCode';
import { SwitchDialog } from './Questions';

export function BrowserScreen() {
  const link = useSyncExternalStore(browserLink.subscribe, browserLink.get);
  const { failed, asking, from, again, answer } = useBrowserConnection();
  const on = { tryAgain: again, openWifi: () => void openWifiSettings(), copy: () => link && copy(link.url), pick: () => goToTab('index') };
  return (
    <>
      <BrowserView link={link} failed={failed} on={on} />
      {asking ? <SwitchDialog tv={t('casting:s11.title')} from={from} onSwitch={() => answer(true)} onCancel={() => answer(false)} /> : null}
    </>
  );
}

/** `ended`: it was connected, then stopped here, or the page on the TV was closed. */
type Failure = 'noWifi' | 'ended' | 'other';
function useBrowserConnection() {
  const [failed, setFailed] = useState<Failure | null>(null);
  const [asking, setAsking] = useState(false);
  const from = useCast((s) => s.tv?.name ?? '');
  const here = useRef(true);

  const connect = useCallback(async (confirmed = false) => {
    const { waitingForTv } = cast().getSnapshot();
    const result = await cast().connect([browserDevice], { confirmed });
    if (!here.current) return;
    if (result === 'confirmSwitch') setAsking(true);
    else if (result === 'failed') setFailed(cast().getSnapshot().problem?.code === 'E-01' ? 'noWifi' : 'other');
    // A film was chosen before the TV: it starts now.
    else if (result === 'connected' && waitingForTv) router.replace('/player');
  }, []);

  const again = useCallback(() => {
    setFailed(null);
    void connect();
  }, [connect]);

  useEffect(() => {
    here.current = true;
    // Next tick: the first state change must not happen inside this effect.
    void Promise.resolve().then(() => (here.current ? connect() : undefined));
    return () => {
      here.current = false;
      // Nobody opened the link. Once connected this changes nothing.
      cast().cancelConnect();
      // It was told here: S-10 does not say it again.
      if (cast().getSnapshot().problem && !cast().getSnapshot().tv) void cast().stopCasting();
    };
  }, [connect]);

  // The TV's page was closed, or "Stop casting" somewhere else: the link is dead, a new one is needed.
  const phase = useCast((s) => s.phase);
  const kind = useCast((s) => s.tv?.target.kind);
  const [was, setWas] = useState(false);
  if (kind === 'browser' && !was) setWas(true);
  if (was && phase === 'disconnected') {
    setWas(false);
    setFailed('ended');
  }

  useEffect(() => {
    if (failed !== 'noWifi') return;
    return attempt('network', lanNetwork, noNetwork).onWifiChange((w) => w.connected && again());
  }, [failed, again]);

  return {
    failed, asking, from, again,
    answer: (yes: boolean) => {
      setAsking(false);
      if (yes) void connect(true);
      else goBack();
    },
  };
}

export interface BrowserViewProps {
  /** null = the phone's server is starting. */
  link: BrowserLinkInfo | null;
  failed: Failure | null;
  on: { tryAgain: () => void; openWifi: () => void; copy: () => void; pick: () => void };
}
export function BrowserView({ link, failed, on }: BrowserViewProps) {
  const top = <TopBar title={t('casting:s11.title')} />;
  if (failed === 'noWifi') {
    return (
      <Screen header={top} scroll narrow>
        <Empty icon="wifiOff" tone="warning" title={t('casting:s10.noWifi.title')} body={t('casting:s10.noWifi.body')}>
          <Button full label={t('casting:s10.noWifi.action')} onPress={on.openWifi} />
        </Empty>
      </Screen>
    );
  }
  if (failed) {
    return (
      <Screen header={top} scroll narrow>
        <Empty icon="globe" title={failed === 'ended' ? t('casting:s11.title') : t('casting:s10.failed.title', { tv: t('casting:s11.title') })} body={t('casting:s11.note')}>
          <Button full label={failed === 'ended' ? t('actions.reconnect') : t('actions.tryAgain')} onPress={on.tryAgain} />
        </Empty>
      </Screen>
    );
  }
  if (!link) {
    return (
      <Screen header={top}>
        <Loading />
      </Screen>
    );
  }
  const connected = link.state === 'connected';
  return (
    <Screen
      header={top}
      scroll
      narrow
      contentStyle={styles.page}
      footer={connected ? <Footer><Button full label={t('casting:s11.pick')} onPress={on.pick} /></Footer> : undefined}
    >
      {connected ? null : <Awake />}
      <Txt weight={600} color="ink2">
        {t('casting:s11.heading')}
      </Txt>
      <LinkCard url={link.url} onCopy={on.copy} />
      <Scan url={link.url} />
      {connected ? <Note tone="success" icon="ok" text={t('casting:s11.connected', { ip: link.ip ?? '' })} live style={styles.flat} /> : <Waiting />}
      {connected && link.soundBlocked ? <Note tone="warning" icon="volume" text={t('casting:s11.pressOk')} live style={styles.flat} /> : null}
      <Txt kind="caption" color="ink2">
        {t('casting:s11.note')}
      </Txt>
    </Screen>
  );
}

/** Walking to the TV and typing takes minutes: a phone that sleeps would close the link meanwhile. */
function Awake() {
  useKeepAwake('tvbeam-link');
  return null;
}

/** Big enough to read while typing on the TV. It breaks after a "/", ":" or ".", never inside a number. */
function LinkCard({ url, onCopy }: { url: string; onCopy: () => void }) {
  const c = useColors();
  const [, scheme = '', rest = url] = /^(https?:\/\/)(.*)$/.exec(url) ?? [];
  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.line }]}>
      <Txt kind="titleLg" nums heading={false} accessibilityLabel={url} style={styles.link}>
        {`${scheme}\n${rest.replace(/[/:.]/g, '$&​')}`}
      </Txt>
      <Button size="sm" kind="secondary" icon="copy" label={t('casting:s11.copy')} onPress={onCopy} style={styles.start} />
    </View>
  );
}

function Scan({ url }: { url: string }) {
  const { stacked } = useLayoutInfo();
  return (
    <View style={[styles.scan, stacked && styles.scanStacked]}>
      <QrCode text={url} />
      <Txt color="ink2" style={!stacked && styles.grow}>
        {t('casting:s11.scan')}
      </Txt>
    </View>
  );
}

function Waiting() {
  const c = useColors();
  return (
    <View accessible accessibilityLiveRegion="polite" accessibilityLabel={t('casting:s11.waiting')} style={[styles.waiting, { backgroundColor: c.surface2 }]}>
      <Spinner size={20} />
      <Txt weight={600} style={styles.grow}>
        {t('casting:s11.waiting')}
      </Txt>
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  start: { alignSelf: 'flex-start' },
  page: { gap: 16, paddingTop: 4, paddingHorizontal: 20 },
  card: { borderRadius: RADIUS.card, borderWidth: 1, padding: 18, gap: 12 },
  link: { fontSize: 23, lineHeight: 30 },
  scan: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  scanStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: RADIUS.field, paddingHorizontal: 14, paddingVertical: 12 },
  flat: { marginHorizontal: 0 },
});
