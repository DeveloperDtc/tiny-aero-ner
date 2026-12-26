import { useEffect, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  launchCamera,
  launchImageLibrary,
  type Asset,
} from 'react-native-image-picker';
import {
  computeMrzCheckDigit,
  getOcrStatus,
  isOcrAvailable,
  openDocumentScanner,
  parseIdDocument,
  scanDocument,
  scanDocuments,
  type DocumentResult,
  type DocumentScanInput,
  type OcrStatus,
} from '@datacomvn/tiny-aero-ner';
import { formatDocType, formatGender } from '../labels.ts';
import { DEFAULT_FLIGHT_DATE, DEFAULT_TODAY } from '../presets.ts';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } })
    .performance;
  return perf?.now ? perf.now() : Date.now();
}

function makeTd3(opts: {
  surname: string;
  givenName: string;
  doc: string;
  dob: string;
  sex: 'M' | 'F';
  exp: string;
}): [string, string] {
  const country = 'VNM';
  const nameRaw = `${opts.surname}<<${opts.givenName.replace(/ /g, '<')}`
    .slice(0, 39)
    .padEnd(39, '<');
  const line1 = `P<${country}${nameRaw}`;
  const doc = opts.doc.padEnd(9, '<').slice(0, 9);
  const docCd = computeMrzCheckDigit(doc);
  const dobCd = computeMrzCheckDigit(opts.dob);
  const expCd = computeMrzCheckDigit(opts.exp);
  const personal = ''.padEnd(14, '<');
  const personalCd = '<';
  const compCd = computeMrzCheckDigit(
    `${doc}${docCd}${opts.dob}${dobCd}${opts.exp}${expCd}${personal}${personalCd}`
  );
  const line2 = `${doc}${docCd}${country}${opts.dob}${dobCd}${opts.sex}${opts.exp}${expCd}${personal}${personalCd}${compCd}`;
  return [line1, line2];
}

interface IdDocPreset {
  readonly id: string;
  readonly tag: string;
  readonly label: string;
  readonly description: string;
  readonly input: DocumentScanInput;
}

const [td3L1, td3L2] = makeTd3({
  surname: 'NGUYEN',
  givenName: 'VAN AN',
  doc: 'C1234567',
  dob: '950315',
  sex: 'M',
  exp: '320510',
});
const td3RepairedL2 = `${td3L2.slice(0, 15)}O${td3L2.slice(16)}`;

const ID_DOC_PRESETS: readonly IdDocPreset[] = [
  {
    id: 'cccd_2021_nam',
    tag: 'QR 2021',
    label: 'CCCD tên Nam',
    description: 'Ô CMND rỗng (||) và tên chứa "Nam" vẫn được giữ nguyên.',
    input: {
      qrPayloads: [
        '001095123456||Nguyễn Hoài Nam|15031995|Nam|Hà Nội|10052021',
      ],
    },
  },
  {
    id: 'cccd_2024_extra',
    tag: 'QR 2024',
    label: 'Căn cước >7 trường',
    description:
      'Chỉ đọc 7 trường đầu; không trả/log số đã hủy hay tên cha mẹ.',
    input: {
      qrPayloads: [
        '001220001234||Lê Minh Anh|15032020|Nam|Hà Nội|15072024|OLD_ID|PARENT_SECRET',
      ],
    },
  },
  {
    id: 'passport_td3_ok',
    tag: 'MRZ TD3',
    label: 'Hộ chiếu khớp OCR',
    description:
      'Check-digit 7/3/1 hợp lệ + tên & số hộ chiếu khớp chữ in OCR → accepted.',
    input: {
      textLines: [
        'HO VA TEN: NGUYEN VAN AN',
        'PASSPORT NO: C1234567',
        td3L1,
        td3L2,
      ],
    },
  },
  {
    id: 'passport_td3_repair',
    tag: 'Sửa 1 ký tự',
    label: 'MRZ O→0 (review)',
    description:
      'Tự sửa tối đa 1 ký tự khi có duy nhất 1 nghiệm, nhưng LUÔN gắn review.',
    input: {
      textLines: ['NGUYEN VAN AN', 'C1234567', td3L1, td3RepairedL2],
    },
  },
  {
    id: 'cmnd_rejected',
    tag: 'Bị từ chối',
    label: 'CMND 9 số cũ',
    description:
      'Đã hết giá trị từ 01/01/2025 theo Luật Căn cước 2023 → CMND_NO_LONGER_VALID.',
    input: { textLines: ['GIẤY CHỨNG MINH NHÂN DÂN', 'Số: 012345678'] },
  },
];

