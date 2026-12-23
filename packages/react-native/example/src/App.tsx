import { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  createNerRunner,
  isNitroAvailable,
  type NativeInferResult,
  type NativeNeuralPrediction,
  type NativeTokenInput,
} from '@datacomvn/tiny-aero-ner';
import { processString as legacyProcessString } from '../../../../baseline/legacy-runner.ts';
import { parsePassengers as parsePassengersHybrid } from '../../../../src/hybrid.ts';
import type { NeuralPrediction } from '../../../../src/neural/model.ts';
import type { NeuralBioLabel } from '../../../../src/neural/types.ts';
import type { Token } from '../../../../src/tokenize.ts';
import type { ParseResult } from '../../../../src/types.ts';
import { AiInfoTab } from './demo/components/AiInfoTab.tsx';
import { CompareView } from './demo/components/CompareView.tsx';
import { PassengerCard } from './demo/components/PassengerCard.tsx';
import {
  formatDocType,
  formatGender,
  UNASSIGNED_KIND_LABELS,
} from './demo/labels.ts';
import {
  DEFAULT_FLIGHT_DATE,
  DEFAULT_TODAY,
  DEMO_PRESETS,
} from './demo/presets.ts';

type MainTab = 'demo' | 'info';
type EngineMode = 'compare' | 'neural' | 'hybrid' | 'legacy';
type NeuralBackend = 'Nitro C++' | 'PureTS';

const nitroRunner = createNerRunner();
const nitroInfo = nitroRunner.getEngineInfo();
const nitroLinked = isNitroAvailable() && nitroInfo.kernelStatus === 'ready';

// Lazy-load the 133 KB INT8 neural runtime ONLY when the user selects `neural` or `compare`.
let lazyNeuralMod: typeof import('../../../../src/neural/decode.ts') | null =
  null;
let lazyOpsMod: typeof import('../../../../src/neural/ops.ts') | null = null;
let lazyWeightsMod:
  typeof import('../../../../src/neural/weights.generated.ts') | null = null;
let nitroLoadAttempted = false;
let nitroModelReady = false;

function ensureNitroModelLoaded(): boolean {
  if (!nitroLinked) return false;
  if (nitroModelReady || nitroRunner.isModelLoaded()) {
    nitroModelReady = true;
    return true;
  }
  if (nitroLoadAttempted) return false;
  nitroLoadAttempted = true;
  try {
    if (!lazyOpsMod) {
      lazyOpsMod =
        require('../../../../src/neural/ops.ts') as typeof import('../../../../src/neural/ops.ts');
    }
    if (!lazyWeightsMod) {
      lazyWeightsMod =
        require('../../../../src/neural/weights.generated.ts') as typeof import('../../../../src/neural/weights.generated.ts');
    }
    const bytes = lazyOpsMod.base64ToUint8Array(
      lazyWeightsMod.NEURAL_WEIGHTS_BASE64
    );
    const ab = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    nitroModelReady = nitroRunner.loadModel(ab);
  } catch {
    nitroModelReady = false;
  }
  return nitroModelReady;
}

function toNativeTokens(tokens: readonly Token[]): NativeTokenInput[] {
  return tokens.map((t) => ({
    clean: t.clean,
    kind: t.kind,
    casing: t.casing,
    lineIdx: t.lineIdx,
    tabColIdx: t.tabColIdx,
    spaceBefore: t.spaceBefore,
    spaceAfter: t.spaceAfter,
    start: t.start,
    end: t.end,
  }));
}

function fromNativePrediction(raw: NativeNeuralPrediction): NeuralPrediction {
  return {
    bioIds: [...raw.bioIds],
    bioLabels: raw.bioLabels as NeuralBioLabel[],
    marginals: [...raw.marginals],
    spans: raw.spans.map((s) => ({
      label: s.label,
      tStart: s.tStart,
      tEnd: s.tEnd,
      confidence: s.confidence,
    })),
    titleAttrs: raw.titleAttrs.map((a) => ({
      gender: a.gender,
      genderConf: a.genderConf,
      type: a.type,
      typeConf: a.typeConf,
    })),
    links: raw.links.map((lk) => ({
      attrSpan: {
        label: lk.attrSpan.label,
        tStart: lk.attrSpan.tStart,
        tEnd: lk.attrSpan.tEnd,
        confidence: lk.attrSpan.confidence,
      },
      attrKind: lk.attrKind,
      targetNameIdx: lk.targetNameIdx,
      conf: lk.conf,
      probs: new Float32Array(lk.probs),
    })),
  };
}

