/** The sheets of S-23. What they do: list.ts, sheets.ts. */
import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, View, type TextInput } from 'react-native';

import { renameDevice, db } from '@/db';
import { t } from '@/i18n';
import type { RemoteApp } from '@/remotes';
import { Button, Dialog, Icon, IconWell, Loading, MenuSheet, MoreButton, NameDialog, Note, RADIUS, Row, Sheet, Spinner, TextField, Txt, useCloseSheet, useColors, useLayoutInfo, type ColorName } from '@/ui';

import { forgetRemote, useYourRemotes, type RemoteLine } from './list';
import { openAddTv } from './screen';
import { appColour, appLetter, useChannelNumber, useTvApps, useTypeOnTv } from './sheets';

interface SheetProps {
  visible: boolean;
  onClose: () => void;
}

// ---------------------------------------------------------------- "Your remotes"

/** The list, its "⋯" menu, and the two questions after it: one window at a time (iPhone). */
export function RemotesSheet({ visible, onClose, connected }: SheetProps & { connected: boolean }) {
  const [menu, setMenu] = useState<RemoteLine | null>(null);
  const [asking, setAsking] = useState<{ what: 'rename' | 'forget'; tv: RemoteLine } | null>(null);
  const done = () => setAsking(null);
  return (
    <>
      <Sheet visible={visible} onClose={onClose} title={t('remote:s23.yourRemotes')}>
        <RemotesList connected={connected} onMore={setMenu} />
      </Sheet>
      <MenuSheet
        visible={!!menu}
        onClose={() => setMenu(null)}
        title={menu?.name}
        items={
          menu
            ? [
                { icon: 'pencil', label: t('actions.rename'), onPress: () => setAsking({ what: 'rename', tv: menu }) },
                { icon: 'trash', danger: true, label: t('actions.forget'), onPress: () => setAsking({ what: 'forget', tv: menu }) },
              ]
            : []
        }
      />
      <NameDialog
        key={asking?.tv.id}
        visible={asking?.what === 'rename'}
        title={t('renameTv.title')}
        confirmLabel={t('actions.rename')}
        initial={asking?.tv.name}
        check={(name) => (name ? null : t('renameTv.error'))}
        onConfirm={(name) => {
          if (asking) renameDevice(db, asking.tv.id, name);
          done();
        }}
        onCancel={done}
      />
      <Dialog
        visible={asking?.what === 'forget'}
        danger
        title={t('remote:s23.forget.title', { tv: asking?.tv.name ?? '' })}
        body={t('remote:s23.forget.body')}
        confirmLabel={t('actions.forget')}
        onConfirm={() => {
          if (asking) void forgetRemote(asking.tv.id);
          done();
        }}
        onCancel={done}
      />
    </>
  );
}

function RemotesList({ connected, onMore }: { connected: boolean; onMore: (tv: RemoteLine) => void }) {
  const { lines, select } = useYourRemotes();
  const close = useCloseSheet();
  return (
    <>
      {lines.map((tv) => (
        <Row
          key={tv.id}
          testID={`remote-${tv.id}`}
          lead={<IconWell icon="tv" tone={tv.current ? 'accent' : 'plain'} />}
          title={tv.name}
          sub={tv.kind}
          a11yExtra={tv.current ? t(connected ? 'remote:s23.connected' : 'remote:s23.connecting') : undefined}
          onPress={() => close(() => select(tv.id))}
          right={
            <>
              {tv.current ? <Icon name="check" size={22} color="accent" width={2.25} /> : null}
              <MoreButton name={tv.name} onPress={() => close(() => onMore(tv))} />
            </>
          }
        />
      ))}
      <Row lead={<IconWell icon="plus" tone="accent" />} title={t('remote:s24.title')} action onPress={() => close(openAddTv)} />
    </>
  );
}

// ---------------------------------------------------------------- "Type on TV"

export function KeyboardSheet({ visible, onClose, tv }: SheetProps & { tv: string }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t('remote:s23.keyboard.title')}>
      <TypeOnTv tv={tv} />
    </Sheet>
  );
}
function TypeOnTv({ tv }: { tv: string }) {
  const s = useTypeOnTv(tv);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const send = () => {
    if (!s.send()) field.current?.focus();
  };
  return (
    <View style={styles.form}>
      <Txt color="ink2">{t('remote:s23.keyboard.body')}</Txt>
      <TextField ref={field} label={t('remote:s23.keyboard.label')} value={s.text} onChangeText={s.change} error={s.error} autoFocus importantForAutofill="no" returnKeyType="send" submitBehavior="submit" onSubmitEditing={send} />
      <Button full label={t('remote:s23.keyboard.send')} busy={s.busy} onPress={send} />
      <View style={styles.pair}>
        <Button kind="secondary" label={t('remote:s23.keyboard.delete')} onPress={s.deleteOne} style={styles.equal} />
        <Button kind="secondary" label={t('remote:s23.keyboard.enter')} onPress={s.enter} style={styles.equal} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- "Open an app"

export function AppsSheet({ visible, onClose, tv }: SheetProps & { tv: string }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t('remote:s23.apps.title')}>
      <Apps tv={tv} />
    </Sheet>
  );
}
/** Our own colours, never an app's logo. */
const TILES: readonly [bg: ColorName, fg: ColorName][] = [['accentSoft', 'accent'], ['warningSoft', 'warning'], ['errorSoft', 'error'], ['primary', 'onPrimary'], ['surface2', 'ink'], ['ink', 'onInk']];

