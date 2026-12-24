import { StyleSheet, Text, View } from 'react-native';
import type { LegacyPassenger } from '../../../../../../baseline/legacy-runner.ts';
import type { ParseResult } from '../../../../../../src/types.ts';
import { formatDocType, formatGender } from '../labels.ts';

interface Props {
  legacy: { items: LegacyPassenger[]; ms: number };
  hybrid: { res: ParseResult; ms: number };
  neural: {
    res: ParseResult;
    ms: number;
    rawBytes?: number;
    backend?: 'Nitro C++' | 'PureTS';
    nativeMs?: number;
  };
}

function summarizeLegacy(p: LegacyPassenger): string {
  const joined = [p.surname, p.givenName].filter(Boolean).join(' ').trim();
  const name = (p.fullName ?? joined) || '—';
  const parts = [name.toUpperCase()];
  if (p.gender !== undefined) parts.push(formatGender(p.gender));
  if (p.type) parts.push(p.type);
  if (p.birthday) parts.push(p.birthday.slice(0, 10));
  if (p.documentCode)
    parts.push(`${formatDocType(p.documentType)}: ${p.documentCode}`);
  return parts.join(' · ');
}

function summarizeV2(res: ParseResult): string[] {
  return res.passengers.map((p) => {
    const f = p.fields;
    const parts = [f.fullName.value ?? '—'];
    if (f.gender.value)
      parts.push(
        `${formatGender(f.gender.value)}${f.gender.status === 'review' ? '?' : ''}`
      );
    if (f.type.value)
      parts.push(`${f.type.value}${f.type.status === 'review' ? '?' : ''}`);
    if (f.birthday.value)
      parts.push(
        `${f.birthday.value}${f.birthday.status === 'review' ? '?' : ''}`
      );
    if (f.documentCode.value) {
      parts.push(
        `${formatDocType(f.documentType.value)}: ${f.documentCode.value}${f.documentCode.status === 'review' ? '?' : ''}`
      );
    }
    if (p.needsReview) parts.push('[Kiểm tra]');
    return parts.join(' · ');
  });
}

export function CompareView({ legacy, hybrid, neural }: Props) {
  const neuralKb = ((neural.rawBytes ?? 135924) / 1024).toFixed(1);
  const neuralBackend = neural.backend ?? 'PureTS';
  const nativeSuffix =
    neural.nativeMs !== undefined
      ? ` · kernel ${neural.nativeMs.toFixed(2)} ms`
      : '';
  const blocks = [
    {
      title: 'Legacy (parser cũ)',
      accent: '#B42318',
      bg: '#FEF3F2',
      count: legacy.items.length,
      ms: legacy.ms,
      note: 'Tách cứng theo dòng, không phân biệt cảnh báo',
      lines: legacy.items.map(summarizeLegacy),
    },
    {
      title: 'Hybrid v0.5 (Rule · 0 KB model)',
      accent: '#0B4A6F',
      bg: '#F0F9FF',
      count: hybrid.res.passengers.length,
      ms: hybrid.ms,
      note: `${hybrid.res.passengers.filter((p) => p.needsReview).length} khách cần kiểm tra · mặc định hiện hành`,
      lines: summarizeV2(hybrid.res),
    },
    {
      title: `Track A Neural AI (${neuralBackend} · ${neuralKb} KB INT8)`,
      accent: '#027A48',
      bg: '#ECFDF3',
      count: neural.res.passengers.length,
      ms: neural.ms,
      note: `${neural.res.passengers.filter((p) => p.needsReview).length} khách cần kiểm tra · 0 JS heuristic, 0 if-else tên${nativeSuffix}`,
      lines: summarizeV2(neural.res),
    },
  ];

  return (
    <View style={styles.wrap}>
      {blocks.map((b) => (
        <View
          key={b.title}
          style={[
            styles.box,
            { borderLeftColor: b.accent, backgroundColor: b.bg },
          ]}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: b.accent }]}>{b.title}</Text>
            <Text style={styles.meta}>
              {b.count} khách · {b.ms.toFixed(2)} ms
            </Text>
          </View>
          <Text style={styles.note}>{b.note}</Text>
          {b.lines.length === 0 ? (
            <Text style={styles.empty}>Không tìm thấy hành khách nào</Text>
          ) : (
            b.lines.map((ln, idx) => (
              <Text key={`${b.title}-${idx}`} style={styles.line}>
                {idx + 1}. {ln}
              </Text>
            ))
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  box: {
    borderRadius: 12,
    padding: 12,
    borderLeftWidth: 4,
    gap: 5,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  meta: {
    fontSize: 11,
    fontWeight: '600',
    color: '#344054',
  },
  note: {
    fontSize: 11,
    color: '#475467',
    marginBottom: 2,
  },
  line: {
    fontSize: 12,
    color: '#101828',
    lineHeight: 18,
  },
  empty: {
    fontSize: 12,
    color: '#667085',
    fontStyle: 'italic',
  },
});
