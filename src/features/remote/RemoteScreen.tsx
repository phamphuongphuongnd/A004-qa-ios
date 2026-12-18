/** S-23 Remote, tab 3 (product.md §3.11, §5). What it shows comes from screen.ts; the sizes of the buttons from fit.ts. */
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { t } from '@/i18n';
import { openWifiSettings } from '@/services/phoneSettings';
import { remotesReady } from '@/startup/wiring';
import { Beta, Button, Empty, Icon, IconButton, Loading, Note, Screen, Spinner, Status, TabHeader, ToolButton, ToolRow, Txt, useBottomSpace, useLayoutInfo } from '@/ui';

import { fitRemote, sideBySide } from './fit';
import { DPad, KeyBlock, keyRows, PowerKey, Touchpad } from './KeyPad';
import { blockedText } from './names';
import { openAddTv, useRemoteTab } from './screen';
import { AppsSheet, KeyboardSheet, NumbersSheet, RemotesSheet } from './RemoteSheets';

type Tab = ReturnType<typeof useRemoteTab>;
type OpenSheet = null | 'remotes' | 'keyboard' | 'apps' | 'numbers';

export function RemoteScreen() {
  // Without modules/tvbeam-tls in the build there is nothing to ask (docs/lanes/UI.md).
  return remotesReady() ? <Remote /> : <Screen tab header={<TabHeader title={t('tabs.remote')} tv={false} />}><Empty icon="warn" tone="error" title={t('crash.title')} body={t('crash.body')} /></Screen>;
}

function Remote() {
  const tab = useRemoteTab();
  const [sheet, setSheet] = useState<OpenSheet>(null);
  const close = () => setSheet(null);
  if (tab.view === 'empty')
    return (
      <Screen tab scroll header={<TabHeader title={t('tabs.remote')} tv={false} />}>
        <Empty icon="remote" title={t('remote:s23.emptyTitle')} body={t('remote:s23.emptyBody')}>
          <Button full icon="plus" label={t('remote:s24.title')} onPress={openAddTv} />
        </Empty>
      </Screen>
    );
  const buttons = tab.view === 'remote' && tab.layout;
  return (
    <>
      <Screen tab scroll={!buttons} header={<RemoteHeader tab={tab} onName={() => setSheet('remotes')} />}>
        {buttons ? <Buttons tab={tab} layout={buttons} open={setSheet} /> : <Trouble tab={tab} another={() => setSheet('remotes')} />}
      </Screen>
      <RemotesSheet visible={sheet === 'remotes'} onClose={close} connected={tab.connected} />
      <KeyboardSheet visible={sheet === 'keyboard'} onClose={close} tv={tab.name} />
      <AppsSheet visible={sheet === 'apps'} onClose={close} tv={tab.name} />
      <NumbersSheet visible={sheet === 'numbers'} onClose={close} tv={tab.name} />
    </>
  );
}

/** Name ▾ · "Connected" · "Beta" · Power, far from everything else. */
function RemoteHeader({ tab, onName }: { tab: Tab; onName: () => void }) {
  const { stacked } = useLayoutInfo();
  const live = tab.view === 'remote';
  const word = live ? t(tab.connected ? 'remote:s23.connected' : 'remote:s23.connecting') : '';
  return (
    <View style={styles.header}>
      <View style={styles.grow}>
        <Pressable testID="remote-name" accessibilityRole="button" accessibilityLabel={[tab.name, word, t('remote:s23.yourRemotes')].filter(Boolean).join(', ')} onPress={onName} style={({ pressed }) => [styles.name, { opacity: pressed ? 0.6 : 1 }]}>
          <View style={styles.nameLine}>
            <Txt kind="titleLg" lines={stacked ? 2 : 1} style={styles.shrink}>
              {tab.name}
            </Txt>
            <Icon name="down" size={20} />
          </View>
          <View style={styles.statusLine}>
            {!live ? null : tab.connected ? (
              <Status on text={word} />
            ) : (
              <>
                <Spinner size={14} />
                <Txt kind="caption" color="ink2">
                  {word}
                </Txt>
              </>
            )}
            {tab.beta ? <Beta /> : null}
          </View>
        </Pressable>
      </View>
      {live && tab.layout?.power ? (
        <View style={!tab.connected && styles.dim}>
          <PowerKey />
        </View>
      ) : null}
    </View>
  );
}

