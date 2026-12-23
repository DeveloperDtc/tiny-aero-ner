export interface DemoPreset {
  id: string;
  label: string;
  tag: string;
  text: string;
  flightDate?: string;
  today?: string;
}

export const DEFAULT_FLIGHT_DATE = '2026-06-15';
export const DEFAULT_TODAY = '2026-01-10';

export const DEMO_PRESETS: readonly DemoPreset[] = [
  {
    id: 'bug_suite',
    label: '4 lỗi cũ',
    tag: 'Bug LBA',
    text: [
      'NGUYEN PHUONG MR 15/03/1995',
      'PHAM VAN PHUC MR 15/03/1995 001095123456',
      'NGUYEN VAN AN MR 5/3/1995 VN210',
      'TRAN THI BINH MS 20/08/1992 0912345678',
    ].join('\n'),
  },
  {
    id: 'zalo_prose',
    label: 'Tin nhắn Zalo',
    tag: 'Tự nhiên',
    text: '[14:32] Book giúp em cho anh Nguyễn Văn An, sinh ngày 15 tháng 3 năm 1995, CCCD số 001095123456 và chị Trần Thị Ngọc, sn 11/12/1991, hộ chiếu P1234567. Bay VN210 HAN-SGN ngày 15/06/2026, SĐT liên hệ 0909123456.',
  },
  {
    id: 'multiline_single',
    label: '1 khách nhiều dòng',
    tag: 'Form dọc',
    text: [
      'Họ và tên: Đỗ Minh Tuấn',
      'Giới tính: Nam',
      'Ngày sinh: 12 tháng 9 năm 1989',
      'Số CCCD: 036089112233',
    ].join('\n'),
  },
  {
    id: 'group_list',
    label: 'Danh sách đoàn',
    tag: 'Nhiều khách',
    text: [
      'Em gửi DS khách nhé:',
      '1. Nguyễn Văn An, Mr, 15/03/1995, 001095123456',
      '2. Trần Thị Phương, Ms, 20/08/1992, HC: C1234567',
      '3. Bé Lê Minh Khang, Mstr, 10/04/2020',
      '4. Em bé Lê Ngọc Vy, Miss, 15/11/2025',
      'Liên hệ em: 0987654321',
    ].join('\n'),
  },
  {
    id: 'ambiguous_review',
    label: 'Mơ hồ & cảnh báo',
    tag: 'An toàn',
    text: [
      'TRAN VAN B MR 01/01/1990 P1234567',
      'Nguyen Van An Mr 15/03/1995 001190123456',
      'Nguyen Minh Khang Mstr',
    ].join('\n'),
  },
  {
    id: 'vn_role_names',
    label: 'Tên trùng danh xưng',
    tag: 'Tiếng Việt',
    text: [
      'Nguyễn Hoàng Anh 12/05/1996 048196112233',
      'Lê Văn Nam, Mr, 19/07/1991, 031091334455',
      'Phạm Thanh Nữ, Ms, 14/02/1994, 092194556677',
      'Châu Trọng Lộc, Nam, 18/09/1961, 031061015775',
    ].join('\n'),
  },
  {
    id: 'foreign',
    label: 'Khách nước ngoài',
    tag: 'Quốc tế',
    text: [
      'SMITH/JOHN MR 05MAR1985 E01234567',
      "O'Connor Jean-Luc Mr 1988-11-22 AB1234567",
      'KIM MIN JUN, male, 22/11/1990, M99887766',
      'TANAKA YUKI, female, 03/06/1995, TZ4455667',
    ].join('\n'),
  },
  {
    id: 'column_paste',
    label: 'Paste cột Excel',
    tag: 'Kiểm tra',
    text: [
      'Nguyễn Văn An',
      'Trần Thị Bình',
      '15/03/1995',
      '20/08/1992',
    ].join('\n'),
  },
  {
    id: 'gds_ssr',
    label: 'GDS / PNR',
    tag: 'Mới v0.2',
    text: [
      'NM1NGUYEN/VAN ANMR',
      'SSR DOCS VN HK1 P/VNM/C1234567/VNM/15MAR95/M/15MAR30/NGUYEN/VAN AN',
      '1.1TRAN/THI BINH MS',
    ].join('\n'),
  },
  {
    id: 'excel_table',
    label: 'Bảng Excel TSV',
    tag: 'Mới v0.2',
    text: [
      'STT\tHọ tên\tGiới tính\tNgày sinh\tCCCD',
      '1\tNguyễn Văn An\tM\t15/03/1995\t001095123456',
      '2\tTrần Thị Bình\tF\t20/08/1992\t079192654321',
    ].join('\n'),
  },
  {
    id: 'zalo_family_real',
    label: 'Gia đình Zalo',
    tag: 'Mới v0.3',
    text: [
      'Em ơi đặt vé khứ hồi đi Đà Nẵng 22/6-26/6 cho nhà chị nhé:',
      '1. Chồng Đặng Minh Tuấn 09/07/1983 CCCD 079083804132',
      '2. Vợ Bùi Thị Ngọc Hân 17/12/1987 CCCD 079187915243',
      '3. Bé trai Đặng Gia Huy 25/01/2017',
      '4. Bé gái Đặng Khánh Vy 14/04/2025',
      'Liên hệ anh Dũng 0987654321, mail: han.bui@gmail.com',
    ].join('\n'),
  },
  {
    id: 'special_names',
    label: 'Dân tộc & Nam/Nữ',
    tag: 'Đặc biệt',
    text: [
      'Em ơi đặt giúp đoàn này nhé:',
      '1. A Sủ, Nam, 15/03/1995, 014095123456',
      "2. H'Hen Niê, Nữ, 15/05/1992, 066192123456",
      '3. Sùng A Phủ Nam 10/10/1990 011090123456',
      "4. Rơ Chăm H'Yến, Nữ, 22/07/1997, 064197123456",
      '5. Lê Văn Nam, Nam, 19/07/1991, 031091334455',
      '6. Phạm Thanh Nữ, Nữ, 14/02/1994, 092194556677',
      '7. Mohamed Al-Mansoor, Mr, 12/03/1984, HC: P12345678',
      '8. Rizal Bin Ahmad, Male, 20/06/1991, A98765432',
    ].join('\n'),
  },
  {
    id: 'multi_msg_zalo',
    label: 'Paste nhiều tin Zalo',
    tag: 'Đa tin',
    text: [
      '[14:20] Chị Trang: alo em check vé HN-PQC ngày 20/08/2026 giúp chị nha, tầm 9h sáng á',
      '[14:21] Chị Trang: ck nguyen van bay, nam, 12/03/1990 CCCD 001090123456',
      '[14:22] Chị Trang: vk tran thi phuong anh, nữ, 15/06/1992 HC: P8821049',
      '[14:23] Chị Trang: thêm bé trai Nguyễn Minh Khang 15/08/2020 luôn em',
      '[14:24] Chị Trang: xong nhắn tổng tiền qua sđt 0987.654.321 nha, ko lấy hành lý đâu',
    ].join('\n'),
  },
  {
    id: 'multi_msg_mixed',
    label: 'Gộp chat + bảng + GDS',
    tag: 'Đa định dạng',
    text: [
      'Chốt đoàn đi Bangkok 20/08/2026 nha em:',
      '',
      'Khách 1:\nHọ tên: Đoàn Thị Hân\nGT: Nữ\nNgày sinh: 14/05/1993\nCCCD: 079193004521\nNgày cấp: 10/02/2022',
      '',
      'STT\tHọ\tTên\tGiới tính\tNgày sinh\tSố giấy tờ\n2\tLương\tHoàng Anh\tNam\t09/11/1988\t031088123456',
      '',
      '1.1SMITH/JOHN MR\nSSR DOCS VN HK1 P/USA/C8H29K4L1/USA/15MAR85/M/15MAR32/SMITH/JOHN',
      '',
      'Xuất hóa đơn công ty TNHH An Phát, MST 0312987654',
    ].join('\n'),
  },
  {
    id: 'legacy_example',
    label: 'Chuẩn LBA cũ',
    tag: 'Legacy',
    text: 'Nguyễn Văn A Mr 01/01/1990 P321123321111',
  },
];
