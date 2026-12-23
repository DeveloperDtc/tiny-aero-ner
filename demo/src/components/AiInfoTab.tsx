import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

interface BarMetricProps {
  label: string;
  hint: string;
  legacy: number;
  hybrid: number;
  crf: number;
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

function BarMetric({ label, hint, legacy, hybrid, crf, lowerIsBetter }: BarMetricProps) {
  return (
    <View style={styles.metricCard}>
      <View style={styles.metricHeader}>
        <Text style={styles.metricTitle}>{label}</Text>
        <Text style={styles.metricTag}>
          {lowerIsBetter ? 'Thấp hơn = tốt hơn' : 'Cao hơn = tốt hơn'}
        </Text>
      </View>
      <Text style={styles.metricHint}>{hint}</Text>
      <BarRow name="Legacy" value={legacy} color="#D92D20" />
      <BarRow name="Hybrid" value={hybrid} color="#0B4A6F" />
      <BarRow name="CRF 48KB" value={crf} color="#12B76A" />
    </View>
  );
}

export function AiInfoTab() {
  return (
    <View style={styles.container}>
      <View style={styles.heroCard}>
        <Text style={styles.heroTitle}>Kết quả sau review (đã tính cả khách ảo)</Text>
        <Text style={styles.heroSub}>
          Đo trên 100 tin nhắn Zalo giả lập đời thường (191 khách, do Gemini 4 Neon soạn riêng — không phải tin khách thật).
        </Text>
        <Text style={styles.heroNote}>
          Trên tập edge-case sealed_v2 (300 tin / 450 khách): Hybrid đạt 63.1% PEM, 83.3% ValPEM, FAR 5.65% (chỉ 2 lỗi tráo dòng).
        </Text>
      </View>

      <BarMetric
        label="Đúng toàn bộ hành khách (PEM)"
        hint="v0.4 sửa lỗi Hân/hạn, Đoàn, chữ thường không dấu, bảng & GDS."
        legacy={0.5}
        hybrid={70.7}
        crf={71.7}
      />
      <BarMetric
        label="Đúng giá trị (kể cả cảnh báo - ValPEM)"
        hint="Lấy đúng thông tin để người dùng chỉ cần xem lại và bấm xác nhận."
        legacy={0.5}
        hybrid={79.6}
        crf={81.2}
      />
      <BarMetric
        label="Đúng số giấy tờ (DEM)"
        hint="Đúng cả loại giấy tờ (CCCD/Hộ chiếu) và từng chữ số."
        legacy={15.5}
        hybrid={89.2}
        crf={89.2}
      />
      <BarMetric
        label="Đếm đúng số khách"
        hint="Giảm mạnh khách ảo so với bản cũ (137 → 18)."
        legacy={29.0}
        hybrid={86.0}
        crf={86.0}
      />
      <BarMetric
        label="Tỷ lệ điền sai không cảnh báo (FAR)"
        hint="Đã tính phạt toàn bộ khách ảo (giảm ~10× so với Legacy 82.0%)."
        legacy={82.0}
        hybrid={8.3}
        crf={7.5}
        lowerIsBetter
      />

      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>Về thư viện react-native-executorch (ExecuTorch)</Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>ExecuTorch v1.0.0</Text> (Software Mansion) rất mạnh để chạy model AI lớn offline trên điện thoại như LLM, OCR, nhận diện ảnh.
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Không chạy được trên Expo Go</Text> — cần build native riêng (`expo run:ios` / `run:android`) và nhúng thêm runtime C++ làm app nặng hơn đáng kể.
        </Text>
        <Text style={styles.infoText}>
          • Bản hiện tại dùng <Text style={styles.bold}>Hybrid thuần TS (0 KB model)</Text> làm mặc định vì an toàn và ổn định hơn trên tập edge-case; CRF chỉ bật tùy chọn để so sánh.
        </Text>
        <Text style={styles.infoText}>
          • <Text style={styles.bold}>Khi nào mới cần ExecuTorch?</Text> Khi có ≥ 200–500 tin nhắn đặt vé thật đã ẩn danh. Lúc đó ta mới huấn luyện mô hình neural nhỏ và chạy qua C++ Nitro hoặc ExecuTorch (`.pte`) dev build để đo trực tiếp.
        </Text>
      </View>

      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>Trạng thái tích hợp LBA</Text>
        <Text style={styles.infoText}>
          • App demo này nằm hoàn toàn riêng tại `/Users/datacom/Desktop/PassengerNER/demo`.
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
    backgroundColor: '#0B4A6F',
    borderRadius: 14,
    padding: 16,
    gap: 6,
  },
  heroTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  heroSub: { color: '#E0F2FE', fontSize: 13, lineHeight: 19 },
  heroNote: { color: '#BAE6FD', fontSize: 11, fontStyle: 'italic' },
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
  metricTitle: { fontSize: 14, fontWeight: '700', color: '#101828', flex: 1 },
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
  infoText: { fontSize: 13, color: '#344054', lineHeight: 20 },
  bold: { fontWeight: '700', color: '#101828' },
});