function Buttons({ tab, layout, open }: { tab: Tab; layout: NonNullable<Tab['layout']>; open: (s: OpenSheet) => void }) {
  const { width, height, fontScale, medium } = useLayoutInfo();
  const insets = useSafeAreaInsets();
  const bottom = useBottomSpace('tabs');
  // Header, tabs and note as they are at normal text; measured at once after that.
  const [view, setView] = useState(height - insets.top - insets.bottom - 124);
  const [top, setTop] = useState(tab.betaNote ? 150 : 74);
  const side = sideBySide(width, height);
  const fit = fitRemote({ room: view - top - bottom - 12, fontScale, rows: keyRows(layout), media: layout.media });
  const pad = side ? Math.max(188, Math.min(320, view - top - bottom - 24)) : fit.pad;

  const tools = (
    <ToolRow style={styles.tools}>
      {layout.tools.map((tool) => {
        switch (tool) {
          case 'mode':
            return tab.mode === 'buttons' ? (
              <ToolButton key={tool} plate icon="touchpad" label={t('remote:s23.tools.touchpad')} onPress={tab.switchMode} />
            ) : (
              <ToolButton key={tool} plate icon="remote" label={t('remote:s23.tools.buttons')} onPress={tab.switchMode} />
            );
          case 'keyboard':
            return <ToolButton key={tool} plate icon="keyboard" label={t('remote:s23.tools.keyboard')} disabled={!tab.connected} why={t('remote:s23.connecting')} onPress={() => open('keyboard')} />;
          case 'apps':
            return <ToolButton key={tool} plate icon="apps" label={t('remote:s23.tools.apps')} disabled={!tab.connected} why={t('remote:s23.connecting')} onPress={() => open('apps')} />;
          case 'numbers':
            return <ToolButton key={tool} plate icon="hash" label={t('remote:s23.tools.numbers')} disabled={!tab.connected} why={t('remote:s23.connecting')} onPress={() => open('numbers')} />;
        }
      })}
    </ToolRow>
  );
  return (
    <ScrollView
      testID="remote-scroll"
      style={styles.fill}
      // Nothing to scroll: a finger that slides on a held key stays on it.
      scrollEnabled={side || !fit.fits}
      onLayout={(e) => setView(Math.round(e.nativeEvent.layout.height))}
      contentContainerStyle={[styles.content, { paddingBottom: bottom }]}
    >
      <View onLayout={(e) => setTop(Math.round(e.nativeEvent.layout.height))}>
        {tab.betaNote ? (
          <Note
            tone="warning"
            icon="flask"
            text={t('remote:s23.betaNote')}
            action={<IconButton icon="close" size={20} color="onWarningSoft" label={t('remote:s23.hideNote')} onPress={tab.hideBeta} />}
            style={styles.note}
          />
        ) : null}
        {side ? null : tools}
      </View>
      <View testID="remote-keys" style={[side ? styles.side : [styles.stack, medium && styles.middle], { gap: side ? 32 : fit.gap }]}>
        <View style={[side ? styles.half : styles.padBox, !tab.connected && styles.dim]}>{tab.mode === 'touchpad' ? <Touchpad height={pad} /> : <DPad size={pad} />}</View>
        <View style={side && styles.half}>
          {side ? tools : null}
          <View style={!tab.connected && styles.dim}>
            <KeyBlock layout={layout} fit={fit} />
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

/** Everything that stands in the place of the buttons. */
function Trouble({ tab, another }: { tab: Tab; another: () => void }) {
  const choose = <Button full kind="text" label={t('actions.chooseAnotherTv')} onPress={another} />;
  const again = <Button full label={t('actions.tryAgain')} onPress={tab.retry} />;
  const cannot = t('remote:s23.offline.title', { tv: tab.name });
  const page = (title: string, body: string | undefined, children: ReactNode) => (
    <Empty icon="tv" tone="error" title={title} body={body}>
      {children}
    </Empty>
  );
  switch (tab.view) {
    case 'noWifi':
      return (
        <Empty icon="wifiOff" tone="warning" title={t('casting:s10.noWifi.title')} body={t('casting:s10.noWifi.body')}>
          <Button full label={t('casting:s10.noWifi.action')} onPress={() => void openWifiSettings()} />
        </Empty>
      );
    case 'turningOn':
      return <Loading text={t('remote:s23.offline.turningOn')} />;
    case 'pairAgain':
      return (
        <Empty icon="lock" tone="warning" title={t('remote:s23.pairAgain', { tv: tab.name })}>
          <Button full label={t('remote:s24.pair')} onPress={tab.pairAgain} />
          {choose}
        </Empty>
      );
    case 'blocked': {
      const { title, body } = blockedText(tab.brand ?? 'samsung');
      return page(title, body, [<View key="again">{again}</View>, <View key="choose">{choose}</View>]);
    }
    case 'turnOnFailed':
    case 'lost':
      return page(
        cannot,
        t(tab.view === 'lost' ? 'remote:s23.offline.body' : 'remote:s23.offline.turnOnFailed'),
        <>
          {again}
          {tab.canWake ? (
            <View>
              <Button full kind="secondary" icon="power" label={t('remote:s23.offline.turnOn')} onPress={tab.wake} />
              <Txt kind="caption" color="ink2" center style={styles.under}>
                {t('remote:s23.offline.turnOnNote')}
              </Txt>
            </View>
          ) : null}
          {choose}
        </>,
      );
    default:
      return null;
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  dim: { opacity: 0.45 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 60, paddingLeft: 20, paddingRight: 12, paddingVertical: 4 },
  name: { minHeight: 52, justifyContent: 'center' },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statusLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 22 },
  content: { flexGrow: 1 },
  note: { marginTop: 8 },
  tools: { paddingHorizontal: 16, paddingTop: 12 },
  // Short of filling the page, the buttons stand at the bottom, under the thumb (product.md §9.3).
  stack: { flexGrow: 1, justifyContent: 'flex-end', paddingHorizontal: 16, paddingTop: 12 },
  // A tablet upright is not held by the thumb: the buttons stand in the middle, not under 300 dp of nothing (Q3c-03).
  middle: { justifyContent: 'center' },
  padBox: { alignItems: 'center' },
  side: { flexGrow: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 32, paddingTop: 12 },
  half: { flex: 1, minWidth: 0, gap: 24, alignItems: 'center' },
  under: { marginTop: 4, paddingHorizontal: 8 },
});
