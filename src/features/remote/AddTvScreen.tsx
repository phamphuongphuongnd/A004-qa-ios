/** S-24 Add TV and pairing: list → address → pairing. What it does: pairing.ts. */
import { useLocalSearchParams } from 'expo-router';
import { useRef, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { t } from '@/i18n';
import { openAppSettings, openWifiSettings } from '@/services/phoneSettings';
import { Button, Empty, FieldError, IconButton, IconWell, Loading, Row, Screen, Spinner, TextField, TopBar, Txt, useColors, Chip, Group, SectionTitle, SHADOW, Footer } from '@/ui';
import { IS_ANDROID } from '@/ui/platform';

import { useAddTv, useCodeBoxes, useSecondsLeft, type PairingView } from './pairing';

type Add = ReturnType<typeof useAddTv>;

export function AddTvScreen() {
  const { tv } = useLocalSearchParams<{ tv?: string }>();
  const add = useAddTv(tv);
  const header = <TopBar title={t('remote:s24.title')} onBack={add.back} />;
  if (add.step === 'ip') return <IpStep add={add} header={header} />;
  if (add.step === 'pair') return <PairStep add={add} header={header} />;
  return <ListStep add={add} header={header} />;
}

function ListStep({ add, header }: { add: Add; header: ReactNode }) {
  const { list } = add;
  const found = (
    <>
      <SectionTitle
        title={t('casting:s10.found')}
        right={
          list.running ? (
            <View style={styles.turning}>
              <Spinner size={20} label={t('casting:s10.looking')} />
            </View>
          ) : (
            <IconButton icon="refresh" size={20} label={t('actions.searchAgain')} onPress={list.refresh} />
          )
        }
      />
      {list.view === 'found' ? (
        <Group inset={78}>
          {list.found.map((f) => (
            <Row key={f.key} testID={`found-${f.key}`} lead={<IconWell icon="tv" />} title={f.name} sub={f.kind} chevron onPress={() => list.pick(f.device)} />
          ))}
        </Group>
      ) : null}
    </>
  );
  let top: ReactNode = found;
  if (list.view === 'noWifi')
    top = (
      <Empty icon="wifiOff" tone="warning" title={t('casting:s10.noWifi.title')} body={t('casting:s10.noWifi.body')}>
        <Button full label={t('casting:s10.noWifi.action')} onPress={() => void openWifiSettings()} />
      </Empty>
    );
  else if (list.view === 'notAllowed')
    top = (
      <Empty icon="wifiOff" tone="warning" title={t('casting:s10.localNetwork.title')} body={t('casting:s10.localNetwork.body')}>
        <Button full label={t('actions.openSettings')} onPress={() => void openAppSettings()} />
      </Empty>
    );
  else if (list.view === 'looking')
    top = (
      <>
        {found}
        <Loading text={t('casting:s10.looking')} />
      </>
    );
  else if (list.view === 'none')
    top = (
      <>
        {found}
        <Empty icon="tv" title={t('casting:s10.none.title')} body={t('remote:s24.noneBody')} />
      </>
    );
  return (
    <Screen scroll narrow header={header} testID="add-list">
      {top}
      <View style={styles.pick}>
        <Txt weight={600}>{t('casting:s10.dontSee.title')}</Txt>
        <Txt color="ink2">{t('remote:s24.pickBrand')}</Txt>
        <View style={styles.chips}>
          {list.brands.map((b) => (
            <Chip key={b.brand} role="button" label={b.name} selected={false} onPress={() => list.pickBrand(b.brand)} testID={`brand-${b.brand}`} />
          ))}
        </View>
      </View>
    </Screen>
  );
}

function IpStep({ add, header }: { add: Add; header: ReactNode }) {
  const { ip } = add;
  return (
    <Screen
      scroll
      narrow
      header={header}
      footer={
        <Footer>
          <Button full label={t('remote:s24.title')} busy={ip.looking} onPress={() => void ip.submit()} />
        </Footer>
      }
    >
      <View style={styles.body}>
        <Txt kind="titleLg">{t('remote:s24.ipTitle')}</Txt>
        <Txt color="ink2">{t('casting:s10.ip.body')}</Txt>
        <TextField
          {...ip.field}
          label={t('casting:s10.ip.label')}
          placeholder={t('casting:s10.ip.hint')}
          value={ip.value}
          onChangeText={ip.change}
          // iPhone's number pad writes "," in many countries.
          keyboardType={IS_ANDROID ? 'numeric' : 'numbers-and-punctuation'}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => void ip.submit()}
        />
      </View>
    </Screen>
  );
}

function PairStep({ add, header }: { add: Add; header: ReactNode }) {
  const { view, name, tryAgain } = add.pair;
  const title = t('remote:s24.pairTitle', { tv: name });
  if (view.step === 'code') return <CodeStep view={view} header={header} />;
  if (view.step === 'failed')
    return (
      <Screen scroll narrow header={header} footer={<Footer><Button full label={t('actions.tryAgain')} onPress={tryAgain} /></Footer>}>
        <Empty icon="tv" tone="error" title={view.title} body={view.body} />
      </Screen>
    );
  return (
    <Screen scroll narrow header={header} footer={<Footer><Button full kind="text" label={t('actions.cancel')} onPress={add.back} /></Footer>}>
      <View style={styles.center}>
        <Txt kind="titleLg" center>
          {title}
        </Txt>
        {view.step === 'allow' ? <Allow endsAt={view.endsAt} /> : (
          <View style={styles.row}>
            <Spinner size={22} />
            <Txt color="ink2">{t('remote:s23.connecting')}</Txt>
          </View>
        )}
      </View>
    </Screen>
  );
}

