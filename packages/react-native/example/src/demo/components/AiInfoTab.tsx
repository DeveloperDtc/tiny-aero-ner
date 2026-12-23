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
            {
              width: `${Math.max(2, Math.min(100, value))}%`,
              backgroundColor: color,
            },
          ]}
        />
      </View>
      <Text style={styles.barVal}>{value.toFixed(1)}%</Text>
    </View>
  );
}

function BarMetric({
  label,
  hint,
  hybrid,
  neural,
  guard,
  lowerIsBetter,
}: BarMetricProps) {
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
      {guard !== undefined ? (
        <BarRow name="Guard" value={guard} color="#7F56D9" />
      ) : null}
    </View>
  );
}

export function AiInfoTab() {
  return (
    <View style={styles.container}>
      <View style={styles.heroCard}>
        <Text style={styles.heroTitle}>
          Track B Iter 5 — HierSepCNN_CRF (132.7 KB INT8)
        </Text>
        <Text style={styles.heroSub}>
          Đo trên 6 bộ (980 tin / 1,762 khách, 0% trùng câu với cả 4 bộ thực tế
          & mù Opus/Neon). Tổng khách ảo giảm 71% (412 → 118), riêng paste nhiều
          tin Zalo đạt Ph = 0 (Count 98.3%).
        </Text>
        <Text style={styles.heroNote}>
          Parity PyTorch INT8 ↔ Pure-TS: 100.000% trên cả 3 heads (BIO
          2,753/2,753 · Title 114/114 · Link 282/282). Hall = 0 · Swaps = 0 trên
          cả 1,762 khách.
        </Text>
      </View>

      <BarMetric
        label="test_neon · PEM (100 tin Zalo)"
        hint="Ph: 16 → 2 (-88%), Count: 87% → 95%, DEM: 96.0%, FAR: 5.06% → 2.82%."
        hybrid={71.2}
        neural={73.3}
      />
      <BarMetric
        label="multi_msg_paste · PEM (120 mẫu đa tin)"
        hint="0 khách ảo (Ph = 0 vs 60), Count 98.3% vs 79.2%, FAR giảm 4× (9.8% → 2.4%)."
        hybrid={51.8}
        neural={72.6}
      />
      <BarMetric
        label="neon_hard_cases · PEM (80 case mù khó)"
        hint="Thắng +18.9 pp có ý nghĩa thống kê (CI [+6.2, +31.8]), Ph: 133 → 24 (-82%)."
        hybrid={48.6}
        neural={67.4}
      />
      <BarMetric
        label="opus_hard_cases · PEM (80 case bẫy khó)"
        hint="Rule v0.5 dính 1 lỗi tráo khách; Neural 0 tráo, Ph: 153 → 73 (-52%), DEM: 75.7%."
        hybrid={41.2}
        neural={46.5}
      />
      <BarMetric
        label="FAR trên neon_hard_cases (càng thấp càng an toàn)"
        hint="Dual-Track Guard (Rule v0.5 × Neural AI) kéo FAR từ 23.8% → 4.1% (test_neon: 0.45%!)."
        hybrid={23.8}
        neural={8.7}
        guard={4.1}
        lowerIsBetter
      />

      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>Kiến trúc & Hiệu năng</Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>107,423 tham số · 132.7 KB INT8 </Text>
          <Text style={styles.mono}>(PNR2)</Text>
          <Text style={styles.bold}>:</Text> Factored CharCNN (giữ nguyên dấu
          tiếng Việt <Text style={styles.mono}>Hân ≠ hạn</Text> + fix emoji
          code-point) → 6 block Depthwise-Separable Dilated CNN → BIO-CRF +
          TitleAttr + Biaffine 32d.
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Độ trễ Native C++20 (-O3 arm64):</Text>{' '}
          <Text style={styles.mono}>p50 = 0.598 ms</Text> compute /{' '}
          <Text style={styles.mono}>0.628 ms</Text> full{' '}
          <Text style={styles.mono}>inferJson</Text> (
          <Text style={styles.mono}>p95 = 1.142 ms</Text>), nhanh hơn{' '}
          <Text style={styles.bold}>13.2–13.9×</Text> Node V8 JIT (60 rows × 20
          passes). Bản Debug <Text style={styles.mono}>-O0</Text> trên iOS
          Simulator chạy khoảng <Text style={styles.mono}>7–23 ms</Text> kernel.
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Độ trễ Node JIT (test_neon):</Text>{' '}
          <Text style={styles.mono}>p50 = 9.58 ms</Text>,{' '}
          <Text style={styles.mono}>p95 = 17.49 ms</Text> sau khi bỏ tính thừa
          CharCNN trên padding (~83% FLOPs CharCNN).
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>An toàn nghiệp vụ xác định:</Text> giữ
          nguyên <Text style={styles.mono}>tryParseGds</Text> (GDS/SSR DOCS),
          toán lịch/tuổi hàng không, kiểm tra CCCD 07/2016, giữ chữ{' '}
          <Text style={styles.mono}>P</Text> khi có cue hộ chiếu, chặn tiền VND
          (<Text style={styles.mono}>2500000D</Text>) và năm hết hạn tương lai (
          <Text style={styles.mono}>15MAR30</Text>).
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Dual-Track Guard (Iter 5):</Text> trên{' '}
          <Text style={styles.mono}>test_neon</Text> giảm FAR{' '}
          <Text style={styles.mono}>5.06% → 0.45%</Text>, trên{' '}
          <Text style={styles.mono}>sealed_v1</Text> giảm{' '}
          <Text style={styles.mono}>1.28% → 0.30%</Text>, trên{' '}
          <Text style={styles.mono}>multi_msg_paste</Text> giảm{' '}
          <Text style={styles.mono}>9.80% → 1.26%</Text>, trên{' '}
          <Text style={styles.mono}>neon_hard_cases</Text> giảm{' '}
          <Text style={styles.mono}>23.77% → 4.13%</Text>.
        </Text>
      </View>

      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>Bước tiếp theo để lên Production</Text>
        <Text style={styles.infoText}>
          • Hiện mặc định SDK (<Text style={styles.mono}>src/hybrid.ts</Text>)
          vẫn giữ <Text style={styles.bold}>Rule v0.5 (0 KB model)</Text>;
          Neural AI nằm riêng tại{' '}
          <Text style={styles.mono}>src/neural/index.ts</Text> (lazy-loaded
          trong demo).
        </Text>
        <Text style={styles.infoText}>
          • Các số liệu trên là benchmark tổng hợp / AI-authored (0 tin nhắn đại
          lý thật). Cần thu thập{' '}
          <Text style={styles.bold}>200–500 tin nhắn đại lý thật</Text> đã ẩn
          danh và đo độ trễ trên Android release Hermes thật trước khi chuyển
          mặc định.
        </Text>
        <Text style={styles.infoText}>
          • Thư viện <Text style={styles.mono}>@datacomvn/tiny-aero-ner</Text>{' '}
          tập trung cho{' '}
          <Text style={styles.bold}>React Native (Nitro C++20)</Text>; Web có
          thể dùng trực tiếp file{' '}
          <Text style={styles.mono}>models/hiersepcnn-v1/model.pnr2</Text>.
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
  barVal: {
    width: 46,
    fontSize: 12,
    fontWeight: '700',
    color: '#101828',
    textAlign: 'right',
  },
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
  mono: {
    fontFamily: 'Courier',
    fontSize: 11.5,
    color: '#0B4A6F',
    backgroundColor: '#F2F4F7',
  },
});
