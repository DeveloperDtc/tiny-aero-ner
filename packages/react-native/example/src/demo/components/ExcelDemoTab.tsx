import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  errorCodes,
  isErrorWithCode,
  keepLocalCopy,
  pick,
  types,
} from '@react-native-documents/picker';
import {
  readPassengersFromXlsx,
  type ExcelColumnMapping,
  type ExcelReadResult,
} from '@datacomvn/tiny-aero-ner';
import { formatDocType, formatGender } from '../labels.ts';
import { DEFAULT_FLIGHT_DATE, DEFAULT_TODAY } from '../presets.ts';
import { buildSampleXlsx, type SampleXlsxSpec } from '../sampleXlsx.ts';

function nowMs(): number {
  const perf = (globalThis as { performance?: { now?: () => number } })
    .performance;
  return perf?.now ? perf.now() : Date.now();
}

interface PickedXlsxFile {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

interface ExcelPreset {
  readonly id: string;
  readonly tag: string;
  readonly label: string;
  readonly description: string;
  readonly spec: SampleXlsxSpec;
  readonly previewHeaders: readonly string[];
  readonly previewRows: readonly (readonly string[])[];
}

const EXCEL_PRESETS: readonly ExcelPreset[] = [
  {
    id: 'vn_standard',
    tag: 'Chuẩn VN',
    label: 'Danh sách đoàn',
    description:
      'Dùng sharedStrings, serial date 1900, bỏ sheet ẩn và dòng Tổng cộng.',
    spec: {
      sharedStrings: ['Nguyễn Văn An', 'Trần Thị Bình'],
      sheets: [
        { name: 'HiddenNotes', hidden: true, rows: [['Ignore', 'Sheet']] },
        {
          name: 'Passengers',
          rows: [
            ['STT', 'Họ và tên', 'Ngày sinh', 'Giới tính', 'Số CCCD'],
            [1, { s: 0 }, { dateSerial: 34773 }, 'Nam', '001095123456'],
            [2, { s: 1 }, '20/08/2020', 'Nữ', '079320654321'],
            ['', 'Tổng cộng', '', '', ''],
          ],
        },
      ],
    },
    previewHeaders: ['STT', 'Họ và tên', 'Ngày sinh', 'Giới tính', 'Số CCCD'],
    previewRows: [
      ['1', 'Nguyễn Văn An', 'serial 34773', 'Nam', '001095123456'],
      ['2', 'Trần Thị Bình', '20/08/2020', 'Nữ', '079320654321'],
      ['', 'Tổng cộng', '', '', ''],
    ],
  },
  {
    id: 'contact_denylist',
    tag: 'An toàn',
    label: 'Chặn cột liên hệ',
    description:
      'Tự loại bỏ cột "Người liên hệ" / SĐT kể cả khi mỗi dòng tên khác nhau.',
    spec: {
      sheets: [
        {
          name: 'Booking',
          rows: [
            [
              'Người liên hệ',
              'SĐT',
              'Họ tên',
              'Ngày sinh',
              'CCCD',
              'Giới tính',
            ],
            [
              'Lê Booker A',
              '0912345678',
              'Nguyễn Văn An',
              '15/03/1995',
              '001095123456',
              'Nam',
            ],
            [
              'Phạm Booker B',
              '0987654321',
              'Trần Thị Bình',
              '20/08/1992',
              '079192654321',
              'Nữ',
            ],
          ],
        },
      ],
    },
    previewHeaders: ['Người liên hệ', 'SĐT', 'Họ tên', 'Ngày sinh', 'CCCD'],
    previewRows: [
      [
        'Lê Booker A',
        '0912345678',
        'Nguyễn Văn An',
        '15/03/1995',
        '001095123456',
      ],
      [
        'Phạm Booker B',
        '0987654321',
        'Trần Thị Bình',
        '20/08/1992',
        '079192654321',
      ],
    ],
  },
  {
    id: 'zero_stripped_cccd',
    tag: 'CCCD 084',
    label: 'Mất số 0 đầu',
    description:
      'CCCD Trà Vinh mất số 0 đầu chỉ tự accepted khi khớp cả năm sinh và giới tính.',
    spec: {
      sheets: [
        {
          name: 'Sheet1',
          rows: [
            ['Họ tên', 'Ngày sinh', 'Giới tính', 'CCCD'],
            ['Nguyễn Thị Mai', '15/03/2005', 'Nữ', 84305123456],
            ['Lê Thị Lan', '15/03/2005', '', 84305654321],
          ],
        },
      ],
    },
    previewHeaders: ['Họ tên', 'Ngày sinh', 'Giới tính', 'CCCD'],
    previewRows: [
      ['Nguyễn Thị Mai', '15/03/2005', 'Nữ', '84305123456'],
      ['Lê Thị Lan', '15/03/2005', '(trống)', '84305654321'],
    ],
  },
  {
    id: 'split_intl',
    tag: 'Quốc tế',
    label: 'First / Last Name',
    description:
      'Tự ghép cột First Name + Last Name thành chuẩn hàng không SURNAME GIVEN_NAME.',
    spec: {
      sheets: [
        {
          name: 'Intl',
          rows: [
            ['First Name', 'Last Name', 'Date of Birth', 'Passport'],
            ['John', 'Smith', '1990-05-12', 'P1234567'],
          ],
        },
      ],
    },
    previewHeaders: ['First Name', 'Last Name', 'Date of Birth', 'Passport'],
    previewRows: [['John', 'Smith', '1990-05-12', 'P1234567']],
  },
  {
    id: 'ambiguous_cols',
    tag: 'Mapping',
    label: '2 cột tên mơ hồ',
    description:
      'Trả trạng thái needs_mapping khi có 2 cột tên cạnh tranh để người dùng chọn.',
    spec: {
      sheets: [
        {
          name: 'Ambig',
          rows: [
            ['Họ tên', 'Tên khách'],
            ['Nguyễn Văn An', 'Trần Thị Bình'],
          ],
        },
      ],
    },
    previewHeaders: ['Họ tên', 'Tên khách'],
    previewRows: [['Nguyễn Văn An', 'Trần Thị Bình']],
  },
];

export function ExcelDemoTab() {
  const [selectedId, setSelectedId] = useState<string>(EXCEL_PRESETS[0].id);
  const [pickedFile, setPickedFile] = useState<PickedXlsxFile | null>(null);
  const [pickError, setPickError] = useState<string>('');
  const [picking, setPicking] = useState<boolean>(false);
  const [overrideMapping, setOverrideMapping] = useState<
    ExcelColumnMapping | undefined
  >(undefined);

  const preset =
    EXCEL_PRESETS.find((p) => p.id === selectedId) ?? EXCEL_PRESETS[0];

  const { result, bytesLen, ms, parseError } = useMemo((): {
    result: ExcelReadResult | null;
    bytesLen: number;
    ms: number;
    parseError: string;
  } => {
    const bytes = pickedFile ? pickedFile.bytes : buildSampleXlsx(preset.spec);
    const t0 = nowMs();
    try {
      const res = readPassengersFromXlsx(bytes, {
        ...(pickedFile
          ? {}
          : { flightDate: DEFAULT_FLIGHT_DATE, today: DEFAULT_TODAY }),
        ...(overrideMapping ? { mapping: overrideMapping } : {}),
      });
      return {
        result: res,
        bytesLen: bytes.length,
        ms: Math.max(0.01, nowMs() - t0),
        parseError: '',
      };
    } catch (err) {
      return {
        result: null,
        bytesLen: bytes.length,
        ms: Math.max(0.01, nowMs() - t0),
        parseError:
          err instanceof Error
            ? err.message
            : 'Không đọc được file Excel đã chọn.',
      };
    }
  }, [pickedFile, preset, overrideMapping]);

  const handlePickXlsx = async () => {
    setPickError('');
    setPicking(true);
    try {
      const [file] = await pick({
        mode: 'import',
        type: [types.xlsx],
      });
      const fileName = file.name ?? 'passengers.xlsx';
      const [copied] = await keepLocalCopy({
        files: [{ uri: file.uri, fileName }],
        destination: 'cachesDirectory',
      });
      const targetUri =
        copied.status === 'success' ? copied.localUri : file.uri;
      const response = await fetch(targetUri);
      const buffer = await response.arrayBuffer();
      setPickedFile({ fileName, bytes: new Uint8Array(buffer) });
      setOverrideMapping(undefined);
    } catch (err) {
      if (isErrorWithCode(err) && err.code === errorCodes.OPERATION_CANCELED) {
        return;
      }
      setPickError(
        err instanceof Error ? err.message : 'Không thể mở trình chọn file.'
      );
    } finally {
      setPicking(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.banner}>
        <Text style={styles.bannerTitle}>
          @datacomvn/tiny-aero-ner · Excel (.xlsx) tích hợp sẵn
        </Text>
        <Text style={styles.bannerSub}>
          Import trực tiếp readPassengersFromXlsx từ gói chính (không cần tách
          /excel, không dùng xlsx@0.18.5). Pure-TS + fflate, chạy OTA-safe.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Test file .xlsx thật từ thiết bị</Text>
        <View style={styles.fileBtnRow}>
          <Pressable
            onPress={handlePickXlsx}
            disabled={picking}
            style={[styles.pickBtn, picking && styles.pickBtnDisabled]}
          >
            <Text style={styles.pickBtnText}>
              {picking ? 'Đang mở…' : 'Chọn file .xlsx'}
            </Text>
          </Pressable>
          {pickedFile ? (
            <Pressable
              onPress={() => {
                setPickedFile(null);
                setOverrideMapping(undefined);
                setPickError('');
              }}
              style={styles.clearFileBtn}
            >
              <Text style={styles.clearFileBtnText}>Dùng mẫu</Text>
            </Pressable>
          ) : null}
        </View>
        {pickedFile ? (
          <Text style={styles.meta}>
            File đang đọc: {pickedFile.fileName} ({bytesLen} bytes) · Thời gian
            đọc: {ms.toFixed(2)} ms
          </Text>
        ) : (
          <Text style={styles.meta}>
            Hỗ trợ `.xlsx` (`sharedStrings`, `inlineStr`, ngày 1900/1904). Tự
            chặn `.xls` cũ và zip-bomb.
          </Text>
        )}
        {pickError ? <Text style={styles.errorText}>{pickError}</Text> : null}
      </View>

      {!pickedFile ? (
        <>
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Mẫu file .xlsx</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.presetRow}
            >
              {EXCEL_PRESETS.map((p) => {
                const active = p.id === selectedId;
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => {
                      setSelectedId(p.id);
                      setOverrideMapping(undefined);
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

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{preset.label}</Text>
            <Text style={styles.desc}>{preset.description}</Text>
            <View style={styles.previewTable}>
              <Text style={styles.previewHead}>
                {preset.previewHeaders.join(' | ')}
              </Text>
              {preset.previewRows.map((r, i) => (
                <Text key={`row-${i}`} style={styles.previewRow}>
                  {r.join(' | ')}
                </Text>
              ))}
            </View>
            <Text style={styles.meta}>
              Kích thước .xlsx giả lập: {bytesLen} bytes · Thời gian đọc:{' '}
              {ms.toFixed(2)} ms
            </Text>
          </View>
        </>
      ) : null}

      {parseError ? (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Lỗi đọc .xlsx</Text>
          <Text style={styles.errorText}>{parseError}</Text>
        </View>
      ) : null}

      {result ? (
        <View style={styles.card}>
          <View style={styles.statusRow}>
            <Text style={styles.cardTitle}>
              Kết quả: {result.status}
              {result.sheetName ? ` · sheet "${result.sheetName}"` : ''}
            </Text>
            <Text style={styles.countBadge}>
              {result.passengers.length} khách
            </Text>
          </View>

          {result.status === 'needs_mapping' ? (
            <View style={styles.mappingBox}>
              <Text style={styles.warnText}>
                Lý do: {result.reasons.join(', ')}. Chọn cột họ tên để đọc tiếp:
              </Text>
              <View style={styles.btnRow}>
                {result.columnCandidates.map((cand) => (
                  <Pressable
                    key={`col-${cand.column}`}
                    onPress={() =>
                      setOverrideMapping({ fullName: cand.column })
                    }
                    style={styles.mapBtn}
                  >
                    <Text style={styles.mapBtnText}>
                      Cột {cand.column + 1}: {cand.header}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          {overrideMapping ? (
            <Pressable
              onPress={() => setOverrideMapping(undefined)}
              style={styles.resetBtn}
            >
              <Text style={styles.resetBtnText}>Xoá mapping thủ công</Text>
            </Pressable>
          ) : null}

          {result.passengers.map((p) => {
            const accepted = p.status === 'accepted';
            return (
              <View
                key={`pax-${p.rowNumber}`}
                style={[
                  styles.paxCard,
                  accepted ? styles.paxAccepted : styles.paxReview,
                ]}
              >
                <View style={styles.statusRow}>
                  <Text style={styles.paxName}>
                    Dòng {p.rowNumber}: {p.fullName ?? '—'}
                  </Text>
                  <Text
                    style={[
                      styles.badge,
                      accepted ? styles.badgeAccepted : styles.badgeReview,
                    ]}
                  >
                    {accepted ? 'accepted' : 'review'}
                  </Text>
                </View>
                <Text style={styles.paxMeta}>
                  {formatGender(p.gender)} · {p.passengerType ?? '—'} ·{' '}
                  {p.birthday ?? '—'}
                </Text>
                <Text style={styles.paxMeta}>
                  {p.documentCode
                    ? `${formatDocType(p.documentType)}: ${p.documentCode}`
                    : 'Không có giấy tờ'}
                </Text>
                {p.reasons.length > 0 ? (
                  <Text style={styles.reasonText}>
                    Lý do: {p.reasons.join(', ')}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  banner: {
    backgroundColor: '#0B4A6F',
    borderRadius: 14,
    padding: 14,
    gap: 4,
  },
  bannerTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  bannerSub: { color: '#E0F2FE', fontSize: 12, lineHeight: 17 },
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
  presetChipActive: { backgroundColor: '#0B4A6F', borderColor: '#0B4A6F' },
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
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    gap: 8,
  },
  cardTitle: { fontSize: 13.5, fontWeight: '700', color: '#101828' },
  desc: { fontSize: 12, color: '#475467', lineHeight: 17 },
  previewTable: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#EAECF0',
    gap: 3,
  },
  previewHead: {
    fontFamily: 'Courier',
    fontSize: 11,
    fontWeight: '700',
    color: '#0B4A6F',
  },
  previewRow: {
    fontFamily: 'Courier',
    fontSize: 11,
    color: '#344054',
  },
  meta: { fontSize: 11, color: '#667085', lineHeight: 16 },
  fileBtnRow: { flexDirection: 'row', gap: 8 },
  pickBtn: {
    flex: 1,
    backgroundColor: '#0B4A6F',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  pickBtnDisabled: { opacity: 0.45 },
  pickBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  clearFileBtn: {
    backgroundColor: '#E0F2FE',
    borderRadius: 10,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  clearFileBtnText: { color: '#0B4A6F', fontSize: 12.5, fontWeight: '700' },
  errorText: { fontSize: 12, color: '#B42318', fontWeight: '600' },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  countBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0B4A6F',
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  mappingBox: {
    backgroundColor: '#FFFAEB',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FEC84B',
    gap: 8,
  },
  warnText: { fontSize: 12, color: '#B54708', fontWeight: '600' },
  btnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mapBtn: {
    backgroundColor: '#B54708',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  mapBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  resetBtn: { alignSelf: 'flex-start' },
  resetBtnText: { color: '#D92D20', fontSize: 12, fontWeight: '600' },
  paxCard: {
    borderRadius: 10,
    padding: 10,
    borderLeftWidth: 4,
    gap: 2,
  },
  paxAccepted: { backgroundColor: '#ECFDF3', borderLeftColor: '#12B76A' },
  paxReview: { backgroundColor: '#FFFAEB', borderLeftColor: '#F79009' },
  paxName: { fontSize: 13, fontWeight: '700', color: '#101828', flex: 1 },
  paxMeta: { fontSize: 12, color: '#344054' },
  reasonText: { fontSize: 11, fontWeight: '600', color: '#B54708' },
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
});