/** Only this part counts the seconds. */
function Allow({ endsAt }: { endsAt: number }) {
  const c = useColors();
  const left = useSecondsLeft(endsAt);
  return (
    <>
      <TvArt>
        {(['artAllow', 'artDeny'] as const).map((word) => (
          <View key={word} style={[styles.answer, { backgroundColor: word === 'artAllow' ? c.accentOnDark : c.playerTrack }]}>
            <Txt kind="micro" maxFontSizeMultiplier={1.3} color={word === 'artAllow' ? 'player' : 'onPlayer'}>
              {t(`remote:s24.allow.${word}`)}
            </Txt>
          </View>
        ))}
      </TvArt>
      <Txt kind="bodyLg" color="ink2" center>{t('remote:s24.allow.body')}</Txt>
      <Txt kind="label" nums center accessibilityLiveRegion="polite">{t('remote:s24.allow.waiting', { seconds: left })}</Txt>
    </>
  );
}

/** Only drawn: a picture of the TV with six marks, not a code of anyone's TV. */
const SAMPLE_CODE = 'K7M2Q9';

/** The TV beside the phone: what to look for on it. `screen` = a coloured picture inside the dark frame. */
function TvArt({ children, screen }: { children: ReactNode; screen?: string }) {
  const c = useColors();
  return (
    <View style={styles.art} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <View style={[styles.tv, { backgroundColor: c.player, boxShadow: SHADOW.card }, screen ? styles.framed : null]}>
        {screen ? <View style={[styles.picture, { backgroundColor: screen }]}>{children}</View> : children}
      </View>
      <View style={[styles.stand, { backgroundColor: c.grab }]} />
    </View>
  );
}

function CodeStep({ view, header }: { view: Extract<PairingView, { step: 'code' }>; header: ReactNode }) {
  const c = useColors();
  const code = useCodeBoxes(view);
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const go = () => {
    if (!code.submit()) field.current?.focus();
  };
  const red = !!code.error || code.incomplete;
  return (
    <Screen scroll narrow header={header} footer={<Footer><Button full label={t('remote:s24.pair')} busy={view.checking} onPress={go} /></Footer>}>
      <View style={styles.body}>
        {/* Letters and numbers (Android TV): the TV shows them on a green picture, as in S-24. Digits only: four dots. */}
        {view.digitsOnly ? (
          <TvArt>
            {code.boxes.map((_, i) => (
              <View key={i} style={[styles.dot, { backgroundColor: c.onPlayer }]} />
            ))}
          </TvArt>
        ) : (
          <TvArt screen={c.accent}>
            <Txt kind="titleLg" heading={false} style={[styles.sample, { color: c.onPlayer }]}>
              {SAMPLE_CODE}
            </Txt>
          </TvArt>
        )}
        <Txt kind="display" style={styles.codeTitle}>
          {t('remote:s24.code.title')}
        </Txt>
        <Txt color={code.incomplete ? 'error' : 'ink2'} accessibilityLiveRegion="polite">{code.hint}</Txt>
        <View style={styles.boxes}>
          {code.boxes.map((ch, i) => (
            <View
              key={i}
              testID={`code-box-${i}`}
              accessible={false}
              importantForAccessibility="no"
              style={[styles.codeBox, { backgroundColor: c.surface, borderColor: red ? c.error : i === code.next ? c.accent : c.line }]}
            >
              <Txt kind="titleLg" heading={false} center>{ch}</Txt>
            </View>
          ))}
          {/* One field over all of them: paste, Delete and the keyboard just work. */}
          <TextInput
            ref={field}
            testID="code-field"
            accessibilityLabel={t('remote:s24.code.title')}
            value={code.value}
            onChangeText={code.change}
            autoFocus
            autoCapitalize="characters"
            autoCorrect={false}
            keyboardType={view.digitsOnly ? 'number-pad' : 'default'}
            maxLength={view.length * 2}
            returnKeyType="done"
            onSubmitEditing={go}
            caretHidden
            style={styles.field}
          />
        </View>
        {code.error ? <FieldError text={code.error} /> : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pick: { paddingHorizontal: 20, paddingTop: 26, gap: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 8 },
  body: { paddingHorizontal: 24, paddingTop: 16, gap: 8 },
  center: { alignItems: 'center', paddingHorizontal: 24, paddingTop: 24, gap: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  turning: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  art: { alignSelf: 'center', alignItems: 'center', paddingVertical: 8 },
  tv: { width: 220, height: 132, borderRadius: 12, flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
  stand: { width: 70, height: 10, borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
  answer: { borderRadius: 14, paddingHorizontal: 14, paddingVertical: 6 },
  dot: { width: 14, height: 14, borderRadius: 7 },
  framed: { padding: 7 },
  picture: { flex: 1, alignSelf: 'stretch', borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  sample: { letterSpacing: 6, fontWeight: '800' },
  codeTitle: { marginTop: 12 },
  boxes: { flexDirection: 'row', justifyContent: 'center', gap: 8, paddingTop: 20 },
  // Six of them on 320 dp: they get narrower, never a second line.
  codeBox: { flexBasis: 44, flexShrink: 1, minWidth: 0, minHeight: 56, borderRadius: 12, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  // Android draws the letters all the same, faintly beside the boxes: too small to be seen.
  field: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0.02, color: 'transparent', fontSize: 1 },
});

