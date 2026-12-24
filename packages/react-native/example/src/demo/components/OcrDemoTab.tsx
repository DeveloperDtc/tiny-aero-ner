import { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  computeMrzCheckDigit,
  getOcrStatus,
  isOcrAvailable,
  parseIdDocument,
  scanDocument,
  type DocumentResult,
  type DocumentScanInput,
  type OcrStatus,
} from '@datacomvn/tiny-aero-ner';
import { formatDocType, formatGender } from '../labels.ts';
import { DEFAULT_FLIGHT_DATE, DEFAULT_TODAY } from '../presets.ts';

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

export function OcrDemoTab() {
  const [ocrStatus, setOcrStatus] = useState<OcrStatus | null>(null);
  const [selectedId, setSelectedId] = useState<string>(ID_DOC_PRESETS[0].id);
  const [imageUri, setImageUri] = useState<string>('');
  const [scanResult, setScanResult] = useState<DocumentResult | null>(null);
  const [scanning, setScanning] = useState<boolean>(false);

  const ocrLinked = isOcrAvailable();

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

  const handleScanUri = async () => {
    const trimmed = imageUri.trim();
    if (!trimmed) return;
    setScanning(true);
    try {
      // Use real device UTC date for live scans so age/expiry checks stay accurate.
      const res = await scanDocument(trimmed);
      setScanResult(res);
    } finally {
      setScanning(false);
    }
  };

  const renderDocResult = (res: DocumentResult) => {
    const badgeStyle =
      res.status === 'accepted'
        ? styles.badgeAccepted
        : res.status === 'review'
          ? styles.badgeReview
          : styles.badgeRejected;
    return (
      <View style={styles.resultBox}>
        <View style={styles.statusRow}>
          <Text style={styles.cardTitle}>
            Trạng thái: {res.status}
            {res.source ? ` · ${res.source}` : ''}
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
            </Text>
            <Text style={styles.paxMeta}>
              {res.passenger.documentCode
                ? `${formatDocType(res.passenger.documentType)}: ${res.passenger.documentCode}`
                : '—'}
            </Text>
          </>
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
          Apple Vision (iOS ~0 KB) / Android ML Kit unbundled (~0.46 MB). Logic
          parse QR/MRZ thuần TS (OTA-safe), 0 gọi model.pnr2, 0 log PII.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Trạng thái native OCR module</Text>
        <Text style={styles.meta}>
          Linked: {ocrLinked ? 'Có' : 'Chưa liên kết'} · Platform:{' '}
          {ocrStatus?.platform ?? '…'} · Engine: {ocrStatus?.engine ?? '…'} ·
          Ready: {ocrStatus?.ready ? 'Sẵn sàng' : 'Chưa sẵn sàng'}
          {ocrStatus?.reason ? ` (${ocrStatus.reason})` : ''}
        </Text>
        <TextInput
          value={imageUri}
          onChangeText={setImageUri}
          placeholder="file:///... hoặc content://... (ảnh CCCD / Hộ chiếu trên máy)"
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
            {scanning ? 'Đang quét…' : 'Gọi scanDocument(uri)'}
          </Text>
        </Pressable>
        {scanResult ? renderDocResult(scanResult) : null}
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
    backgroundColor: '#7F56D9',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
  },
  scanBtnDisabled: { opacity: 0.45 },
  scanBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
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
  reasonText: { fontSize: 11, fontWeight: '600', color: '#B54708' },
});
