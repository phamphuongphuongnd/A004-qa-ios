/**
 * S-22 "Test my TV" (product.md §5): a photo, a short video and a sound are sent one by one, the person says what the TV
 * did, and the answers are kept for that TV (they outrank the format table, §3.4). Opened by S-10 "⋯" (no parameter: the
 * TV that is connected) and by Saved TVs (`?tv=<id>`: that TV, connected first when needed).
 */
import { useKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { db, deviceName, getDevice, removeRecent, saveTestResult, type TestResult } from '@/db';
import { t } from '@/i18n';
import { openWifiSettings } from '@/services/phoneSettings';
import { cast, useCast, type ConnectedTv } from '@/state';
import { Button, Dialog, Empty, Footer, formatDate, goBack, Icon, IconWell, Loading, Note, openTvPicker, RADIUS, Screen, Spinner, TopBar, Txt, useBackStep, useColors, useLayoutInfo, useTvPickerOpen } from '@/ui';

import { copy } from './clipboard';
import { TvDrawing } from './drawings';
import { SwitchDialog } from './Questions';
import { resultOf, resultText, stepsFor, type TestKind } from './testFlow';
import { loadTestMedia, type TestMedia } from './testMedia';
import { TestRun } from './testRun';

const KEY = { photo: 'photo', video: 'video', audio: 'sound' } as const;
const tile = (kind: TestKind) => t(`casting:s22.items.${KEY[kind]}`);

/** Before the test: which TV, is it connected, are the files there. */
type Gate = { at: 'wait' } | { at: 'choose' } | { at: 'switch'; tv: string } | { at: 'failed'; tv: string; noWifi: boolean } | { at: 'broken' } | { at: 'ready'; tv: ConnectedTv; media: TestMedia };

export function TestScreen() {
  const { tv: wanted } = useLocalSearchParams<{ tv?: string }>();
  const { gate, prepare } = useGate(wanted);
  if (gate.at === 'ready') return <Test key={gate.tv.deviceId} tv={gate.tv} media={gate.media} onReconnect={() => prepare(gate.tv.deviceId)} />;
  return (
    <Screen header={<TopBar icon="close" />} scroll narrow>
      {gate.at === 'failed' && gate.noWifi ? (
        <Empty icon="wifiOff" tone="warning" title={t('casting:s10.noWifi.title')} body={t('casting:s10.noWifi.body')}>
          <Button full label={t('actions.tryAgain')} onPress={() => prepare()} />
          <Button full kind="secondary" label={t('casting:s10.noWifi.action')} onPress={() => void openWifiSettings()} />
        </Empty>
      ) : gate.at === 'failed' ? (
        <Empty icon="warn" tone="error" title={t('casting:s10.failed.title', { tv: gate.tv })} body={t('casting:s10.failed.body')}>
          <Button full label={t('actions.tryAgain')} onPress={() => prepare()} />
        </Empty>
      ) : gate.at === 'broken' ? (
        <Empty icon="warn" tone="error" title={t('casting:s22.stopped')}>
          <Button full label={t('actions.tryAgain')} onPress={() => prepare()} />
        </Empty>
      ) : (
        <Loading />
      )}
      {gate.at === 'switch' ? <SwitchDialog tv={gate.tv} from={cast().getSnapshot().tv?.name ?? ''} onSwitch={() => prepare(undefined, true)} onCancel={goBack} /> : null}
    </Screen>
  );
}

function useGate(wanted: string | undefined) {
  const [gate, setGate] = useState<Gate>({ at: 'wait' });
  const visit = useRef(0);

  const go = async (id: string | undefined, confirmed: boolean) => {
    const mine = ++visit.current;
    const set = (g: Gate) => mine === visit.current && setGate(g);
    await Promise.resolve();
    if (mine !== visit.current) return;
    const row = id ? getDevice(db, id) : null;
    const here = cast().getSnapshot().tv;
    if (row && here?.deviceId !== row.id) {
      const result = await cast().connect(row.targets, { confirmed });
      if (result === 'confirmSwitch') return set({ at: 'switch', tv: deviceName(row) });
      if (result === 'failed') return set({ at: 'failed', tv: deviceName(row), noWifi: cast().getSnapshot().problem?.code === 'E-01' });
      if (result === 'cancelled') return mine === visit.current && goBack();
    } else if (!here) {
      if (mine === visit.current) openTvPicker();
      return set({ at: 'choose' });
    }
    const tv = cast().getSnapshot().tv;
    const media = await loadTestMedia().catch(() => null);
    set(tv && media ? { at: 'ready', tv, media } : { at: 'broken' });
  };
  const prepare = (id = wanted, confirmed = false) => {
    setGate({ at: 'wait' });
    void go(id, confirmed);
  };

  const first = useRef(go);
  useEffect(() => {
    const seen = visit;
    void first.current(wanted, false);
    return () => {
      seen.current++;
      // Told here already: S-10 does not say it again.
      const { problem, tv } = cast().getSnapshot();
      if (problem && !tv) void cast().stopCasting();
    };
  }, [wanted]);

  // No TV yet: S-10 is open over this page. A TV was chosen → on with the test; closed without one → back.
  const picker = useTvPickerOpen();
  const phase = useCast((s) => s.phase);
  const choosing = gate.at === 'choose';
  useEffect(() => {
    if (!choosing || picker) return;
    if (phase === 'connected') void first.current(undefined, false);
    else if (phase === 'disconnected') goBack();
  }, [choosing, picker, phase]);

  return { gate, prepare };
}

// ---------------------------------------------------------------- the test

function Test({ tv, media, onReconnect }: { tv: ConnectedTv; media: TestMedia; onReconnect: () => void }) {
  const [steps] = useState(() => stepsFor(tv.target.kind === 'airplay'));
  const [result, setResult] = useState<TestResult | null>(null);
  const [run] = useState(
    () =>
      new TestRun({
        cast: cast(),
        media,
        steps,
        forget: (key) => removeRecent(db, key),
        onDone: (answers) => {
          const r = resultOf(steps, answers, Date.now());
          saveTestResult(db, tv.deviceId, r);
          setResult(r);
        },
      }),
  );
  useEffect(() => () => run.dispose(), [run]);
  const state = useSyncExternalStore(run.subscribe, run.get);
  const [asking, setAsking] = useState(false);

  const running = state.at === 'sending' || state.at === 'asking';
  useBackStep(running, () => {
    run.stop();
    return true;
  });
  const start = () => {
    setAsking(false);
    setResult(null);
    if (cast().getSnapshot().phase === 'disconnected') onReconnect();
    else run.start();
  };
  // Asked when something plays; the test itself has already been taken off the TV.
  const begin = () => (cast().playingNow() ? setAsking(true) : start());

  return (
    <>
      {state.at === 'intro' ? (
        <IntroView tv={tv.name} steps={steps} onStart={begin} />
      ) : state.at === 'result' ? (
        <ResultView tv={tv.name} steps={steps} result={result} onDone={goBack} onAgain={begin} />
      ) : (
        <StepView kind={steps[state.n]!} n={state.n} total={steps.length} sending={state.at === 'sending'} onAnswer={(yes) => run.answer(yes)} onCancel={() => run.stop()} />
      )}
      {running ? <Awake /> : null}
      <Dialog visible={asking} title={t('casting:s22.replaceTitle')} body={t('casting:s22.replaceBody')} confirmLabel={t('casting:s22.start')} onConfirm={start} onCancel={() => setAsking(false)} />
    </>
  );
}

function Awake() {
  useKeepAwake('tvbeam-test');
  return null;
}

export function IntroView({ tv, steps, onStart }: { tv: string; steps: readonly TestKind[]; onStart: () => void }) {
  return (
    <Screen header={<TopBar icon="close" />} scroll narrow footer={<Footer><Button full label={t('casting:s22.start')} onPress={onStart} /></Footer>}>
      <View style={styles.drawing}>
        <TvDrawing width={232} />
      </View>
      <View style={styles.texts}>
        <Txt kind="display">{t('casting:s22.introTitle', { tv })}</Txt>
        <Txt kind="bodyLg" color="ink2">
          {t('casting:s22.introBody')}
        </Txt>
      </View>
      <View style={styles.tiles}>
        {steps.map((k) => (
          <Tile key={k} kind={k} />
        ))}
      </View>
    </Screen>
  );
}

export interface StepViewProps {
  kind: TestKind;
  n: number;
  total: number;
  sending: boolean;
  onAnswer: (yes: boolean) => void;
  onCancel: () => void;
}
export function StepView({ kind, n, total, sending, onAnswer, onCancel }: StepViewProps) {
  return (
    <Screen
      header={<Steps n={n} total={total} onCancel={onCancel} />}
      scroll
      narrow
      footer={
        sending ? undefined : (
          <Footer>
            <View style={styles.yesNo}>
              <Button size="lg" kind="secondary" icon="close" label={t('casting:s22.no')} onPress={() => onAnswer(false)} style={styles.half} />
              <Button size="lg" kind="secondary" icon="check" label={t('casting:s22.yes')} onPress={() => onAnswer(true)} style={styles.half} />
            </View>
          </Footer>
        )
      }
    >
      <View style={styles.drawing}>
        <TvDrawing width={260} icon={kind === 'audio' ? 'volume' : undefined} />
      </View>
      {sending ? (
        <View accessible accessibilityLiveRegion="polite" accessibilityLabel={t('casting:s22.sending')} style={styles.ask}>
          <Spinner size={28} />
          <Txt kind="bodyLg" color="ink2" center>
            {t('casting:s22.sending')}
          </Txt>
        </View>
      ) : (
        <View style={styles.ask}>
          <Txt kind="question" center accessibilityLiveRegion="polite">
            {t(`casting:s22.questions.${KEY[kind]}`)}
          </Txt>
          <View style={styles.look}>
            <Icon name="eye" size={18} color="ink2" />
            <Txt color="ink2" style={styles.shrink}>
              {t('casting:s22.look')}
            </Txt>
          </View>
        </View>
      )}
    </Screen>
  );
}

function Steps({ n, total, onCancel }: { n: number; total: number; onCancel: () => void }) {
  const c = useColors();
  const { stacked } = useLayoutInfo();
  return (
    <View>
      <View style={[styles.stepsRow, stacked && styles.stepsStacked]}>
        <Button kind="text" label={t('actions.cancel')} onPress={onCancel} />
        <Txt kind="label" color="ink2" accessibilityLiveRegion="polite">
          {t('casting:s22.step', { n: n + 1, total })}
        </Txt>
        <View style={styles.stepsSpacer} />
      </View>
      <View style={styles.bars} accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: total, now: n + 1 }} accessibilityLabel={t('casting:s22.step', { n: n + 1, total })}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={[styles.bar, { backgroundColor: i <= n ? c.accent : c.track }]} />
        ))}
      </View>
    </View>
  );
}

