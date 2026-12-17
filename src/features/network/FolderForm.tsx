/** S-09 Add / edit a network folder (Android). Nothing is saved before the server has let us in. */
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { StyleSheet } from 'react-native';

import { addNetworkFolder, checkNetworkFolder, db, deleteNetworkFolder, getNetworkFolder, updateNetworkFolder, type NetworkFolderRow } from '@/db';
import { t } from '@/i18n';
import { SourceError } from '@/net/sourceError';
import { parseSmbAddress, smb } from '@/sources/smb';
import { Button, DiscardDialog, Footer, goBack, Note, Screen, SwitchRow, TextField, TopBar, useDiscardGuard, useFormCheck } from '@/ui';

import { networkFolderChanged } from './folderList';
import { RemoveFolder } from './NetworkPane';

type Field = 'host' | 'share' | 'user' | 'password' | 'name';
const ORDER: readonly Field[] = ['host', 'share', 'user', 'password', 'name'];
const BLANK = { host: '', share: '', user: '', password: '', name: '', guest: false };
type Values = typeof BLANK;

const valuesOf = (row: NetworkFolderRow | null): Values =>
  // The password is not shown again: left empty, the saved one stays.
  row ? { host: row.host, share: [row.share, row.path].filter(Boolean).join('/'), user: row.userName ?? '', password: '', name: row.name, guest: row.userName === null } : BLANK;

function whyNot(e: unknown): string {
  const code = e instanceof SourceError ? e.code : 'unknown';
  if (code === 'signIn') return t('library:s09.errSignIn');
  if (code === 'noAccess') return t('library:s09.errAccess');
  if (code === 'shareMissing' || code === 'notFound') return t('library:s09.errShareMissing');
  // Anything else is not the server's doing, or nobody knows: no advice that leads nowhere.
  return t(code === 'unreachable' ? 'library:s09.errUnreachable' : 'crash.title');
}

function makeInputs() {
  const all = new Map<Field, { focus(): void } | null>();
  return { keep: (name: Field, input: { focus(): void } | null) => void all.set(name, input), focus: (name: Field) => all.get(name)?.focus() };
}

export function FolderForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [row] = useState(() => (id ? getNetworkFolder(db, id) : null));
  const [start] = useState(() => valuesOf(row));
  const [values, setValues] = useState(start);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [done, setDone] = useState(false);
  const dirty = (Object.keys(start) as (keyof Values)[]).some((k) => values[k] !== start[k]);
  const guard = useDiscardGuard(dirty, done);
  // Leaves one step later: the guard must be off by then.
  useEffect(() => {
    if (done) goBack();
  }, [done]);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  const read = () => checkNetworkFolder({ host: values.host, share: values.share, userName: values.guest ? null : values.user, name: values.name });
  const form = useFormCheck<Field>(ORDER, () => {
    const r = read();
    const noHost = r.ok ? !parseSmbAddress(r.value.host) : r.missing.includes('host');
    return {
      host: noHost ? t('library:s09.errServer') : null,
      share: !r.ok && r.missing.includes('share') ? t('library:s09.errShare') : null,
    };
  });
  const change = <K extends keyof Values>(name: K, value: Values[K]) => {
    setValues((v) => ({ ...v, [name]: value }));
    setProblem(null);
    if (name !== 'guest') form.changed(name as Field);
  };

  const save = async () => {
    if (busy || !form.submit()) return;
    const r = read();
    if (!r.ok) return;
    setProblem(null);
    setBusy(true);
    try {
      const kept = !!row && !values.password && r.value.userName !== null;
      const password = r.value.userName === null ? '' : kept ? await smb.savedPassword(row.id) : values.password;
      await smb.check(r.value, password);
      // "Discard" while it was connecting: nothing is saved.
      if (!here.current) return;
      if (row) {
        updateNetworkFolder(db, row.id, r.value);
        await smb.savePassword(row.id, password);
        networkFolderChanged(row.id);
      } else {
        const added = addNetworkFolder(db, r.value, Date.now());
        try {
          await smb.savePassword(added, password);
        } catch (e) {
          // Without its password the row would never open.
          deleteNetworkFolder(db, added);
          throw e;
        }
      }
      setDone(true);
    } catch (e) {
      if (!here.current) return;
      setProblem(whyNot(e));
      setBusy(false);
    }
  };

  // "Next" on the keyboard goes to the field below.
  const [inputs] = useState(makeInputs);
  const shown = values.guest ? ORDER.filter((f) => f !== 'user' && f !== 'password') : ORDER;
  const field = (name: Field): Pick<ComponentProps<typeof TextField>, 'ref' | 'error' | 'value' | 'onChangeText' | 'disabled' | 'returnKeyType' | 'submitBehavior' | 'onSubmitEditing' | 'style' | 'testID'> => {
    const { error, ref } = form.field(name);
    const next = shown[shown.indexOf(name) + 1];
    return {
      testID: name,
      error,
      ref: (input) => {
        ref(input);
        inputs.keep(name, input);
      },
      value: values[name],
      onChangeText: (v) => change(name, v),
      disabled: busy,
      returnKeyType: next ? 'next' : 'done',
      submitBehavior: next ? 'submit' : 'blurAndSubmit',
      onSubmitEditing: () => next && inputs.focus(next),
      style: styles.field,
    };
  };
  const plain = { autoCapitalize: 'none', autoCorrect: false, spellCheck: false, importantForAutofill: 'no' } as const;

  return (
    <Screen
      scroll
      narrow
      testID="network-folder-form"
      header={<TopBar title={t(row ? 'library:s09.editTitle' : 'library:s09.title')} />}
      footer={
        <Footer line>
          {problem ? <Note tone="error" icon="warn" text={problem} live style={styles.problem} /> : null}
          <Button full busy={busy} label={t(busy ? 'library:s09.connecting' : 'actions.save')} onPress={() => void save()} />
        </Footer>
      }
      contentStyle={styles.content}
    >
      <TextField label={t('library:s09.server')} placeholder={t('library:s09.serverHint')} keyboardType="url" autoFocus={!row} {...plain} {...field('host')} />
      <TextField label={t('library:s09.share')} placeholder={t('library:s09.shareHint')} {...plain} {...field('share')} />
      <SwitchRow title={t('library:s09.guest')} value={values.guest} onChange={(v) => change('guest', v)} disabled={busy} style={styles.guest} />
      {values.guest ? null : (
        <>
          <TextField label={t('library:s09.user')} {...plain} {...field('user')} />
          <TextField label={t('library:s09.password')} secure placeholder={row && row.userName !== null ? '••••••••' : undefined} {...plain} {...field('password')} />
        </>
      )}
      <TextField label={t('library:s09.name')} placeholder={t('library:s09.nameHint')} {...field('name')} />
      {row ? (
        <>
          <Button kind="danger" label={t('library:s09.remove')} disabled={busy} onPress={() => setRemoving(true)} style={styles.remove} />
          <RemoveFolder folder={row} visible={removing} onClose={() => setRemoving(false)} onRemoved={() => setDone(true)} />
        </>
      ) : null}
      <DiscardDialog {...guard} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: 10 },
  field: { marginHorizontal: 20, marginBottom: 16 },
  guest: { paddingHorizontal: 20, marginBottom: 12 },
  remove: { alignSelf: 'center' },
  problem: { marginHorizontal: 0, marginBottom: 8 },
});
