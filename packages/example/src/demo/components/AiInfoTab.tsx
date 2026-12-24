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
          Track A v2 — End-to-End Nitro C++20 (516.8 KB INT8)
        </Text>
        <Text style={styles.heroSub}>
          0 JS heuristic, 0 regex cue-word, 0 tryParseGds: toàn bộ Tokenizer →
          Chunker (≤512) → HierSepCNN_CRF 4-head → xác thực lịch/CCCD/tuổi chạy
          100% trong C++20 Nitro qua 1 hàm parse(text, flightDate, today).
        </Text>
        <Text style={styles.heroNote}>
          Parity PyTorch INT8 ↔ C++20: 100.000% cả 4 heads (BIO 1,832/1,832 ·
          Title 54/54 · Link 177/177 · DocType 53/53). Overhead JSI chỉ ~0.14
          ms.
        </Text>
      </View>

      <BarMetric
        label="test_neon · ValPEM (100 tin Zalo)"
        hint="0 heuristic: PEM 73.8% (v1: 68.1%), ValPEM 84.8% (v1: 77.0%, Hybrid: 80.6%), p50 = 2.72 ms (-O3)."
        hybrid={80.6}
        neural={84.8}
      />
      <BarMetric
        label="sealed_v1 · ValPEM (300 tin)"
        hint="0 heuristic: PEM 56.3% (v1: 49.6%), ValPEM 86.9% (v1: 77.3%), Count 95.0%, p50 = 0.93 ms (-O3)."
        hybrid={91.2}
        neural={86.9}
      />
      <BarMetric
        label="sealed_v2 · PEM (300 tin)"
        hint="0 heuristic: PEM 67.3% (+5.8 pp vs Hybrid, +12.6 pp vs v1), ValPEM 85.8%, p50 = 1.24 ms (-O3)."
        hybrid={61.6}
        neural={67.3}
      />
      <BarMetric
        label="multi_msg_paste · PEM (120 mẫu đa tin)"
        hint="0 heuristic: PEM 75.9% (+18.8 pp vs v1), ValPEM 83.5%, p50 = 6.41 ms (-O3)."
        hybrid={51.8}
        neural={75.9}
      />
      <BarMetric
        label="neon_hard_cases · ValPEM (80 case mù khó)"
        hint="0 heuristic: PEM 56.6%, ValPEM 73.7% (v1: 74.3%, Hybrid: 70.3%)."
        hybrid={70.3}
        neural={73.7}
      />

      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>Kiến trúc & Hiệu năng</Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>472,946 tham số · 516.8 KB INT8 </Text>
          <Text style={styles.mono}>(PNR2)</Text>
          <Text style={styles.bold}>:</Text> Factored CharCNN (32ch → 64d) → 8
          block DW-Sep Dilated CNN (<Text style={styles.mono}>dim=128</Text>,{' '}
          <Text style={styles.mono}>dil=[1,2,4,8,1,2,4,8]</Text>, receptive
          field 121 token) → BIO-CRF + TitleAttr + Biaffine 48d + Head 4{' '}
          <Text style={styles.mono}>docType</Text> (CCCD/PASSPORT).
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Độ trễ Native C++20 (-O3 arm64):</Text>{' '}
          <Text style={styles.mono}>p50 = 0.93 ms</Text> (sealed_v1),{' '}
          <Text style={styles.mono}>1.24 ms</Text> (sealed_v2),{' '}
          <Text style={styles.mono}>2.72 ms</Text> (test_neon). Bản Debug{' '}
          <Text style={styles.mono}>-O0</Text> trên iOS Simulator ~21–49 ms.
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Chỉ giữ toán xác thực trong C++20:</Text>{' '}
          lịch dân sự, CCCD Thông tư 07/2016, tuổi{' '}
          <Text style={styles.mono}>ADT/CHD/INF</Text> theo ngày bay, chuẩn hóa
          tên ASCII — không có regex cue-word hay parser GDS ngoài model.
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Điểm cần cải thiện tiếp:</Text> giảm khách
          ảo cụm thành phố/chat lạ trên tập OOD (như{' '}
          <Text style={styles.mono}>opus_hard_cases</Text>) bằng dữ liệu tin
          nhắn đại lý thật.
        </Text>
      </View>

      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>Kiến trúc gói &amp; Bước tiếp theo</Text>
        <Text style={styles.infoText}>
          • <Text style={styles.mono}>@datacomvn/tiny-aero-ner</Text> (
          <Text style={styles.mono}>packages/react-native/</Text>) gộp sẵn{' '}
          <Text style={styles.bold}>Text NER C++20</Text> (
          <Text style={styles.mono}>parse()</Text>) và{' '}
          <Text style={styles.bold}>Excel .xlsx importer</Text> (
          <Text style={styles.mono}>readPassengersFromXlsx()</Text>, pure-TS +{' '}
          <Text style={styles.mono}>fflate</Text>, không cần tách{' '}
          <Text style={styles.mono}>/excel</Text>); Web có thể dùng trực tiếp{' '}
          <Text style={styles.mono}>models/hiersepcnn-v2/model.pnr2</Text>.
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.mono}>@datacomvn/tiny-aero-ner-ocr</Text> (
          <Text style={styles.mono}>packages/ocr/</Text>) là gói Nitro tuỳ chọn
          dùng Apple Vision / Android ML Kit unbundled; logic parse QR/MRZ nằm ở{' '}
          <Text style={styles.mono}>@datacomvn/tiny-aero-ner/id-doc</Text>.
        </Text>
        <Text style={styles.infoText}>
          • Các số liệu trên là benchmark tổng hợp / AI-authored (0 tin nhắn đại
          lý thật). Cần thu thập{' '}
          <Text style={styles.bold}>200–500 tin nhắn đại lý thật</Text> đã ẩn
          danh và đo độ trễ trên Android release Hermes thật trước khi chuyển
          mặc định.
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