const ICON = { photo: 'image', video: 'film', audio: 'volume' } as const;
function Tile({ kind }: { kind: TestKind }) {
  const c = useColors();
  return (
    <View style={styles.tile}>
      <View style={[styles.tileIcon, { backgroundColor: c.surface, borderColor: c.line }]}>
        <Icon name={ICON[kind]} size={24} color="accent" />
      </View>
      <Txt kind="caption" weight={600} center>
        {tile(kind)}
      </Txt>
    </View>
  );
}

// ---------------------------------------------------------------- result

/** `result` null = stopped on the way: nothing is kept, and nothing is said about this TV. */
export function ResultView({ tv, steps, result, onDone, onAgain }: { tv: string; steps: readonly TestKind[]; result: TestResult | null; onDone: () => void; onAgain: () => void }) {
  const c = useColors();
  const date = result ? formatDate(result.at) : '';
  const failed = result ? steps.filter((k) => !result[k]) : [];
  const verdict = (k: TestKind) => (result?.[k] ? t('casting:s22.works') : t('casting:s22.fails'));
  const copyAll = () => result && copy(resultText(tv, t('casting:s22.tested', { date }), steps.map((k) => `${tile(k)}: ${verdict(k)}`)));
  return (
    <Screen
      header={<TopBar icon="close" onBack={onDone} right={result ? <Button kind="text" size="sm" icon="copy" label={t('casting:s22.copy')} onPress={copyAll} /> : null} />}
      scroll
      narrow
      footer={
        <Footer>
          <Button full label={t('actions.done')} onPress={onDone} />
          <Button full kind="text" label={t('casting:s22.again')} onPress={onAgain} />
        </Footer>
      }
    >
      <View style={styles.resultHead}>
        <Txt kind="display">{tv}</Txt>
        {result ? (
          <Txt kind="caption" color="ink2">
            {t('casting:s22.tested', { date })}
          </Txt>
        ) : null}
      </View>
      {result ? (
        <View style={[styles.results, { backgroundColor: c.surface, borderColor: c.line }]}>
          {steps.map((k, i) => (
            <View key={k} accessible accessibilityLabel={`${tile(k)}, ${verdict(k)}`} style={[styles.resultRow, i > 0 && { borderTopWidth: 1, borderTopColor: c.line }]}>
              <IconWell icon={result[k] ? 'check' : 'close'} size={32} tone={result[k] ? 'accent' : 'error'} />
              <Txt weight={600} style={styles.grow}>
                {tile(k)}
              </Txt>
              <Txt kind="label" color={result[k] ? 'accent' : 'error'} style={styles.shrink}>
                {verdict(k)}
              </Txt>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.notes}>
        {!result ? <Note tone="warning" icon="warn" text={t('casting:s22.stopped')} live style={styles.flat} /> : null}
        {result && !failed.length && steps.length === 3 ? <Note tone="success" icon="ok" text={t('casting:s22.allWork')} style={styles.flat} /> : null}
        {failed.map((k) => (
          <Note key={k} tone="error" icon="warn" text={t(`casting:s22.failed.${KEY[k]}`)} style={styles.flat} />
        ))}
        {result ? <Note icon="bulb" text={t('casting:s22.tip')} style={styles.flat} /> : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  drawing: { paddingTop: 24 },
  grow: { flex: 1, minWidth: 0 },
  flat: { marginHorizontal: 0 },
  shrink: { flexShrink: 1 },
  texts: { gap: 8, paddingHorizontal: 24, paddingTop: 12 },
  tiles: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 24, paddingTop: 24, paddingHorizontal: 24 },
  tile: { alignItems: 'center', gap: 8, minWidth: 72 },
  tileIcon: { width: 56, height: 56, borderRadius: RADIUS.card, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  ask: { paddingHorizontal: 24, paddingTop: 28, gap: 16, alignItems: 'center' },
  look: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  yesNo: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  stepsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8 },
  stepsStacked: { flexWrap: 'wrap' },
  stepsSpacer: { width: 64 },
  bars: { flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
  bar: { flex: 1, height: 4, borderRadius: 2 },
  resultHead: { paddingHorizontal: 24, paddingTop: 4, gap: 2 },
  results: { marginHorizontal: 16, marginTop: 16, borderRadius: RADIUS.card, borderWidth: 1, overflow: 'hidden' },
  resultRow: { paddingHorizontal: 16, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 },
  notes: { gap: 12, paddingHorizontal: 16, paddingTop: 16 },
});
