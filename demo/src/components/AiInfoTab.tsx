import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

interface BarMetricProps {
  label: string;
  hint: string;
  hybrid: number;
  neural: number;
  guard?: number;
  lowerIsBetter?: boolean;
}

function BarRow({
  name,
  value,
  color,
}: {
  name: string;
  value: number;
  color: string;
}) {
  return (
    <View style={styles.barLine}>
      <Text style={styles.barName}>{name}</Text>
      <View style={styles.barTrack}>
        <View
          style={[
            styles.barFill,
            { width: `${Math.max(2, Math.min(100, value))}%`, backgroundColor: color },
          ]}
        />
      </View>
      <Text style={styles.barVal}>{value.toFixed(1)}%</Text>
    </View>
  );
}

function BarMetric({ label, hint, hybrid, neural, guard, lowerIsBetter }: BarMetricProps) {
  return (
    <View style={styles.metricCard}>
      <View style={styles.metricHeader}>
        <Text style={styles.metricTitle}>{label}</Text>
        <Text style={styles.metricTag}>
          {lowerIsBetter ? 'Thấp hơn = tốt hơn' : 'Cao hơn = tốt hơn'}
        </Text>
      </View>
      <Text style={styles.metricHint}>{hint}</Text>
      <BarRow name="Rule v0.5" value={hybrid} color="#0B4A6F" />
      <BarRow name="Neural AI" value={neural} color="#12B76A" />
      {guard !== undefined ? <BarRow name="Guard" value={guard} color="#7F56D9" /> : null}
    </View>
  );
}

export function AiInfoTab() {
  return (
    <View style={styles.container}>
      <View style={styles.heroCard}>
        <Text style={styles.heroTitle}>Track B Iter 3 — HierSepCNN_CRF (132.7 KB INT8)</Text>
        <Text style={styles.heroSub}>
          Đo bằng evaluate.ts (content-aligned, 0% trùng cụm câu với test_neon). Lưu ý: tất cả tập hiện tại vẫn là dữ liệu giả lập, chưa có tin nhắn đặt vé thật.
        </Text>
        <Text style={styles.heroNote}>
          Parity PyTorch INT8 ↔ Pure-TS đạt 100.000% trên cả 3 heads (BIO 2,753/2,753 · Title 119/119 · Link 340/340). Hall = 0 · Swaps = 0 trên cả 3 tập (1,060 khách).
        </Text>
      </View>

      <BarMetric
        label="test_neon · PEM (chính xác tuyệt đối)"
        hint="100 tin Zalo đời thường (191 khách, 0 rò rỉ câu). Neural thắng +3.1 pp."
        hybrid={71.2}
        neural={74.4}
      />
      <BarMetric
        label="test_neon · ValPEM (đúng giá trị)"
        hint="Đúng thông tin bất kể accepted/review. Neural đạt DEM 95.3%."
        hybrid={80.6}
        neural={83.8}
      />
      <BarMetric
        label="sealed_v2 · PEM (300 tin khó / 450 khách)"
        hint="Khách ảo giảm 79% (43 → 9), Count tăng 90% → 95%, FAR giảm gần một nửa."
        hybrid={61.6}
        neural={64.2}
      />
      <BarMetric
        label="sealed_v2 · ValPEM (đúng giá trị)"
        hint="Vượt Rule v0.5 +3.1 pp dù không dùng từ điển họ/tên."
        hybrid={82.0}
        neural={85.1}
      />
      <BarMetric
        label="Tỷ lệ điền sai không cảnh báo (FAR · sealed_v2)"
        hint="Dual-Track Guard (Rule v0.5 × Neural AI) giảm FAR xuống chỉ 1.17% (21/1,791)."
        hybrid={4.5}
        neural={2.4}
        guard={1.2}
        lowerIsBetter
      />

      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>Kiến trúc & Hiệu năng</Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>107,423 tham số · 132.7 KB INT8 (`PNR2`):</Text> Factored CharCNN (giữ nguyên dấu tiếng Việt `Hân ≠ hạn` + fix emoji code-point) → 6 block Depthwise-Separable Dilated CNN → BIO-CRF + TitleAttr + Biaffine 32d.
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Độ trễ Node JIT (test_neon):</Text> `p50 = 9.58 ms`, `p95 = 17.49 ms` sau khi bỏ tính thừa CharCNN trên padding (~83% FLOPs CharCNN).
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>An toàn nghiệp vụ xác định:</Text> giữ nguyên `tryParseGds` (GDS/SSR DOCS), toán lịch/tuổi LBA, kiểm tra CCCD 07/2016, giữ chữ `P` khi có cue hộ chiếu, chặn tiền VND (`2500000D`) và năm hết hạn tương lai (`15MAR30`).
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Dual-Track Guard:</Text> trên `test_neon` giảm FAR `5.06% → 0.78%`, trên `sealed_v1` giảm `1.28% → 0.29%`.
        </Text>
      </View>

      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>Bước tiếp theo để lên Production</Text>
        <Text style={styles.infoText}>
          • Hiện mặc định SDK (`src/hybrid.ts`) vẫn giữ <Text style={styles.bold}>Rule v0.5 (0 KB model)</Text>; Neural AI nằm riêng tại `src/neural/index.ts` (lazy-loaded trong demo).
        </Text>
        <Text style={styles.infoText}>
          • Cần thu thập <Text style={styles.bold}>200–500 tin nhắn đại lý thật</Text> đã ẩn danh và đo độ trễ trên Android release Hermes thật trước khi chuyển mặc định.
        </Text>
        <Text style={styles.infoText}>
          • Repo app LBA hiện chưa bị chỉnh sửa bất kỳ file nào.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  heroCard: {
    backgroundColor: '#027A48',
    borderRadius: 14,
    padding: 16,
    gap: 6,
  },
  heroTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  heroSub: { color: '#D1FADF', fontSize: 12.5, lineHeight: 18.5 },
  heroNote: { color: '#ECFDF3', fontSize: 11, fontStyle: 'italic' },
  metricCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    gap: 6,
  },
  metricHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  metricTitle: { fontSize: 13.5, fontWeight: '700', color: '#101828', flex: 1 },
  metricTag: {
    fontSize: 10,
    fontWeight: '600',
    color: '#475467',
    backgroundColor: '#F2F4F7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  metricHint: { fontSize: 12, color: '#667085', marginBottom: 2 },
  barLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  barName: { width: 66, fontSize: 12, fontWeight: '600', color: '#344054' },
  barTrack: {
    flex: 1,
    height: 10,
    backgroundColor: '#EAECF0',
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFill: { height: '100%', borderRadius: 999 },
  barVal: { width: 46, fontSize: 12, fontWeight: '700', color: '#101828', textAlign: 'right' },
  infoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    gap: 8,
  },
  infoTitle: { fontSize: 14, fontWeight: '700', color: '#101828' },
  infoText: { fontSize: 12.5, color: '#344054', lineHeight: 19 },
  bold: { fontWeight: '700', color: '#101828' },
});
