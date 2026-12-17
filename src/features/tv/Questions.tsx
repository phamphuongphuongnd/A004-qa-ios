/** What S-10 asks on the way to a TV, and its small windows. All of them are drawn INSIDE the sheet: iPhone shows a window only over the one in front. */
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { t } from '@/i18n';
import type { TvLine } from '@/state';
import type { TargetDevice, TargetKind } from '@/targets/types';
import { Button, Dialog, Icon, OptionRow, RADIUS, Sheet, TextField, Txt, useCloseSheet, useColors } from '@/ui';

import { kindName, parseIp, waysOf } from './devices';

/** "Switch to Living Room TV?" */
export function SwitchDialog({ tv, from, onSwitch, onCancel }: { tv: string; from: string; onSwitch: () => void; onCancel: () => void }) {
  return (
    <Dialog
      visible
      title={t('casting:s10.switch.title', { tv })}
      body={t('casting:s10.switch.body', { from })}
      confirmLabel={t('casting:s10.switch.action')}
      onConfirm={onSwitch}
      onCancel={onCancel}
    />
  );
}

export function PublicWifiDialog({ visible, onGoOn, onCancel }: { visible: boolean; onGoOn: () => void; onCancel: () => void }) {
  return <Dialog visible={visible} title={t('casting:s10.publicWifi.title')} body={t('casting:s10.publicWifi.body')} confirmLabel={t('casting:s10.publicWifi.action')} onConfirm={onGoOn} onCancel={onCancel} />;
}

// ---------------------------------------------------------------- notifications

/** Closed by a drag or Back = "Not now": casting goes on either way. */
export function NotificationSheet({ visible, onAnswer }: { visible: boolean; onAnswer: (wants: boolean) => void }) {
  const wants = useRef(false);
  const gone = () => {
    onAnswer(wants.current);
    wants.current = false;
  };
  return (
    <Sheet visible={visible} onClose={gone} footer={<NotificationButtons onWant={() => (wants.current = true)} />}>
      <ControlsPicture />
      <View style={styles.texts}>
        <Txt kind="titleLg">{t('casting:s10.notifications.title')}</Txt>
        <Txt kind="bodyLg" color="ink2">
          {t('casting:s10.notifications.body')}
        </Txt>
      </View>
    </Sheet>
  );
}
function NotificationButtons({ onWant }: { onWant: () => void }) {
  const close = useCloseSheet();
  return (
    <>
      <Button
        full
        label={t('actions.continue')}
        onPress={() => {
          onWant();
          close();
        }}
      />
      <Button full kind="text" label={t('actions.notNow')} onPress={() => close()} />
    </>
  );
}
/** The card on the lock screen. A picture: nothing in it is read out or can be tapped. */
function ControlsPicture() {
  const c = useColors();
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[styles.picture, { backgroundColor: c.surface2 }]}>
      <View style={[styles.card, { backgroundColor: c.player }]}>
        <View style={[styles.cover, { backgroundColor: c.playerTrack }]}>
          <Icon name="film" size={22} color="onPlayer2" />
        </View>
        <View style={styles.lines}>
          <View style={[styles.line, { width: '70%', backgroundColor: c.onPlayer }]} />
          <View style={[styles.line, { width: '45%', backgroundColor: c.playerTrack }]} />
        </View>
        <Icon name="previous" size={20} color="onPlayer" />
        <Icon name="pause" size={26} color="onPlayer" />
        <Icon name="next" size={20} color="onPlayer" />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- "⋯" of a remembered TV