function runNeuralLazy(text: string): {
  res: ParseResult;
  rawBytes: number;
  backend: NeuralBackend;
  nativeMs?: number;
} {
  if (!lazyNeuralMod) {
    lazyNeuralMod =
      require('../../../../src/neural/decode.ts') as typeof import('../../../../src/neural/decode.ts');
  }
  if (!lazyWeightsMod) {
    lazyWeightsMod =
      require('../../../../src/neural/weights.generated.ts') as typeof import('../../../../src/neural/weights.generated.ts');
  }
  const rawBytes = lazyWeightsMod.NEURAL_MODEL_META.rawBytes;

  if (ensureNitroModelLoaded()) {
    try {
      let totalNativeMs = 0;
      const res = lazyNeuralMod.parsePassengersNeuralWithPredictor(
        text,
        (tokens) => {
          const payload = JSON.stringify({ tokens: toNativeTokens(tokens) });
          const rawJson = nitroRunner.inferJson(payload);
          const parsed = JSON.parse(rawJson) as NativeInferResult;
          if ('error' in parsed) {
            throw new Error(parsed.error);
          }
          totalNativeMs += parsed.inferenceMs;
          return fromNativePrediction(parsed);
        },
        {
          flightDate: DEFAULT_FLIGHT_DATE,
          today: DEFAULT_TODAY,
        }
      );
      return {
        res,
        rawBytes,
        backend: 'Nitro C++',
        nativeMs: totalNativeMs,
      };
    } catch {
      // Fall back cleanly to PureTS if Nitro fails at runtime
    }
  }

  return {
    res: lazyNeuralMod.parsePassengersNeural(text, {
      flightDate: DEFAULT_FLIGHT_DATE,
      today: DEFAULT_TODAY,
    }),
    rawBytes,
    backend: 'PureTS',
  };
}

function foldLegacyInput(raw: string): string {
  return raw
    .trim()
    .toLocaleLowerCase()
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function nowMs(): number {
  return typeof performance !== 'undefined' && performance.now
    ? performance.now()
    : Date.now();
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  );
}

