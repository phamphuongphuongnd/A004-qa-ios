/** S-10 "Cast to", drawn from plain values: every state of product.md §5 can be looked at without a TV (qa/gallery). */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import type { TvLine } from '@/state';
import { Button, Empty, Icon, IconWell, MoreButton, Note, Overline, RADIUS, Row, Spinner, Status, Txt, useColors, useLayoutInfo } from '@/ui';

import { waysOf } from './devices';

export interface PickerView {
  /** `ask`: iPhone, before its own question about the local network. */
  step: 'list' | 'ask' | 'noWifi' | 'refused';
  ios: boolean;
  /** null = not known: no line about Wi-Fi. */
  wifi: boolean | null;
  current: { name: string; kind: string; reconnecting: boolean } | null;
  /** E-05: the TV that did not answer. */
  failed: string | null;
  yours: readonly TvLine[];
  nearby: readonly TvLine[];
  /** `key` of the line that is being connected. */
  connecting: string | null;
  searching: boolean;
  /** A whole round is over: who did not answer is not there. */
  searched: boolean;
  noGoogleCast: boolean;
  noDlna: boolean;
}
export interface PickerActions {
  choose: (line: TvLine) => void;
  more: (line: TvLine) => void;
  cancel: () => void;
  disconnect: () => void;
  tryAgain: () => void;
  dropFailure: () => void;
  search: () => void;
  allow: () => void;
  openWifi: () => void;
  openSettings: () => void;
  browser: () => void;
  enterIp: () => void;
  mirroring: () => void;
}

/** `airplay`: the row with Apple's own button over it, iPhone only. */
export function PickerBody({ view, on, airplay }: { view: PickerView; on: PickerActions; airplay?: ReactNode }) {
  const { step, ios, searching, searched, yours, nearby } = view;
  if (step === 'noWifi') {
    return (
      <>
        {view.current ? <Current {...view.current} onDisconnect={on.disconnect} /> : null}
        <Empty icon="wifiOff" tone="warning" title={t('casting:s10.noWifi.title')} body={t('casting:s10.noWifi.body')}>
          <Button full label={t('casting:s10.noWifi.action')} onPress={on.openWifi} />
        </Empty>
        {airplay}
      </>
    );
  }
  if (step === 'ask') {
    return (
      <>
        <Empty icon="wifi" title={t('casting:s10.localNetwork.title')} body={t('casting:s10.localNetwork.ask')}>
          <Button full label={t('actions.continue')} onPress={on.allow} />
        </Empty>
        {airplay}
      </>
    );
  }
  if (step === 'refused') {
    return (
      <>
        <Empty icon="lock" tone="warning" title={t('casting:s10.localNetwork.title')} body={t('casting:s10.localNetwork.body')}>
          <Button full label={t('actions.openSettings')} onPress={on.openSettings} />
        </Empty>
        {airplay}
      </>
    );
  }
  const none = searched && !searching && !nearby.length && !yours.some((l) => l.online);
  return (
    <>
      {view.wifi ? (
        <View style={styles.wifi}>
          <Icon name="wifi" size={15} color="ink2" />
          <Txt kind="caption" color="ink2" style={styles.shrink}>
            {t('casting:s10.wifiConnected')}
          </Txt>
        </View>
      ) : null}
      {view.current ? <Current {...view.current} onDisconnect={on.disconnect} /> : null}
      {view.failed !== null ? <Failed tv={view.failed} onTryAgain={on.tryAgain} onCancel={on.dropFailure} /> : null}
      {yours.length ? (
        <>
          <Overline title={t('casting:s10.yourTvs')} />
          {yours.map((line) => (
            <Tv key={line.key} line={line} view={view} on={on} mine />
          ))}
        </>
      ) : null}
      {nearby.length || searching ? <Overline title={t('casting:s10.found')} right={searching ? <Looking /> : null} /> : null}
      {nearby.map((line) => (
        <Tv key={line.key} line={line} view={view} on={on} />
      ))}
      {none ? (
        <Empty icon="search" title={t('casting:s10.none.title')} body={t('casting:s10.none.body')} style={styles.none}>
          <Button full label={t('actions.searchAgain')} onPress={on.search} />
          <Button full kind="secondary" label={t('actions.useWebBrowser')} onPress={on.browser} />
          {ios ? null : <Button full kind="secondary" label={t('actions.enterIp')} onPress={on.enterIp} />}
        </Empty>
      ) : null}
      {view.noGoogleCast ? <Note tone="warning" text={t('casting:s10.noPlayServices')} style={styles.note} /> : null}
      {view.noDlna ? <Note tone="warning" text={t('casting:s10.iosNoDlna')} style={styles.note} /> : null}
      <Overline title={t('casting:s10.otherWays')} />
      {none ? null : <Row lead={<IconWell icon="globe" />} title={t('actions.useWebBrowser')} chevron onPress={on.browser} />}
      {none || ios ? null : <Row lead={<IconWell icon="hash" />} title={t('actions.enterIp')} chevron onPress={on.enterIp} />}
      {airplay}
      <Row lead={<IconWell icon="mirror" />} title={t('casting:s10.mirroring')} chevron onPress={on.mirroring} />
      <DontSee />
    </>
  );
}