export interface TvMenuProps {
  line: TvLine | null;
  onClose: () => void;
  onConnect: (line: TvLine, kind: TargetKind) => void;
  onRename: (line: TvLine) => void;
  onTest: (line: TvLine) => void;
  onForget: (line: TvLine) => void;
}
export function TvMenu({ line, onClose, ...on }: TvMenuProps) {
  // Keeps its words while it slides away.
  const [last, setLast] = useState(line);
  if (line && line !== last) setLast(line);
  return (
    <Sheet visible={!!line} onClose={onClose} head={last ? <MenuHead line={last} /> : null}>
      {last ? <MenuRows line={last} {...on} /> : null}
    </Sheet>
  );
}
function MenuHead({ line }: { line: TvLine }) {
  return (
    <View style={styles.menuHead}>
      <Txt kind="titleLg" lines={2}>
        {line.name}
      </Txt>
      <Txt kind="caption" color="ink2">
        {waysOf(line)}
      </Txt>
    </View>
  );
}
function MenuRows({ line, onConnect, onRename, onTest, onForget }: Omit<TvMenuProps, 'line' | 'onClose'> & { line: TvLine }) {
  const close = useCloseSheet();
  const ways = line.targets.filter((x) => x.kind === 'cast' || x.kind === 'dlna');
  const chosen = line.device?.preferredKind ?? ways[0]?.kind;
  return (
    <>
      {ways.length > 1 ? (
        <View accessibilityRole="radiogroup">
          {ways.map(({ kind }, i) => (
            <OptionRow
              key={kind}
              label={t('casting:s10.options.connectUsing', { kind: kindName(kind) })}
              sub={i === 0 ? t('casting:s10.options.recommended') : undefined}
              selected={kind === chosen}
              onPress={() => close(() => onConnect(line, kind))}
            />
          ))}
        </View>
      ) : null}
      <OptionRow icon="pencil" label={t('actions.rename')} onPress={() => close(() => onRename(line))} />
      <OptionRow icon="flask" label={t('actions.testMyTv')} onPress={() => close(() => onTest(line))} />
      <OptionRow icon="trash" danger label={t('casting:s10.options.forget')} onPress={() => close(() => onForget(line))} />
    </>
  );
}

// ---------------------------------------------------------------- "Enter IP address"

export interface IpDialogProps {
  visible: boolean;
  /** null = nobody answered there. */
  find: (ip: string, signal: AbortSignal) => Promise<TargetDevice | null>;
  onFound: (device: TargetDevice) => void;
  onClose: () => void;
}
export function IpDialog({ visible, ...rest }: IpDialogProps) {
  // Fresh every time it opens.
  return visible ? <OpenIpDialog {...rest} /> : null;
}
function OpenIpDialog({ find, onFound, onClose }: Omit<IpDialogProps, 'visible'>) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asking = useRef<AbortController | null>(null);
  const leave = () => {
    asking.current?.abort();
    onClose();
  };
  const go = async () => {
    if (busy) return;
    const ip = parseIp(text);
    if (!ip) return setError(t('casting:s10.ip.error'));
    const { signal } = (asking.current = new AbortController());
    setBusy(true);
    const tv = await find(ip, signal).catch(() => null);
    if (signal.aborted) return;
    setBusy(false);
    if (tv) onFound(tv);
    else setError(t('casting:s10.ip.notFound'));
  };
  return (
    <Dialog visible title={t('actions.enterIp')} body={t('casting:s10.ip.body')} confirmLabel={t('casting:s10.ip.action')} busy={busy} onConfirm={() => void go()} onCancel={leave}>
      <TextField
        label={t('casting:s10.ip.label')}
        placeholder={t('casting:s10.ip.hint')}
        value={text}
        onChangeText={(v) => {
          setText(v);
          setError(null);
        }}
        error={error}
        autoFocus
        autoCorrect={false}
        keyboardType="numeric"
        returnKeyType="search"
        submitBehavior="submit"
        onSubmitEditing={() => void go()}
        style={styles.field}
      />
    </Dialog>
  );
}

const styles = StyleSheet.create({
  texts: { gap: 8, paddingHorizontal: 24, paddingTop: 20, paddingBottom: 8 },
  picture: { marginHorizontal: 24, marginTop: 4, borderRadius: RADIUS.card, paddingHorizontal: 20, paddingVertical: 28 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: RADIUS.mini, padding: 12 },
  cover: { width: 44, height: 44, borderRadius: RADIUS.thumb, alignItems: 'center', justifyContent: 'center' },
  lines: { flex: 1, gap: 8 },
  line: { height: 8, borderRadius: 4 },
  menuHead: { paddingVertical: 4 },
  field: { marginTop: 8 },
});