function Apps({ tv }: { tv: string }) {
  const s = useTvApps(tv);
  const close = useCloseSheet();
  const { stacked } = useLayoutInfo();
  if (s.error)
    return (
      <View style={styles.form}>
        <Note tone="error" icon="warn" text={s.error} style={styles.flush} />
        <Button full label={t('actions.tryAgain')} onPress={s.reload} />
      </View>
    );
  if (!s.apps) return <Loading text={t('remote:s23.apps.loading')} />;
  return (
    <View style={styles.apps}>
      <Txt color="ink2" style={styles.note}>
        {s.note}
      </Txt>
      {s.apps.map((app) => (
        <AppTile key={app.id} app={app} opening={s.opening === app.id} width={stacked ? '50%' : '33.33%'} onPress={() => void s.open(app).then((opened) => opened && close())} />
      ))}
    </View>
  );
}
function AppTile({ app, opening, width, onPress }: { app: RemoteApp; opening: boolean; width: `${number}%`; onPress: () => void }) {
  const c = useColors();
  const [bg, fg] = TILES[appColour(app.name, TILES.length)]!;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={app.name} accessibilityState={{ busy: opening }} onPress={onPress} style={({ pressed }) => [styles.app, { width, opacity: pressed ? 0.6 : 1 }]}>
      <View style={[styles.tile, { backgroundColor: c[bg] }]}>
        {opening ? (
          <Spinner size={24} color={fg} />
        ) : (
          <Txt kind="titleLg" color={fg} heading={false}>
            {appLetter(app.name)}
          </Txt>
        )}
      </View>
      <Txt kind="caption" center lines={2}>
        {app.name}
      </Txt>
    </Pressable>
  );
}

// ---------------------------------------------------------------- "Channel number"

export function NumbersSheet({ visible, onClose, tv }: SheetProps & { tv: string }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={t('remote:s23.numbers.title')}>
      <Numbers tv={tv} />
    </Sheet>
  );
}
function Numbers({ tv }: { tv: string }) {
  const s = useChannelNumber(tv);
  const c = useColors();
  const digit = (d: number) => (
    <Pressable key={d} testID={`digit-${d}`} accessibilityRole="button" accessibilityLabel={String(d)} onPress={() => s.digit(d)} style={({ pressed }) => [styles.digit, { backgroundColor: pressed ? c.surface3 : c.surface2 }]}>
      <Txt kind="titleLg" heading={false}>
        {String(d)}
      </Txt>
    </Pressable>
  );
  return (
    <View style={styles.form}>
      <View accessible accessibilityLiveRegion="polite" accessibilityLabel={s.number ? [...s.number].join(' ') : t('remote:s23.numbers.title')} style={[styles.number, { borderColor: c.line }]}>
        <Txt kind="display" nums center heading={false}>
          {s.number || '–'}
        </Txt>
      </View>
      <View style={styles.digits}>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(digit)}
        <Button kind="text" label={t('remote:s23.keyboard.delete')} onPress={s.deleteOne} style={styles.cell} />
        {digit(0)}
        <Button label={t('remote:s23.keyboard.enter')} busy={s.sending} onPress={() => void s.enter()} style={styles.cell} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { paddingHorizontal: 24, gap: 14, paddingBottom: 8 },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  equal: { flexGrow: 1, flexBasis: 120 },
  flush: { marginHorizontal: 0 },
  note: { width: '100%', paddingHorizontal: 12, paddingBottom: 8 },
  apps: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, paddingBottom: 8 },
  app: { alignItems: 'center', gap: 6, padding: 8, minHeight: 104 },
  tile: { width: 64, height: 64, borderRadius: RADIUS.card, alignItems: 'center', justifyContent: 'center' },
  number: { borderWidth: 1.5, borderRadius: RADIUS.field, paddingVertical: 8 },
  digits: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  digit: { width: '31.5%', minHeight: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  cell: { width: '31.5%' },
});