function Tv({ line, view, on, mine }: { line: TvLine; view: PickerView; on: PickerActions; mine?: boolean }) {
  const ways = waysOf(line);
  if (view.connecting === line.key) {
    return (
      <Row
        lead={
          <View style={styles.well}>
            <Spinner size={24} />
          </View>
        }
        title={line.name}
        sub={t('tvButton.connecting')}
        right={<Button size="sm" kind="text" label={t('actions.cancel')} onPress={on.cancel} />}
        testID="tv-connecting"
      />
    );
  }
  const lost = !line.online && view.searched && !view.searching;
  const sub = !mine ? ways : line.online ? <Status on text={t('casting:s10.ready')} /> : lost ? t('casting:s10.notFound') : ways;
  return (
    <Row
      lead={<IconWell icon="tv" />}
      title={line.name}
      sub={sub}
      a11yExtra={mine && line.online ? t('casting:s10.ready') : undefined}
      dim={mine && lost}
      onPress={() => on.choose(line)}
      right={mine ? <MoreButton name={line.name} onPress={() => on.more(line)} /> : undefined}
    />
  );
}

function Looking() {
  return (
    <View style={styles.looking} accessible accessibilityLiveRegion="polite" accessibilityLabel={t('casting:s10.looking')}>
      <Spinner size={14} color="ink2" />
      <Txt kind="micro" weight={500} color="ink2" style={styles.shrink}>
        {t('casting:s10.looking')}
      </Txt>
    </View>
  );
}

/** The TV that is connected: the strongest thing in the sheet. Big text: the button goes under the words. */
function Current({ name, kind, reconnecting, onDisconnect }: { name: string; kind: string; reconnecting: boolean; onDisconnect: () => void }) {
  const c = useColors();
  const { stacked } = useLayoutInfo();
  const state = reconnecting ? t('tvButton.reconnecting') : t('casting:s10.connected', { kind });
  return (
    <View style={[styles.current, stacked && styles.currentStacked, { backgroundColor: reconnecting ? c.warningSoft : c.accentSoft }]}>
      <View accessible accessibilityLabel={`${name}, ${state}`} accessibilityLiveRegion="polite" style={[styles.currentMain, !stacked && styles.grow]}>
        <IconWell icon="tv" tone="solid" />
        <View style={styles.grow}>
          <Txt kind="bodyLg" weight={700} lines={2} color={reconnecting ? 'onWarningSoft' : 'onAccentSoft'}>
            {name}
          </Txt>
          <Status on={!reconnecting} text={state} color={reconnecting ? 'warning' : 'accent'} />
        </View>
      </View>
      <Button size="sm" kind="plain" label={t('actions.disconnect')} onPress={onDisconnect} />
    </View>
  );
}

function Failed({ tv, onTryAgain, onCancel }: { tv: string; onTryAgain: () => void; onCancel: () => void }) {
  const c = useColors();
  return (
    <View style={[styles.failed, { backgroundColor: c.errorSoft }]}>
      <View style={styles.failedText} accessible accessibilityLiveRegion="assertive">
        <Icon name="warn" size={20} color="error" />
        <View style={styles.grow}>
          <Txt weight={600} color="onErrorSoft">
            {t('casting:s10.failed.title', { tv })}
          </Txt>
          <Txt kind="caption" color="onErrorSoft">
            {t('casting:s10.failed.body')}
          </Txt>
        </View>
      </View>
      <View style={styles.failedButtons}>
        <Button size="sm" kind="danger" label={t('actions.cancel')} onPress={onCancel} />
        <Button size="sm" kind="plain" label={t('actions.tryAgain')} onPress={onTryAgain} />
      </View>
    </View>
  );
}

function DontSee() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={t('casting:s10.dontSee.title')} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={({ pressed }) => [styles.fold, { opacity: pressed ? 0.6 : 1 }]}>
        <Txt weight={600} color="ink2" style={styles.grow}>
          {t('casting:s10.dontSee.title')}
        </Txt>
        <Icon name={open ? 'up' : 'down'} size={20} color="ink2" />
      </Pressable>
      {open ? (
        <View style={styles.folded}>
          <Txt color="ink2">{t('casting:s10.dontSee.body')}</Txt>
          <Txt color="ink2">{t('casting:s10.dontSee.more')}</Txt>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  wifi: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 24, paddingBottom: 12 },
  current: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, borderRadius: RADIUS.card, padding: 12, paddingRight: 10 },
  currentStacked: { flexDirection: 'column', alignItems: 'stretch' },
  currentMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  failed: { marginHorizontal: 16, marginTop: 12, borderRadius: RADIUS.field, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 },
  failedText: { flexDirection: 'row', gap: 12 },
  failedButtons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: 8 },
  well: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  looking: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  none: { flexGrow: 0, paddingTop: 20 },
  note: { marginTop: 8 },
  fold: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingLeft: 16, paddingRight: 16 },
  folded: { gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
});