type ScanMode = 'gallery' | 'camera' | 'scanner' | 'uri';

const SCAN_MODE_LABELS: Record<ScanMode, string> = {
  gallery: 'Thư viện',
  camera: 'Camera',
  scanner: 'Màn quét Google',
  uri: 'URI',
};

interface LiveScanSummary {
  readonly mode: ScanMode;
  readonly imageCount: number;
  readonly elapsedMs: number;
  readonly results: readonly DocumentResult[];
  readonly resolutions: readonly string[];
}

export function OcrDemoTab() {
  const [ocrStatus, setOcrStatus] = useState<OcrStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState<boolean>(false);
  const [selectedId, setSelectedId] = useState<string>(ID_DOC_PRESETS[0].id);
  const [imageUri, setImageUri] = useState<string>('');
  const [liveSummary, setLiveSummary] = useState<LiveScanSummary | null>(null);
  const [progressText, setProgressText] = useState<string>('');
  const [pickerError, setPickerError] = useState<string>('');
  const [scanning, setScanning] = useState<boolean>(false);

  const ocrLinked = isOcrAvailable();

  const refreshOcrStatus = async (forceRefresh: boolean) => {
    setCheckingStatus(true);
    try {
      const st = await getOcrStatus(forceRefresh);
      setOcrStatus(st);
    } finally {
      setCheckingStatus(false);
    }
  };

  useEffect(() => {
    let active = true;
    getOcrStatus().then((st) => {
      if (active) setOcrStatus(st);
    });
    return () => {
      active = false;
    };
  }, []);

  const preset =
    ID_DOC_PRESETS.find((p) => p.id === selectedId) ?? ID_DOC_PRESETS[0];

  const parsedPreset = useMemo(
    () =>
      parseIdDocument(preset.input, {
        flightDate: DEFAULT_FLIGHT_DATE,
        today: DEFAULT_TODAY,
      }),
    [preset]
  );

  const runLiveScan = async (mode: ScanMode, assets: readonly Asset[]) => {
    const uris = assets
      .map((a) => a.uri?.trim() ?? '')
      .filter((u) => u.length > 0);
    if (uris.length === 0) {
      setPickerError('Không nhận được URI ảnh hợp lệ.');
      return;
    }

    const resolutions = assets
      .filter((a) => a.uri?.trim())
      .map((a) => (a.width && a.height ? `${a.width}×${a.height}` : 'unknown'));

    setPickerError('');
    setScanning(true);
    setLiveSummary(null);
    setProgressText(`0/${uris.length}`);

    const t0 = nowMs();
    try {
      // Use real device UTC date for live scans so age/expiry checks stay accurate.
      const results =
        uris.length === 1
          ? [await scanDocument(uris[0]!)]
          : await scanDocuments(uris, {
              dedupe: true,
              onProgress: (done, total) => {
                setProgressText(`${done}/${total}`);
              },
            });

      setLiveSummary({
        mode,
        imageCount: uris.length,
        elapsedMs: Math.max(0.1, nowMs() - t0),
        results,
        resolutions,
      });
    } finally {
      setScanning(false);
      setProgressText('');
    }
  };

  const handlePickGallery = async () => {
    setPickerError('');
    const response = await launchImageLibrary({
      mediaType: 'photo',
      // 0 = unlimited multi-select (supports scanning CCCD front + back + group).
      selectionLimit: 0,
      // Pass original HEIC/JPEG URI directly into native Vision/ML Kit.
      assetRepresentationMode: 'current',
    });
    if (response.didCancel) return;
    if (response.errorCode) {
      setPickerError(
        `Lỗi chọn ảnh (${response.errorCode}): ${response.errorMessage ?? 'không rõ'}`
      );
      return;
    }
    await runLiveScan('gallery', response.assets ?? []);
  };

  const handleLaunchCamera = async () => {
    setPickerError('');
    const response = await launchCamera({
      mediaType: 'photo',
      cameraType: 'back',
      saveToPhotos: false,
      assetRepresentationMode: 'current',
    });
    if (response.didCancel) return;
    if (response.errorCode) {
      setPickerError(
        `Lỗi camera (${response.errorCode}): ${response.errorMessage ?? 'không rõ'}`
      );
      return;
    }
    await runLiveScan('camera', response.assets ?? []);
  };

  const handleOpenScanner = async () => {
    setPickerError('');
    const response = await openDocumentScanner({ pageLimit: 2 });
    if (response.status === 'cancelled') return;
    if (response.status === 'unavailable') {
      setPickerError(
        'Máy này không mở được màn quét của Google. Hãy dùng Chụp ảnh.'
      );
      return;
    }
    await runLiveScan(
      'scanner',
      response.uris.map((uri) => ({ uri }))
    );
  };

  const handleScanUri = async () => {
    const trimmed = imageUri.trim();
    if (!trimmed) return;
    await runLiveScan('uri', [{ uri: trimmed }]);
  };

  const renderDocResult = (res: DocumentResult, key?: string) => {
    const badgeStyle =
      res.status === 'accepted'
        ? styles.badgeAccepted
        : res.status === 'review'
          ? styles.badgeReview
          : styles.badgeRejected;
    const fieldEntries = res.passenger
      ? Object.entries(res.passenger.fields).filter(
          ([, field]) => field.status !== 'missing'
        )
      : [];

    return (
      <View key={key} style={styles.resultBox}>
        <View style={styles.statusRow}>
          <Text style={styles.cardTitle}>
            {res.source ? `Nguồn: ${res.source}` : 'Kết quả quét'}
            {res.sourceIndices && res.sourceIndices.length > 0
              ? ` · ảnh #${res.sourceIndices.map((idx) => idx + 1).join('+')}`
              : ''}
          </Text>
          <Text style={[styles.badge, badgeStyle]}>{res.status}</Text>
        </View>
        {res.passenger ? (
          <>
            <Text style={styles.paxName}>{res.passenger.fullName ?? '—'}</Text>
            <Text style={styles.paxMeta}>
              {formatGender(res.passenger.gender)} ·{' '}
              {res.passenger.passengerType ?? '—'} ·{' '}
              {res.passenger.birthday ?? '—'}
              {res.passenger.nationality
                ? ` · ${res.passenger.nationality}`
                : ''}
            </Text>
            <Text style={styles.paxMeta}>
              {res.passenger.documentCode
                ? `${formatDocType(res.passenger.documentType)}: ${res.passenger.documentCode}`
                : '—'}
            </Text>
            {res.passenger.issueDate || res.passenger.expiryDate ? (
              <Text style={styles.paxMeta}>
                {res.passenger.issueDate
                  ? `Ngày cấp: ${res.passenger.issueDate}${res.passenger.fields.issueDate.status === 'review' ? ' (review)' : ''}`
                  : ''}
                {res.passenger.issueDate && res.passenger.expiryDate
                  ? ' · '
                  : ''}
                {res.passenger.expiryDate
                  ? `HSD: ${res.passenger.expiryDate}${res.passenger.fields.expiryDate.status === 'review' ? ' (review)' : ''}`
                  : ''}
              </Text>
            ) : null}
            {res.passenger.issuePlace ? (
              <Text style={styles.paxMeta}>
                Nơi cấp: {res.passenger.issuePlace}
                {res.passenger.fields.issuePlace.status === 'review'
                  ? ' (review)'
                  : ''}
              </Text>
            ) : null}
            {res.passenger.placeOfOrigin ? (
              <Text style={styles.paxMeta}>
                Quê quán: {res.passenger.placeOfOrigin}
                {res.passenger.fields.placeOfOrigin.status === 'review'
                  ? ' (review)'
                  : ''}
              </Text>
            ) : null}
          </>
        ) : null}
        {fieldEntries.length > 0 ? (
          <Text style={styles.fieldMeta}>
            Fields:{' '}
            {fieldEntries
              .map(([name, field]) => `${name}=${field.status}`)
              .join(' · ')}
          </Text>
        ) : null}
        {res.reasons.length > 0 ? (
          <Text style={styles.reasonText}>Lý do: {res.reasons.join(', ')}</Text>
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.banner}>
        <Text style={styles.bannerTitle}>
          @datacomvn/tiny-aero-ner · OCR / QR tích hợp sẵn
        </Text>
        <Text style={styles.bannerSub}>
          Apple Vision (iOS ~0 KB) / Android ML Kit unbundled (~0.46 MB) + model
          dòng MRZ (~0.6 MB). Tự nắn phẳng ảnh nghiêng khi không thấy QR. Logic
          parse QR/MRZ thuần TS (OTA-safe), 0 gọi model.pnr2, 0 log PII.
        </Text>
      </View>

      <View style={styles.card}>
        <View style={styles.statusRow}>
          <Text style={styles.cardTitle}>Test OCR/QR trên máy thật</Text>
          <Pressable
            onPress={() => refreshOcrStatus(true)}
            disabled={checkingStatus}
            style={styles.refreshBtn}
          >
            <Text style={styles.refreshBtnText}>
              {checkingStatus ? 'Đang kiểm…' : 'Kiểm tra lại'}
            </Text>
          </Pressable>
        </View>
        <Text style={styles.meta}>
          Linked: {ocrLinked ? 'Có' : 'Chưa liên kết'} · Platform:{' '}
          {ocrStatus?.platform ?? '…'} · Engine: {ocrStatus?.engine ?? '…'} ·
          Ready: {ocrStatus?.ready ? 'Sẵn sàng' : 'Chưa sẵn sàng'}
          {ocrStatus?.reason ? ` (${ocrStatus.reason})` : ''}
        </Text>

        <View style={styles.actionRow}>
          <Pressable
            onPress={handlePickGallery}
            disabled={scanning}
            style={[
              styles.actionBtn,
              styles.primaryBtn,
              scanning && styles.scanBtnDisabled,
            ]}
          >
            <Text style={styles.primaryBtnText}>
              {scanning && progressText
                ? `Đang quét ${progressText}…`
                : 'Chọn ảnh (nhiều)'}
            </Text>
          </Pressable>
          <Pressable
            onPress={handleLaunchCamera}
            disabled={scanning}
            style={[
              styles.actionBtn,
              styles.secondaryBtn,
              scanning && styles.scanBtnDisabled,
            ]}
          >
            <Text style={styles.secondaryBtnText}>Chụp ảnh</Text>
          </Pressable>
          {Platform.OS === 'android' ? (
            <Pressable
              onPress={handleOpenScanner}
              disabled={scanning}
              style={[
                styles.actionBtn,
                styles.secondaryBtn,
                scanning && styles.scanBtnDisabled,
              ]}
            >
              <Text style={styles.secondaryBtnText}>Quét giấy tờ</Text>
            </Pressable>
          ) : null}
        </View>

        <Text style={styles.helperText}>
          Chọn mặt trước + mặt sau CCCD cùng lúc để test `scanDocuments()` tự
          gộp (`dedupe`). Truyền thẳng URI gốc HEIC/JPEG không tiền xử lý JS.
        </Text>

        <TextInput
          value={imageUri}
          onChangeText={setImageUri}
          placeholder="Hoặc dán URI thủ công: file:///... hoặc content://..."
          placeholderTextColor="#98A2B3"
          style={styles.uriInput}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Pressable
          onPress={handleScanUri}
          disabled={scanning || !imageUri.trim()}
          style={[
            styles.scanBtn,
            (scanning || !imageUri.trim()) && styles.scanBtnDisabled,
          ]}
        >
          <Text style={styles.scanBtnText}>
            {scanning ? 'Đang quét…' : 'Quét URI đã dán'}
          </Text>
        </Pressable>

        {pickerError ? (
          <Text style={styles.errorText}>{pickerError}</Text>
        ) : null}

        {liveSummary ? (
          <View style={styles.summaryBox}>
            <Text style={styles.summaryTitle}>
              {SCAN_MODE_LABELS[liveSummary.mode]} · {liveSummary.imageCount}{' '}
              ảnh → {liveSummary.results.length} kết quả ·{' '}
              {liveSummary.elapsedMs.toFixed(0)} ms
            </Text>
            <Text style={styles.meta}>
              Độ phân giải gốc: {liveSummary.resolutions.join(', ')}
            </Text>
            {liveSummary.results.map((res, idx) =>
              renderDocResult(res, `live-${idx}`)
            )}
          </View>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Mẫu payload QR / MRZ (Pure-TS)</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.presetRow}
        >
          {ID_DOC_PRESETS.map((p) => {
            const active = p.id === selectedId;
            return (
              <Pressable
                key={p.id}
                onPress={() => setSelectedId(p.id)}
                style={[styles.presetChip, active && styles.presetChipActive]}
              >
                <Text
                  style={[styles.presetTag, active && styles.presetTagActive]}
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

      <View style={styles.card}>
        <Text style={styles.cardTitle}>{preset.label}</Text>
        <Text style={styles.meta}>{preset.description}</Text>
        <View style={styles.payloadBox}>
          <Text style={styles.payloadText}>
            {preset.input.qrPayloads
              ? preset.input.qrPayloads.join('\n')
              : (preset.input.textLines ?? []).join('\n')}
          </Text>
        </View>
        {renderDocResult(parsedPreset)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  banner: {
    backgroundColor: '#7F56D9',
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  bannerTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  bannerSub: { color: '#F4EBFF', fontSize: 12, lineHeight: 17 },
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
    minWidth: 106,
  },
  presetChipActive: { backgroundColor: '#7F56D9', borderColor: '#7F56D9' },
  presetTag: {
    fontSize: 9,
    fontWeight: '700',
    color: '#7F56D9',
    textTransform: 'uppercase',
  },
  presetTagActive: { color: '#E9D7FE' },
  presetLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#101828',
    marginTop: 1,
  },
  presetLabelActive: { color: '#FFFFFF' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    gap: 8,
  },
  cardTitle: { fontSize: 13.5, fontWeight: '700', color: '#101828' },
  meta: { fontSize: 12, color: '#475467', lineHeight: 17 },
  helperText: { fontSize: 11, color: '#667085', lineHeight: 16 },
  refreshBtn: {
    backgroundColor: '#F4EBFF',
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  refreshBtnText: { color: '#6941C6', fontSize: 11, fontWeight: '700' },
  actionRow: { flexDirection: 'row', gap: 8 },
  actionBtn: {
    flex: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  primaryBtn: { backgroundColor: '#7F56D9' },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  secondaryBtn: {
    backgroundColor: '#F4EBFF',
    borderWidth: 1,
    borderColor: '#D6BBFB',
  },
  secondaryBtnText: { color: '#6941C6', fontSize: 13, fontWeight: '700' },
  uriInput: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#D0D5DD',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12,
    color: '#101828',
  },
  scanBtn: {
    backgroundColor: '#344054',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  scanBtnDisabled: { opacity: 0.45 },
  scanBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' },
  errorText: { fontSize: 12, color: '#B42318', fontWeight: '600' },
  summaryBox: {
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#EAECF0',
  },
  summaryTitle: { fontSize: 12.5, fontWeight: '700', color: '#101828' },
  payloadBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#EAECF0',
  },
  payloadText: {
    fontFamily: 'Courier',
    fontSize: 11,
    color: '#344054',
    lineHeight: 16,
  },
  resultBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    gap: 3,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  badge: {
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  badgeAccepted: { backgroundColor: '#D1FADF', color: '#027A48' },
  badgeReview: { backgroundColor: '#FEF0C7', color: '#B54708' },
  badgeRejected: { backgroundColor: '#FEE4E2', color: '#B42318' },
  paxName: { fontSize: 13.5, fontWeight: '700', color: '#101828' },
  paxMeta: { fontSize: 12, color: '#344054' },
  fieldMeta: { fontSize: 10.5, color: '#475467' },
  reasonText: { fontSize: 11, fontWeight: '600', color: '#B54708' },
});