function AppContent() {
  const [tab, setTab] = useState<MainTab>('demo');
  const [mode, setMode] = useState<EngineMode>('hybrid');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    DEMO_PRESETS[1].id
  );
  const [text, setText] = useState<string>(DEMO_PRESETS[1].text);
  const [debouncedText, setDebouncedText] = useState<string>(
    DEMO_PRESETS[1].text
  );
  const scrollRef = useRef<ScrollView>(null);

  const handleTabChange = (nextTab: MainTab) => {
    setTab(nextTab);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  useEffect(() => {
    const id = setTimeout(() => setDebouncedText(text), 150);
    return () => clearTimeout(id);
  }, [text]);

  const activeLegacy = useMemo(() => {
    if (mode !== 'legacy' && mode !== 'compare') return null;
    const t0 = nowMs();
    const items = legacyProcessString(foldLegacyInput(text));
    return { items, ms: Math.max(0.01, nowMs() - t0) };
  }, [text, mode]);

  const activeHybrid = useMemo(() => {
    if (mode !== 'hybrid' && mode !== 'compare') return null;
    const t1 = nowMs();
    const res = parsePassengersHybrid(text, {
      flightDate: DEFAULT_FLIGHT_DATE,
      today: DEFAULT_TODAY,
    });
    return { res, ms: Math.max(0.01, nowMs() - t1) };
  }, [text, mode]);

  const activeNeural = useMemo(() => {
    if (mode !== 'neural' && mode !== 'compare') return null;
    const t2 = nowMs();
    const { res, rawBytes, backend, nativeMs } = runNeuralLazy(debouncedText);
    return {
      res,
      ms: Math.max(0.01, nowMs() - t2),
      rawBytes,
      backend,
      nativeMs,
    };
  }, [debouncedText, mode]);

  const activeV2 = mode === 'hybrid' ? activeHybrid : activeNeural;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.flex}>
            <Text style={styles.appTitle}>Tiny Aero NER</Text>
            <Text style={styles.appSubtitle}>
              Offline · Neural ~133 KB INT8 · Engine:{' '}
              {nitroLinked ? 'Nitro C++ (ready)' : 'PureTS fallback'}
            </Text>
          </View>
          <View style={styles.topTabs}>
            <Pressable
              onPress={() => handleTabChange('demo')}
              style={[styles.topTab, tab === 'demo' && styles.topTabActive]}
            >
              <Text
                style={[
                  styles.topTabText,
                  tab === 'demo' && styles.topTabTextActive,
                ]}
              >
                Thử nghiệm
              </Text>
            </Pressable>
            <Pressable
              onPress={() => handleTabChange('info')}
              style={[styles.topTab, tab === 'info' && styles.topTabActive]}
            >
              <Text
                style={[
                  styles.topTabText,
                  tab === 'info' && styles.topTabTextActive,
                ]}
              >
                AI & Đo đạc
              </Text>
            </Pressable>
          </View>
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {tab === 'info' ? (
            <AiInfoTab />
          ) : (
            <>
              {/* Presets */}
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Mẫu thử nhanh</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.presetRow}
                >
                  {DEMO_PRESETS.map((p) => {
                    const active = selectedPresetId === p.id;
                    return (
                      <Pressable
                        key={p.id}
                        onPress={() => {
                          setSelectedPresetId(p.id);
                          setText(p.text);
                        }}
                        style={[
                          styles.presetChip,
                          active && styles.presetChipActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.presetTag,
                            active && styles.presetTagActive,
                          ]}
                        >
                          {p.tag}
                        </Text>
                        <Text
                          style={[
                            styles.presetLabel,
                            active && styles.presetLabelActive,
                          ]}
                        >
                          {p.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>

              {/* Input Box */}
              <View style={styles.inputCard}>
                <View style={styles.inputHeader}>
                  <Text style={styles.sectionLabel}>
                    Dán tin nhắn hành khách
                  </Text>
                  <Pressable
                    onPress={() => {
                      setSelectedPresetId('');
                      setText('');
                    }}
                  >
                    <Text style={styles.clearBtn}>Xoá</Text>
                  </Pressable>
                </View>
                <TextInput
                  multiline
                  value={text}
                  onChangeText={(val) => {
                    setSelectedPresetId('');
                    setText(val);
                  }}
                  placeholder="Ví dụ: Anh Nguyễn Văn An, sinh 15/03/1995, CCCD 001095123456..."
                  placeholderTextColor="#98A2B3"
                  style={styles.textInput}
                  textAlignVertical="top"
                />
                <Text style={styles.refDateHint}>
                  Giả lập ngày bay: {DEFAULT_FLIGHT_DATE} · Hôm nay:{' '}
                  {DEFAULT_TODAY}
                </Text>
              </View>

              {/* Engine Switcher */}
              <View style={styles.modeBar}>
                {(
                  [
                    ['hybrid', 'Rule v0.5'],
                    ['neural', 'Neural AI'],
                    ['legacy', 'Legacy cũ'],
                    ['compare', 'So sánh'],
                  ] as const
                ).map(([key, label]) => {
                  const active = mode === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setMode(key)}
                      style={[styles.modeBtn, active && styles.modeBtnActive]}
                    >
                      <Text
                        style={[
                          styles.modeBtnText,
                          active && styles.modeBtnTextActive,
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Results */}
              {mode === 'compare' &&
              activeLegacy &&
              activeHybrid &&
              activeNeural ? (
                <CompareView
                  legacy={activeLegacy}
                  hybrid={activeHybrid}
                  neural={activeNeural}
                />
              ) : mode === 'legacy' && activeLegacy ? (
                <View style={styles.resultsWrap}>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryText}>
                      Legacy cũ: {activeLegacy.items.length} khách
                    </Text>
                    <Text style={styles.latencyBadge}>
                      {activeLegacy.ms.toFixed(2)} ms
                    </Text>
                  </View>
                  {activeLegacy.items.length === 0 ? (
                    <View style={styles.emptyCard}>
                      <Text style={styles.emptyText}>
                        Không trích xuất được hành khách nào.
                      </Text>
                    </View>
                  ) : (
                    activeLegacy.items.map((p, idx) => (
                      <View key={`leg-${idx}`} style={styles.legacyCard}>
                        <Text style={styles.legacyTitle}>
                          {idx + 1}.{' '}
                          {(
                            p.fullName ??
                            `${p.surname ?? ''} ${p.givenName ?? ''}`
                          )
                            .toUpperCase()
                            .trim() || '—'}
                        </Text>
                        <Text style={styles.legacyLine}>
                          Giới tính: {formatGender(p.gender)} · Loại:{' '}
                          {p.type ?? '—'}
                        </Text>
                        <Text style={styles.legacyLine}>
                          Ngày sinh:{' '}
                          {p.birthday ? p.birthday.slice(0, 10) : '—'}
                        </Text>
                        <Text style={styles.legacyLine}>
                          Giấy tờ:{' '}
                          {p.documentCode
                            ? `${formatDocType(p.documentType)}: ${p.documentCode}`
                            : '—'}
                        </Text>
                      </View>
                    ))
                  )}
                </View>
              ) : activeV2 ? (
                <View style={styles.resultsWrap}>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryText}>
                      {activeV2.res.passengers.length} hành khách ·{' '}
                      {
                        activeV2.res.passengers.filter((p) => p.needsReview)
                          .length
                      }{' '}
                      cần kiểm tra
                    </Text>
                    <Text style={styles.latencyBadge}>
                      {activeV2.ms.toFixed(2)} ms (
                      {mode === 'neural' && activeNeural
                        ? activeNeural.backend
                        : 'Rule v0.5'}
                      )
                    </Text>
                  </View>

                  {activeV2.res.warnings.length > 0 ? (
                    <View style={styles.warnBanner}>
                      <Text style={styles.warnBannerText}>
                        Cảnh báo mức tin nhắn:{' '}
                        {activeV2.res.warnings.join(', ')}
                      </Text>
                    </View>
                  ) : null}

                  {activeV2.res.passengers.length === 0 ? (
                    <View style={styles.emptyCard}>
                      <Text style={styles.emptyText}>
                        Không có hành khách hợp lệ trong đoạn văn bản này.
                      </Text>
                    </View>
                  ) : (
                    activeV2.res.passengers.map((p, idx) => (
                      <PassengerCard
                        key={`pax-${idx}`}
                        index={idx}
                        result={p}
                      />
                    ))
                  )}

                  {activeV2.res.unassigned.length > 0 ? (
                    <View style={styles.unassignedCard}>
                      <Text style={styles.unassignedTitle}>
                        Thông tin nhiễu đã tự động tách riêng (không điền nhầm)
                      </Text>
                      <View style={styles.chipWrap}>
                        {activeV2.res.unassigned.map((u, idx) => (
                          <View key={`un-${idx}`} style={styles.unassignedChip}>
                            <Text style={styles.unassignedChipText}>
                              {UNASSIGNED_KIND_LABELS[u.kind] ?? u.kind}:{' '}
                              {u.text}
                            </Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: '#F8FAFC' },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E4E7EC',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  appTitle: { fontSize: 18, fontWeight: '800', color: '#0B4A6F' },
  appSubtitle: { fontSize: 11, color: '#667085', marginTop: 1 },
  topTabs: {
    flexDirection: 'row',
    backgroundColor: '#F2F4F7',
    borderRadius: 10,
    padding: 3,
  },
  topTab: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  topTabActive: { backgroundColor: '#FFFFFF' },
  topTabText: { fontSize: 12, fontWeight: '600', color: '#475467' },
  topTabTextActive: { color: '#0B4A6F', fontWeight: '700' },
  scrollContent: { padding: 14, gap: 12, paddingBottom: 32 },
  section: { gap: 8 },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#344054',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  presetRow: { gap: 8, paddingRight: 8 },
  presetChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D0D5DD',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    minWidth: 96,
  },
  presetChipActive: {
    backgroundColor: '#0B4A6F',
    borderColor: '#0B4A6F',
  },
  presetTag: {
    fontSize: 9,
    fontWeight: '700',
    color: '#0B4A6F',
    textTransform: 'uppercase',
  },
  presetTagActive: { color: '#BAE6FD' },
  presetLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#101828',
    marginTop: 1,
  },
  presetLabelActive: { color: '#FFFFFF' },
  inputCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    gap: 8,
  },
  inputHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  clearBtn: { fontSize: 12, fontWeight: '600', color: '#D92D20' },
  textInput: {
    minHeight: 108,
    maxHeight: 200,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#D0D5DD',
    padding: 10,
    fontSize: 13,
    color: '#101828',
    lineHeight: 19,
  },
  refDateHint: { fontSize: 11, color: '#667085' },
  modeBar: {
    flexDirection: 'row',
    backgroundColor: '#EAECF0',
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  modeBtnActive: { backgroundColor: '#FFFFFF' },
  modeBtnText: { fontSize: 12, fontWeight: '600', color: '#475467' },
  modeBtnTextActive: { color: '#0B4A6F', fontWeight: '700' },
  resultsWrap: { gap: 10 },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryText: { fontSize: 13, fontWeight: '700', color: '#101828' },
  latencyBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#027A48',
    backgroundColor: '#ECFDF3',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  warnBanner: {
    backgroundColor: '#FFFAEB',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#FEC84B',
  },
  warnBannerText: { fontSize: 11, fontWeight: '600', color: '#B54708' },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    alignItems: 'center',
  },
  emptyText: { fontSize: 13, color: '#667085' },
  legacyCard: {
    backgroundColor: '#FEF3F2',
    borderRadius: 12,
    padding: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#D92D20',
    gap: 3,
  },
  legacyTitle: { fontSize: 14, fontWeight: '700', color: '#7A271A' },
  legacyLine: { fontSize: 12, color: '#912018' },
  unassignedCard: {
    backgroundColor: '#F0F9FF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#B9E6FE',
    gap: 6,
  },
  unassignedTitle: { fontSize: 12, fontWeight: '700', color: '#0B4A6F' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  unassignedChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#7CD4FD',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  unassignedChipText: { fontSize: 11, color: '#026AA2', fontWeight: '600' },
});
