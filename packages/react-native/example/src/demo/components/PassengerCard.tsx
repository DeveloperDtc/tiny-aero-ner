import { StyleSheet, Text, View } from 'react-native';
import type {
  FieldResult,
  PassengerResult,
  Status,
} from '../../../../../../src/types.ts';
import {
  formatDocType,
  formatGender,
  formatPaxType,
  REASON_LABELS,
} from '../labels.ts';

interface FieldRowProps {
  label: string;
  field: FieldResult<string>;
  formatter?: (val: string) => string;
}

function StatusBadge({ status }: { status: Status }) {
  if (status === 'accepted') {
    return (
      <View style={[styles.badge, styles.badgeAccepted]}>
        <Text style={styles.badgeAcceptedText}>Tự điền</Text>
      </View>
    );
  }
  if (status === 'review') {
    return (
      <View style={[styles.badge, styles.badgeReview]}>
        <Text style={styles.badgeReviewText}>Cần xem lại</Text>
      </View>
    );
  }
  return (
    <View style={[styles.badge, styles.badgeMissing]}>
      <Text style={styles.badgeMissingText}>Thiếu</Text>
    </View>
  );
}

function FieldRow({ label, field, formatter }: FieldRowProps) {
  const display =
    field.value !== undefined
      ? formatter
        ? formatter(field.value)
        : field.value
      : '—';

  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.rowRight}>
        <View style={styles.rowValueWrap}>
          <Text
            style={[
              styles.rowValue,
              field.status === 'review' && styles.rowValueReview,
              field.status === 'missing' && styles.rowValueMissing,
            ]}
          >
            {display}
          </Text>
          {field.alternatives && field.alternatives.length > 0 ? (
            <Text style={styles.altText}>
              Gợi ý khác:{' '}
              {field.alternatives
                .map((a) => (formatter ? formatter(a) : a))
                .join(', ')}
            </Text>
          ) : null}
        </View>
        <StatusBadge status={field.status} />
      </View>
    </View>
  );
}

export function PassengerCard({
  index,
  result,
}: {
  index: number;
  result: PassengerResult;
}) {
  const { fields, needsReview, warnings } = result;
  const hasAllRequired =
    fields.fullName.status === 'accepted' &&
    fields.birthday.status === 'accepted' &&
    fields.gender.status === 'accepted' &&
    fields.type.status === 'accepted';
  const cardState: 'ok' | 'review' | 'incomplete' = needsReview
    ? 'review'
    : hasAllRequired
      ? 'ok'
      : 'incomplete';
  const docDisplay =
    fields.documentCode.value !== undefined
      ? `${formatDocType(fields.documentType.value)}: ${fields.documentCode.value}`
      : undefined;

  const docField: FieldResult<string> = {
    ...fields.documentCode,
    value: docDisplay,
    alternatives: fields.documentCode.alternatives?.map(
      (a) => `${formatDocType(fields.documentType.value)}: ${a}`
    ),
  };

  return (
    <View style={[styles.card, cardState === 'review' && styles.cardReview]}>
      <View style={styles.cardHeader}>
        <View style={styles.cardTitleRow}>
          <View style={styles.indexCircle}>
            <Text style={styles.indexText}>{index + 1}</Text>
          </View>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {fields.fullName.value ?? 'Chưa rõ họ tên'}
          </Text>
        </View>
        <View
          style={[
            styles.overallPill,
            cardState === 'review'
              ? styles.overallReview
              : cardState === 'incomplete'
                ? styles.overallIncomplete
                : styles.overallOk,
          ]}
        >
          <Text
            style={[
              styles.overallPillText,
              cardState === 'review'
                ? styles.overallReviewText
                : cardState === 'incomplete'
                  ? styles.overallIncompleteText
                  : styles.overallOkText,
            ]}
          >
            {cardState === 'review'
              ? 'Cần kiểm tra'
              : cardState === 'incomplete'
                ? 'Thiếu thông tin'
                : 'Sẵn sàng'}
          </Text>
        </View>
      </View>

      <View style={styles.divider} />

      <FieldRow label="Họ tên" field={fields.fullName} />
      <FieldRow
        label="Họ / Tên"
        field={{
          status:
            fields.surname.status === 'accepted' &&
            fields.givenName.status === 'accepted'
              ? 'accepted'
              : fields.surname.value || fields.givenName.value
                ? 'review'
                : 'missing',
          value:
            fields.surname.value || fields.givenName.value
              ? `${fields.surname.value ?? '—'}  /  ${fields.givenName.value ?? '—'}`
              : undefined,
          reasons: [],
        }}
      />
      <FieldRow
        label="Giới tính"
        field={fields.gender}
        formatter={(v) => formatGender(v as 'M' | 'F')}
      />
      <FieldRow
        label="Loại khách"
        field={fields.type}
        formatter={(v) => formatPaxType(v as 'ADT' | 'CHD' | 'INF')}
      />
      <FieldRow label="Ngày sinh" field={fields.birthday} />
      <FieldRow label="Giấy tờ" field={docField} />

      {warnings.length > 0 ? (
        <View style={styles.warningBox}>
          {warnings.map((code) => (
            <Text key={code} style={styles.warningText}>
              • {REASON_LABELS[code] ?? code}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    gap: 8,
  },
  cardReview: {
    borderColor: '#F79009',
    backgroundColor: '#FFFCF5',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  indexCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#0B4A6F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  indexText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#101828',
    flex: 1,
  },
  overallPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  overallOk: { backgroundColor: '#ECFDF3' },
  overallReview: { backgroundColor: '#FEF0C7' },
  overallIncomplete: { backgroundColor: '#EFF8FF' },
  overallPillText: { fontSize: 11, fontWeight: '700' },
  overallOkText: { color: '#027A48' },
  overallReviewText: { color: '#B54708' },
  overallIncompleteText: { color: '#175CD3' },
  divider: {
    height: 1,
    backgroundColor: '#EAECF0',
    marginVertical: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowLabel: {
    width: 78,
    fontSize: 12,
    color: '#667085',
    paddingTop: 2,
  },
  rowRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'flex-end',
    gap: 8,
  },
  rowValueWrap: {
    flex: 1,
    alignItems: 'flex-end',
  },
  rowValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#101828',
    textAlign: 'right',
  },
  rowValueReview: {
    color: '#B54708',
  },
  rowValueMissing: {
    color: '#98A2B3',
    fontWeight: '400',
  },
  altText: {
    fontSize: 11,
    color: '#667085',
    marginTop: 2,
    textAlign: 'right',
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    minWidth: 66,
    alignItems: 'center',
  },
  badgeAccepted: { backgroundColor: '#ECFDF3' },
  badgeReview: { backgroundColor: '#FEF0C7' },
  badgeMissing: { backgroundColor: '#F2F4F7' },
  badgeAcceptedText: { fontSize: 10, fontWeight: '700', color: '#027A48' },
  badgeReviewText: { fontSize: 10, fontWeight: '700', color: '#B54708' },
  badgeMissingText: { fontSize: 10, fontWeight: '600', color: '#667085' },
  warningBox: {
    marginTop: 4,
    backgroundColor: '#FFF4E5',
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  warningText: {
    fontSize: 12,
    color: '#93370D',
    lineHeight: 17,
  },
});
