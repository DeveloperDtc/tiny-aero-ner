#include "NativeParser.hpp"

#include "Tokenizer.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <ctime>
#include <set>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace margelo::nitro::datacomvn_tinyaeroner {

namespace NativeParser {

namespace {

constexpr size_t MAX_CHUNK_TOKENS = 256;
constexpr size_t HARD_MAX_TOKENS = Pnr2Engine::MAX_SEQ_TOKENS;
constexpr float TAU_BIO_ACCEPT = 0.72f;
constexpr float TAU_TITLE_ATTR = 0.80f;
constexpr float TAU_LINK_ACCEPT = 0.60f;

// ============================================================================
// JSON escaping helpers
// ============================================================================

void appendJsonString(std::string& out, const std::string& s) {
  out.push_back('"');
  for (unsigned char c : s) {
    switch (c) {
      case '"': out.append("\\\""); break;
      case '\\': out.append("\\\\"); break;
      case '\b': out.append("\\b"); break;
      case '\f': out.append("\\f"); break;
      case '\n': out.append("\\n"); break;
      case '\r': out.append("\\r"); break;
      case '\t': out.append("\\t"); break;
      default:
        if (c < 0x20U) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out.append(buf);
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
}

void appendJsonFloat(std::string& out, double v) {
  if (!std::isfinite(v)) { out.append("0"); return; }
  char buf[32];
  std::snprintf(buf, sizeof(buf), "%.6g", v);
  out.append(buf);
}

// UTF-16 code unit span -> UTF-8 substring from `raw`
std::string sliceByUtf16(const std::string& raw, int32_t u16Start, int32_t u16End) {
  if (u16Start < 0) u16Start = 0;
  if (u16End <= u16Start) return {};
  size_t pos = 0;
  int32_t u16 = 0;
  size_t bStart = raw.size();
  size_t bEnd = raw.size();
  while (pos < raw.size()) {
    if (u16 == u16Start) bStart = pos;
    const size_t before = pos;
    const uint32_t cp = Tokenizer::nextUtf8(raw, pos);
    const int32_t units = cp > 0xFFFFU ? 2 : 1;
    u16 += units;
    if (bStart == raw.size() && u16 > u16Start) bStart = before;
    if (u16 >= u16End) { bEnd = pos; break; }
  }
  if (bStart >= raw.size() || bEnd <= bStart) return {};
  return raw.substr(bStart, bEnd - bStart);
}

// ============================================================================
// Pure deterministic calendar & age math (UTC, mirrors `src/validate.ts`)
// ============================================================================

bool isLeapYear(int y) noexcept {
  return (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0);
}

bool isValidCivilDate(int y, int m, int d) noexcept {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  static constexpr int DAYS[13] = {0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  const int dim = (m == 2 && isLeapYear(y)) ? 29 : DAYS[m];
  return d <= dim;
}

std::string formatDateIso(int y, int m, int d) {
  char buf[16];
  std::snprintf(buf, sizeof(buf), "%04d-%02d-%02d", y, m, d);
  return std::string(buf);
}

bool parseIsoYmd(const std::string& iso, int& y, int& m, int& d) noexcept {
  if (iso.size() < 10 || iso[4] != '-' || iso[7] != '-') return false;
  for (int idx : {0, 1, 2, 3, 5, 6, 8, 9}) {
    if (!std::isdigit(static_cast<unsigned char>(iso[static_cast<size_t>(idx)]))) return false;
  }
  y = std::stoi(iso.substr(0, 4));
  m = std::stoi(iso.substr(5, 2));
  d = std::stoi(iso.substr(8, 2));
  return isValidCivilDate(y, m, d);
}

// Howard Hinnant's exact civil-from-days algorithm (UTC days since 1970-01-01)
int64_t daysFromCivil(int y, int m, int d) noexcept {
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = (153 * (static_cast<unsigned>(m) + (m > 2 ? -3 : 9)) + 2) / 5 + static_cast<unsigned>(d) - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return static_cast<int64_t>(era) * 146097 + static_cast<int64_t>(doe) - 719468;
}

std::string getDefaultTodayIso() {
  const auto now = std::chrono::system_clock::now();
  const std::time_t tt = std::chrono::system_clock::to_time_t(now);
  std::tm utc{};
#if defined(_WIN32)
  gmtime_s(&utc, &tt);
#else
  gmtime_r(&tt, &utc);
#endif
  return formatDateIso(utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday);
}

// Returns "ADT", "CHD", "INF", "OUT_OF_RANGE", or ""
std::string inferPaxTypeFromDob(const std::string& dobIso,
                                const std::string& flightDateIso,
                                const std::string& todayIso) {
  int dy = 0, dm = 0, dd = 0;
  int fy = 0, fm = 0, fd = 0;
  int ty = 0, tm = 0, td = 0;
  if (!parseIsoYmd(dobIso, dy, dm, dd) || !parseIsoYmd(flightDateIso, fy, fm, fd) ||
      !parseIsoYmd(todayIso, ty, tm, td)) {
    return "";
  }
  const int64_t dobDay = daysFromCivil(dy, dm, dd);
  const int64_t todayDay = daysFromCivil(ty, tm, td);
  const int64_t flightDay = daysFromCivil(fy, fm, fd);

  auto addYears = [](int y, int m, int d, int delta) -> int64_t {
    const int ny = y + delta;
    const int nd = (m == 2 && d == 29 && !isLeapYear(ny)) ? 28 : d;
    return daysFromCivil(ny, m, nd);
  };
  // Newborn minimum: today - 7d; maximum age: 108 years before flightDate (matches src/validate.ts)
  if (dobDay > todayDay - 7) return "OUT_OF_RANGE";
  if (dobDay < addYears(fy, fm, fd, -108)) return "OUT_OF_RANGE";
  if (dobDay > flightDay) return "OUT_OF_RANGE";

  if (flightDay >= addYears(dy, dm, dd, 12)) return "ADT";
  if (flightDay >= addYears(dy, dm, dd, 2)) return "CHD";
  return "INF";
}

// ============================================================================
// Pure deterministic Vietnamese CCCD province validation (Thông tư 07/2016)
// ============================================================================

bool isValidVnProvinceCode(const std::string& code3) noexcept {
  if (code3.size() != 3) return false;
  for (char c : code3) {
    if (!std::isdigit(static_cast<unsigned char>(c))) return false;
  }
  const int n = std::stoi(code3);
  static constexpr int VALID[] = {
      1,  2,  4,  6,  8,  10, 11, 12, 14, 15, 17, 19, 20, 22, 24, 25, 26, 27, 30, 31, 33,
      34, 35, 36, 37, 38, 40, 42, 44, 45, 46, 48, 49, 51, 52, 54, 56, 58, 60, 62, 64, 66,
      67, 68, 70, 72, 74, 75, 77, 79, 80, 82, 83, 84, 86, 87, 89, 91, 92, 93, 94, 95, 96,
  };
  for (int v : VALID) {
    if (v == n) return true;
  }
  return false;
}

// ============================================================================
// Pure deterministic field parsers (zero language cue heuristics!)
// ============================================================================

struct ParsedDate {
  std::string iso;
  bool notDob = false;
  std::vector<std::string> reasons;
};

int parseMonthName(const std::string& upper) {
  static const std::unordered_map<std::string, int> M = {
      {"JAN", 1}, {"JANUARY", 1}, {"FEB", 2}, {"FEBRUARY", 2}, {"MAR", 3}, {"MARCH", 3},
      {"APR", 4}, {"APRIL", 4},   {"MAY", 5}, {"JUN", 6},      {"JUNE", 6},
      {"JUL", 7}, {"JULY", 7},    {"AUG", 8}, {"AUGUST", 8},   {"SEP", 9}, {"SEPT", 9},
      {"SEPTEMBER", 9}, {"OCT", 10}, {"OCTOBER", 10}, {"NOV", 11}, {"NOVEMBER", 11},
      {"DEC", 12}, {"DECEMBER", 12},
  };
  auto it = M.find(upper);
  return it != M.end() ? it->second : 0;
}

std::string trimAscii(const std::string& s) {
  size_t a = 0;
  size_t b = s.size();
  while (a < b && std::isspace(static_cast<unsigned char>(s[a]))) a++;
  while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) b--;
  return s.substr(a, b - a);
}

ParsedDate parseDateSpan(const std::string& rawSpan, const std::string& todayIso) {
  ParsedDate res;
  const std::string s = trimAscii(rawSpan);
  if (s.empty()) { res.notDob = true; return res; }

  int refYear = 2026;
  if (todayIso.size() >= 4) refYear = std::stoi(todayIso.substr(0, 4));

  auto finalize = [&](int y, int m, int d, bool twoDigit) -> ParsedDate {
    ParsedDate out = res;
    if (!isValidCivilDate(y, m, d)) {
      out.reasons.push_back("INVALID_DOB");
      return out;
    }
    const std::string iso = formatDateIso(y, m, d);
    if (iso > todayIso) {
      out.notDob = true;
      out.reasons.push_back("DOB_OUT_OF_RANGE");
      return out;
    }
    out.iso = iso;
    if (twoDigit && y >= 2000) out.reasons.push_back("TWO_DIGIT_YEAR");
    return out;
  };

  // Strip surrounding brackets if any and reject clock times (`14:05`, `21h15`)
  {
    std::string t = s;
    if (t.size() >= 2 && t.front() == '[' && t.back() == ']') t = t.substr(1, t.size() - 2);
    size_t col = t.find_first_of(":hH");
    if (col != std::string::npos && (col == 1 || col == 2) && (t.size() - col - 1 == 2)) {
      bool allD = true;
      for (size_t i = 0; i < t.size(); ++i) {
        if (i == col) continue;
        if (!std::isdigit(static_cast<unsigned char>(t[i]))) { allD = false; break; }
      }
      if (allD) { res.notDob = true; return res; }
    }
  }

  // Collapse doubled separators (// -- ..) as OCR repair with LOW_CONFIDENCE
  std::string work;
  work.reserve(s.size());
  bool ocr = false;
  for (size_t i = 0; i < s.size(); ++i) {
    const char c = s[i];
    if ((c == '/' || c == '-' || c == '.') && !work.empty() && work.back() == c) {
      ocr = true;
      continue;
    }
    work.push_back(c);
  }
  for (size_t i = 0; i < work.size(); ++i) {
    if (work[i] == 'O' || work[i] == 'o') {
      const bool prevD = (i > 0 && std::isdigit(static_cast<unsigned char>(work[i - 1])));
      const bool nextD = (i + 1 < work.size() && std::isdigit(static_cast<unsigned char>(work[i + 1])));
      if (prevD || nextD) { work[i] = '0'; ocr = true; }
    }
  }
  if (ocr) res.reasons.push_back("LOW_CONFIDENCE");

  const std::string folded = Tokenizer::foldAscii(work);

  auto allDigits = [](const std::string& x) {
    return !x.empty() && std::all_of(x.begin(), x.end(), [](unsigned char ch) { return std::isdigit(ch); });
  };
  auto parseTwoK = [](const std::string& x) -> int {
    if (x.size() < 2 || x.size() > 4 || x[0] != '2' || (x[1] != 'k' && x[1] != 'K')) return -1;
    for (size_t i = 2; i < x.size(); ++i) {
      if (!std::isdigit(static_cast<unsigned char>(x[i]))) return -1;
    }
    return 2000 + (x.size() > 2 ? std::stoi(x.substr(2)) : 0);
  };
  // Shared year resolver for `YYYY`, `YY` (+1..+15y expiry guard), and Vietnamese `2k*` shorthand.
  auto resolveYear = [&](const std::string& sy, int& outYear, bool& outTwoDigit) -> int {
    // Returns: 1=ok, 0=invalid format, -1=rejected (res already populated)
    const int twoKY = parseTwoK(sy);
    if (twoKY >= 0) {
      if (twoKY > refYear) {
        res.notDob = true;
        res.reasons.push_back("DOB_OUT_OF_RANGE");
        return -1;
      }
      outYear = twoKY;
      outTwoDigit = false;
      return 1;
    }
    if (!allDigits(sy) || (sy.size() != 2 && sy.size() != 4)) return 0;
    int y = std::stoi(sy);
    const bool twoDigit = (sy.size() == 2);
    if (twoDigit) {
      const int cent = (refYear / 100) * 100;
      const int cand2000 = cent + y;
      if (cand2000 > refYear && cand2000 <= refYear + 15) {
        res.notDob = true;
        res.reasons.push_back("DOC_EXPIRED_OR_EXPIRY_CUE");
        return -1;
      }
      y = (cand2000 > refYear) ? (cent - 100 + y) : cand2000;
    }
    outYear = y;
    outTwoDigit = twoDigit;
    return 1;
  };

  // Vietnamese prose: "15 thang 3 nam 1995" / "12 thang 9 nam 89" / "12 thang 9 nam 2k"
  {
    const size_t ith = folded.find("thang");
    const size_t ina = folded.find("nam");
    if (ith != std::string::npos && ina != std::string::npos && ina > ith + 5) {
      const std::string sd = trimAscii(folded.substr(0, ith));
      const std::string sm = trimAscii(folded.substr(ith + 5, ina - (ith + 5)));
      const std::string sy = trimAscii(folded.substr(ina + 3));
      if (sd.size() <= 2 && sm.size() <= 2 && allDigits(sd) && allDigits(sm)) {
        int y = 0;
        bool twoDigit = false;
        const int yr = resolveYear(sy, y, twoDigit);
        if (yr == -1) return res;
        if (yr == 1) return finalize(y, std::stoi(sm), std::stoi(sd), twoDigit);
      }
    }
  }

  // GDS alphanumeric: "15MAR1995" / "15MAR95" / "15MAR30"
  {
    size_t i = 0;
    while (i < folded.size() && std::isdigit(static_cast<unsigned char>(folded[i]))) i++;
    const std::string sd = folded.substr(0, i);
    while (i < folded.size() && std::isspace(static_cast<unsigned char>(folded[i]))) i++;
    const size_t ms = i;
    while (i < folded.size() && std::isalpha(static_cast<unsigned char>(folded[i]))) i++;
    const std::string sm = Tokenizer::toAsciiUpper(folded.substr(ms, i - ms));
    while (i < folded.size() && std::isspace(static_cast<unsigned char>(folded[i]))) i++;
    const std::string sy = folded.substr(i);
    if ((sd.size() == 1 || sd.size() == 2) && !sm.empty() && (sy.size() == 2 || sy.size() == 4) && allDigits(sy)) {
      const int m = parseMonthName(sm);
      if (m > 0) {
        int y = 0;
        bool twoDigit = false;
        const int yr = resolveYear(sy, y, twoDigit);
        if (yr == -1) return res;
        if (yr == 1) return finalize(y, m, std::stoi(sd), twoDigit);
      }
    }
  }

  // Numeric separated: YYYY-MM-DD / DD/MM/YYYY / DD-MM-YY / DD.MM.YYYY / DD/MM/2k5
  {
    std::vector<std::string> parts;
    std::string cur;
    bool wsAfterChar = false;
    bool validChars = true;
    for (char c : work) {
      if (std::isdigit(static_cast<unsigned char>(c)) || c == 'k' || c == 'K') {
        if (wsAfterChar) { validChars = false; break; }
        cur.push_back(c);
      } else if (c == '/' || c == '-' || c == '.') {
        if (cur.empty()) { validChars = false; break; }
        parts.push_back(cur);
        cur.clear();
        wsAfterChar = false;
      } else if (std::isspace(static_cast<unsigned char>(c))) {
        if (!cur.empty()) wsAfterChar = true;
      } else {
        validChars = false;
        break;
      }
    }
    if (validChars && !cur.empty()) parts.push_back(cur);
    if (validChars && parts.size() == 3 && allDigits(parts[0]) && allDigits(parts[1]) &&
        parts[0].size() <= 4 && parts[1].size() <= 2) {
      int a = std::stoi(parts[0]);
      int b = std::stoi(parts[1]);
      if (parts[0].size() == 4 && allDigits(parts[2]) && parts[2].size() == 2) {
        return finalize(a, b, std::stoi(parts[2]), false);
      }
      if (parts[0].size() <= 2) {
        int c = 0;
        bool twoDigit = false;
        const int yr = resolveYear(parts[2], c, twoDigit);
        if (yr == -1) return res;
        if (yr == 1) {
          if (a <= 12 && b > 12 && b <= 31) {
            std::swap(a, b);
            res.reasons.push_back("AMBIGUOUS_DATE_ORDER");
          }
          return finalize(c, b, a, twoDigit);
        }
      }
    }
  }

  // Compact 8 digits DDMMYYYY
  if (work.size() == 8 && std::all_of(work.begin(), work.end(), [](unsigned char ch) { return std::isdigit(ch); })) {
    return finalize(std::stoi(work.substr(4, 4)), std::stoi(work.substr(2, 2)), std::stoi(work.substr(0, 2)), false);
  }

  res.reasons.push_back("INVALID_DOB");
  return res;
}

struct ParsedDoc {
  std::string docType; // "CCCD", "PASSPORT", or ""
  std::string docCode;
  std::string cccdGender; // "M", "F", or ""
  int cccdBirthYear = 0;
  std::vector<std::string> alternatives;
  std::vector<std::string> reasons;
};

ParsedDoc parseDocSpan(const std::string& rawSpan, uint8_t modelDocType = 0) {
  // modelDocType: 0 = unknown/unavailable, 1 = CCCD, 2 = PASSPORT (when Head 4 is present!)
  ParsedDoc out;
  std::string cleaned;
  cleaned.reserve(rawSpan.size());
  for (unsigned char c : rawSpan) {
    if (std::isalnum(c)) cleaned.push_back(static_cast<char>(std::toupper(c)));
  }
  if (cleaned.empty()) return out;

  auto isAllDigits = [](const std::string& s) {
    return !s.empty() && std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isdigit(c); });
  };
  auto startsWithDigitsAfter = [&](const std::string& pfx, size_t minD, size_t maxD) {
    if (cleaned.size() < pfx.size() + minD || cleaned.size() > pfx.size() + maxD) return false;
    if (cleaned.compare(0, pfx.size(), pfx) != 0) return false;
    return isAllDigits(cleaned.substr(pfx.size()));
  };

  // Strip glued document prefix if part of span itself (`CCCD001095123456`, `HC1234567`, `PP12345678`)
  bool gluedPassport = false;
  if (startsWithDigitsAfter("CCCD", 9, 12)) {
    cleaned = cleaned.substr(4);
  } else if (startsWithDigitsAfter("CMND", 9, 12)) {
    cleaned = cleaned.substr(4);
  } else if (cleaned.size() >= 9 && cleaned.size() <= 14 &&
             (cleaned.compare(0, 2, "HC") == 0 || cleaned.compare(0, 2, "PP") == 0)) {
    cleaned = cleaned.substr(2);
    gluedPassport = true;
    modelDocType = 2;
  }

  // Deterministic non-document number validation (VN phone / landline).
  // Guard Trà Vinh CCCD (province `084`) missing its leading zero (`84[0-3]YYXXXXXX`, 11 digits):
  // - When the model identifies CCCD context (`modelDocType == 1`), never reject `84[0-3]...` as a phone.
  // - Real VN mobile allocations under `+84 3x` start at `8432`–`8439`, so `8430`/`8431` are safe CCCD candidates.
  const bool isTraVinhZeroStrippedCccd =
      cleaned.size() == 11 && cleaned.compare(0, 2, "84") == 0 && isAllDigits(cleaned) &&
      cleaned[2] >= '0' && cleaned[2] <= '3' &&
      (modelDocType == 1 || cleaned[2] != '3' || cleaned[3] < '2');
  if (!isTraVinhZeroStrippedCccd &&
      ((cleaned.size() == 10 && cleaned[0] == '0' &&
        (cleaned[1] == '3' || cleaned[1] == '5' || cleaned[1] == '7' || cleaned[1] == '8' || cleaned[1] == '9') &&
        isAllDigits(cleaned)) ||
       (cleaned.size() == 11 && cleaned.compare(0, 2, "84") == 0 &&
        (cleaned[2] == '3' || cleaned[2] == '5' || cleaned[2] == '7' || cleaned[2] == '8' || cleaned[2] == '9') &&
        isAllDigits(cleaned)) ||
       (cleaned.size() == 11 && cleaned.compare(0, 2, "02") == 0 && isAllDigits(cleaned)))) {
    out.reasons.push_back("PHONE_REJECTED_AS_DOC");
    return out;
  }

  // Glued HC/PP passport prefix or Head 4 PASSPORT with numeric 7-10 digit passport number
  if ((gluedPassport || modelDocType == 2) && isAllDigits(cleaned) &&
      cleaned.size() >= 7 && cleaned.size() <= 10) {
    out.docType = "PASSPORT";
    out.docCode = cleaned;
    return out;
  }

  // Standard 12-digit Vietnamese CCCD (Thông tư 07/2016)
  if (cleaned.size() == 12 && isAllDigits(cleaned)) {
    out.docType = "CCCD";
    out.docCode = cleaned;
    if (!isValidVnProvinceCode(cleaned.substr(0, 3))) {
      out.reasons.push_back("CCCD_UNKNOWN_PROVINCE");
    }
    const int cd = cleaned[3] - '0';
    const int yy = std::stoi(cleaned.substr(4, 2));
    if (cd >= 0 && cd <= 3) {
      out.cccdGender = (cd % 2 == 0) ? "M" : "F";
      out.cccdBirthYear = (cd <= 1 ? 1900 : 2000) + yy;
    }
    return out;
  }

  // 9-digit CMND
  if (cleaned.size() == 9 && isAllDigits(cleaned)) {
    out.docType = "CCCD";
    out.docCode = cleaned;
    // CMND expired on 2025-01-01 (Luat Can cuoc 2023), so it always needs a person to check it. This also
    // covers 9-digit foreign passport numbers that Head 4 takes for a CMND.
    out.reasons.push_back(modelDocType == 1 ? "CMND_NO_LONGER_VALID" : "CMND_UNCUED_REVIEW");
    return out;
  }

  // 10-11 digit CCCD missing leading zero(s)
  if ((cleaned.size() == 10 || cleaned.size() == 11) && isAllDigits(cleaned)) {
    out.docType = "CCCD";
    out.docCode = cleaned;
    std::string padded(12 - cleaned.size(), '0');
    padded += cleaned;
    out.alternatives.push_back(padded);
    out.reasons.push_back("CCCD_LEADING_ZERO_LOST");
    return out;
  }

  // Passport code starting with letter (keeps `P` verbatim when Head 4 identifies PASSPORT!)
  if (cleaned.size() >= 7 && cleaned.size() <= 13 &&
      std::isalpha(static_cast<unsigned char>(cleaned[0]))) {
    int digitCount = 0;
    for (unsigned char c : cleaned) {
      if (std::isdigit(c)) digitCount++;
    }
    if (digitCount >= 4) {
      out.docType = "PASSPORT";
      out.docCode = cleaned;
      const bool letterAfterP = cleaned[0] == 'P' && std::isalpha(static_cast<unsigned char>(cleaned[1])) &&
                                (cleaned.size() == 9 || cleaned.size() == 10) && isAllDigits(cleaned.substr(2));
      if (letterAfterP) {
        // `PB1234567` is either a real two-letter passport or the agents' `P` prefix glued to `B1234567`.
        // The format alone cannot tell, so keep the code as written and offer the other reading.
        out.alternatives.push_back(cleaned.substr(1));
        out.reasons.push_back("BARE_P_PASSPORT_AMBIGUOUS");
      } else if (cleaned[0] == 'P' && modelDocType != 2) {
        out.reasons.push_back("LOW_CONFIDENCE");
      }
      return out;
    }
  }

  return out;
}

// ============================================================================
// Pure deterministic Field/Passenger result structs & JSON serializer
// ============================================================================

struct Field {
  std::string status = "missing"; // "missing" | "accepted" | "review"
  std::string value;
  std::string source;
  double confidence = 0.0;
  bool hasSpan = false;
  int32_t spanStart = 0;
  int32_t spanEnd = 0;
  std::vector<std::string> reasons;
  std::vector<std::string> alternatives;
};

struct Passenger {
  Field fullName, surname, givenName, gender, type, birthday, documentType, documentCode;
  bool needsReview = false;
  int32_t sourceStart = 0;
  int32_t sourceEnd = 0;
  std::vector<std::string> warnings;
};

struct Unassigned {
  std::string text;
  int32_t start = 0;
  int32_t end = 0;
  std::string kind;
};

struct ChunkResult {
  std::vector<Passenger> passengers;
  std::vector<Unassigned> unassigned;
  std::set<std::string> warnings;
};

void addUnique(std::vector<std::string>& v, const std::string& s) {
  if (std::find(v.begin(), v.end(), s) == v.end()) v.push_back(s);
}

void shiftField(Field& f, int32_t off) {
  if (f.hasSpan) { f.spanStart += off; f.spanEnd += off; }
}

// Pure greedy 1-to-1 bipartite assignment directly on Head 3 `Biaffine` probs!
struct AssignPair {
  size_t ci = 0;
  size_t ni = 0;
  float prob = 0.0f;
};

template <typename CandT>
std::vector<std::tuple<size_t, size_t, float>> assignOneToOne(
    const std::vector<CandT>& cands,
    size_t numNames) {
  std::vector<AssignPair> pairs;
  for (size_t ci = 0; ci < cands.size(); ++ci) {
    const auto& probs = cands[ci].probs;
    if (probs.size() < numNames + 1) continue;
    const float noneProb = probs[numNames];
    for (size_t ni = 0; ni < numNames; ++ni) {
      if (probs[ni] > noneProb && probs[ni] >= 0.15f) {
        pairs.push_back({ci, ni, probs[ni]});
      }
    }
  }
  std::sort(pairs.begin(), pairs.end(),
            [](const AssignPair& a, const AssignPair& b) { return a.prob > b.prob; });
  std::vector<bool> usedC(cands.size(), false);
  std::vector<bool> usedN(numNames, false);
  std::vector<std::tuple<size_t, size_t, float>> out;
  for (const auto& pr : pairs) {
    if (usedC[pr.ci] || usedN[pr.ni]) continue;
    usedC[pr.ci] = true;
    usedN[pr.ni] = true;
    out.emplace_back(pr.ni, pr.ci, pr.prob);
  }
  return out;
}

ChunkResult parseSingleChunk(Pnr2Engine& engine,
                             const std::string& rawChunk,
                             const std::string& flightDateIso,
                             const std::string& todayIso,
                             bool& okOut,
                             std::string& errOut) {
  ChunkResult res;
  const auto doc = Tokenizer::tokenize(rawChunk);
  if (doc.tokens.empty()) { okOut = true; return res; }

  Pnr2Engine::Prediction pred;
  if (!engine.inferTokens(doc.tokens, pred, errOut)) {
    okOut = false;
    return res;
  }
  okOut = true;

  auto rawSpanOf = [&](int32_t tStart, int32_t tEnd) -> std::pair<int32_t, int32_t> {
    return {doc.tokens[static_cast<size_t>(tStart)].start,
            doc.tokens[static_cast<size_t>(tEnd - 1)].end};
  };
  auto textOf = [&](const std::pair<int32_t, int32_t>& sp) {
    return sliceByUtf16(doc.raw, sp.first, sp.second);
  };

  struct NameEntry {
    Pnr2Engine::NeuralSpan span;
    std::pair<int32_t, int32_t> rawSpan;
    std::string fullName, surname, givenName;
    std::vector<std::string> reasons;
  };
  std::vector<NameEntry> names;
  std::vector<size_t> origNameToFiltered;
  std::vector<Pnr2Engine::NeuralSpan> titleSpans;
  std::vector<Pnr2Engine::NeuralSpan> docSpans;

  for (const auto& sp : pred.spans) {
    if (sp.labelId == 0) {
      const auto rs = rawSpanOf(sp.tStart, sp.tEnd);
      const std::string rawTxt = textOf(rs);
      std::string full, sur, giv;
      std::vector<std::string> reasons;
      const size_t slash = rawTxt.find('/');
      if (slash != std::string::npos) {
        sur = Tokenizer::cleanNameAscii(rawTxt.substr(0, slash));
        giv = Tokenizer::cleanNameAscii(rawTxt.substr(slash + 1));
        full = (!sur.empty() && !giv.empty()) ? (sur + " " + giv) : Tokenizer::cleanNameAscii(rawTxt);
      } else {
        full = Tokenizer::cleanNameAscii(rawTxt);
        const size_t spPos = full.find(' ');
        if (spPos != std::string::npos) {
          sur = full.substr(0, spPos);
          giv = full.substr(spPos + 1);
        }
      }
      if (full.empty()) {
        origNameToFiltered.push_back(SIZE_MAX);
        continue;
      }
      if (full.find(' ') == std::string::npos) reasons.push_back("SINGLE_WORD_NAME");
      origNameToFiltered.push_back(names.size());
      names.push_back({sp, rs, full, sur, giv, reasons});
    } else if (sp.labelId == 2) {
      titleSpans.push_back(sp);
    } else if (sp.labelId == 4) {
      docSpans.push_back(sp);
    } else if (sp.labelId == 5) {
      const auto rs = rawSpanOf(sp.tStart, sp.tEnd);
      res.unassigned.push_back({textOf(rs), rs.first, rs.second, "date_non_dob"});
    } else if (sp.labelId == 1) {
      const auto rs = rawSpanOf(sp.tStart, sp.tEnd);
      res.unassigned.push_back({textOf(rs), rs.first, rs.second, "noise"});
    }
  }

  auto filterProbs = [&](const std::vector<float>& probs) {
    std::vector<float> out(names.size() + 1, 0.0f);
    for (size_t oi = 0; oi < origNameToFiltered.size() && oi < probs.size(); ++oi) {
      const size_t fi = origNameToFiltered[oi];
      if (fi != SIZE_MAX) out[fi] = probs[oi];
    }
    if (probs.size() > origNameToFiltered.size()) {
      out[names.size()] = probs[origNameToFiltered.size()];
    }
    return out;
  };

  struct DobCand {
    Pnr2Engine::NeuralSpan span;
    std::pair<int32_t, int32_t> rawSpan;
    ParsedDate parsed;
    std::vector<float> probs;
  };
  struct DocCand {
    Pnr2Engine::NeuralSpan span;
    std::pair<int32_t, int32_t> rawSpan;
    ParsedDoc parsed;
    std::vector<float> probs;
  };
  std::vector<DobCand> validDobs, invalidDobs;
  std::vector<DocCand> validDocs;

  for (const auto& lk : pred.links) {
    const auto rs = rawSpanOf(lk.attrSpan.tStart, lk.attrSpan.tEnd);
    const std::string txt = textOf(rs);
    if (lk.attrKind == 1) {
      ParsedDate pd = parseDateSpan(txt, todayIso);
      if (!pd.iso.empty()) {
        validDobs.push_back({lk.attrSpan, rs, std::move(pd), filterProbs(lk.probs)});
      } else if (pd.notDob) {
        res.unassigned.push_back({txt, rs.first, rs.second, "date_non_dob"});
      } else {
        invalidDobs.push_back({lk.attrSpan, rs, std::move(pd), filterProbs(lk.probs)});
      }
    } else if (lk.attrKind == 2) {
      // Read optional Head 4 docType prediction (`0=UNKNOWN, 1=CCCD, 2=PASSPORT`) — ZERO passport cue regex!
      uint8_t modelDocType = 0;
      for (size_t di = 0; di < docSpans.size() && di < pred.docAttrs.size(); ++di) {
        if (docSpans[di].tStart == lk.attrSpan.tStart && pred.docAttrs[di].docTypeConf >= 0.70f) {
          modelDocType = pred.docAttrs[di].docType;
          break;
        }
      }
      ParsedDoc pdoc = parseDocSpan(txt, modelDocType);
      if (!pdoc.docCode.empty()) {
        validDocs.push_back({lk.attrSpan, rs, std::move(pdoc), filterProbs(lk.probs)});
      } else {
        const bool isPhone = std::find(pdoc.reasons.begin(), pdoc.reasons.end(), "PHONE_REJECTED_AS_DOC") != pdoc.reasons.end();
        res.unassigned.push_back({txt, rs.first, rs.second, isPhone ? "phone" : "noise"});
      }
    }
  }

  struct TitleRef {
    Pnr2Engine::NeuralSpan span;
    size_t attrIdx = 0;
    float linkConf = 0.0f;
  };
  struct Draft {
    std::vector<TitleRef> titles;
    bool hasDob = false;
    DobCand dob;
    float dobLinkConf = 0.0f;
    bool hasInvalidDob = false;
    bool hasDoc = false;
    DocCand doc;
    float docLinkConf = 0.0f;
  };
  std::vector<Draft> drafts(names.size());

  // Title links strictly from Head 3 Biaffine probabilities!
  for (const auto& lk : pred.links) {
    if (lk.attrKind != 0 || lk.targetNameIdx < 0) continue;
    const size_t oi = static_cast<size_t>(lk.targetNameIdx);
    if (oi >= origNameToFiltered.size()) continue;
    const size_t fi = origNameToFiltered[oi];
    if (fi == SIZE_MAX) continue;
    if (lk.conf < TAU_LINK_ACCEPT) continue;
    for (size_t ti = 0; ti < titleSpans.size(); ++ti) {
      if (titleSpans[ti].tStart == lk.attrSpan.tStart && ti < pred.titleAttrs.size()) {
        drafts[fi].titles.push_back({lk.attrSpan, ti, lk.conf});
        break;
      }
    }
  }

  std::vector<bool> dobAssigned(validDobs.size(), false);
  for (const auto& [ni, ci, prob] : assignOneToOne(validDobs, names.size())) {
    drafts[ni].hasDob = true;
    drafts[ni].dob = validDobs[ci];
    drafts[ni].dobLinkConf = prob;
    dobAssigned[ci] = true;
  }
  for (size_t ci = 0; ci < validDobs.size(); ++ci) {
    if (!dobAssigned[ci]) {
      const auto& rs = validDobs[ci].rawSpan;
      res.unassigned.push_back({textOf(rs), rs.first, rs.second, "date_non_dob"});
      res.warnings.insert("UNASSIGNED_TOKENS_DROPPED");
    }
  }
  for (const auto& [ni, ci, prob] : assignOneToOne(invalidDobs, names.size())) {
    if (!drafts[ni].hasDob) {
      drafts[ni].hasInvalidDob = true;
      res.warnings.insert("INVALID_DOB");
    }
  }
  std::vector<bool> docAssigned(validDocs.size(), false);
  for (const auto& [ni, ci, prob] : assignOneToOne(validDocs, names.size())) {
    drafts[ni].hasDoc = true;
    drafts[ni].doc = validDocs[ci];
    drafts[ni].docLinkConf = prob;
    docAssigned[ci] = true;
  }
  for (size_t ci = 0; ci < validDocs.size(); ++ci) {
    if (!docAssigned[ci]) {
      const auto& rs = validDocs[ci].rawSpan;
      res.unassigned.push_back({textOf(rs), rs.first, rs.second, "noise"});
      res.warnings.insert("UNASSIGNED_TOKENS_DROPPED");
    }
  }

  // Column paste: names listed on some lines, dates or documents on others. When a link to another line
  // jumps over someone else's name, row order alone decided the pairing, so every cross-line pair of
  // that kind goes to review. Pure geometry on model spans; the values themselves are not changed.
  auto lineOf = [&doc](int32_t tok) { return doc.tokens[static_cast<size_t>(tok)].lineIdx; };
  auto flagColumnPaste = [&](auto&& linkedSpan, auto&& reasonsOf) {
    bool columnPaste = false;
    std::vector<size_t> crossLine;
    for (size_t i = 0; i < names.size(); ++i) {
      const Pnr2Engine::NeuralSpan* attr = linkedSpan(drafts[i]);
      const int32_t nameTok = names[i].span.tStart;
      if (attr == nullptr || lineOf(attr->tStart) == lineOf(nameTok)) continue;
      crossLine.push_back(i);
      const auto [from, to] = std::minmax(nameTok, attr->tStart);
      for (size_t j = 0; j < names.size() && !columnPaste; ++j) {
        columnPaste = names[j].span.tStart > from && names[j].span.tStart < to;
      }
    }
    if (!columnPaste) return;
    for (const size_t i : crossLine) addUnique(reasonsOf(drafts[i]), "COLUMN_PASTE_REVIEW");
  };
  flagColumnPaste([](const Draft& d) { return d.hasDob ? &d.dob.span : nullptr; },
                  [](Draft& d) -> auto& { return d.dob.parsed.reasons; });
  flagColumnPaste([](const Draft& d) { return d.hasDoc ? &d.doc.span : nullptr; },
                  [](Draft& d) -> auto& { return d.doc.parsed.reasons; });

  // A name with nothing linked to it, in a message where other passengers do have a date or a document, is
  // usually not a passenger (a place, a company, chat words) or lost its data. Either way someone must look.
  const auto hasData = [](const Draft& d) { return d.hasDob || d.hasInvalidDob || d.hasDoc; };
  if (std::any_of(drafts.begin(), drafts.end(), hasData)) {
    for (size_t i = 0; i < names.size(); ++i) {
      if (!hasData(drafts[i])) addUnique(names[i].reasons, "LOW_CONFIDENCE");
    }
  }

  static constexpr const char* GENDER_STR[3] = {"", "M", "F"};
  static constexpr const char* TYPE_STR[4] = {"", "ADT", "CHD", "INF"};

  for (size_t i = 0; i < names.size(); ++i) {
    const auto& ne = names[i];
    const auto& d = drafts[i];
    Passenger px;
    int32_t minO = ne.rawSpan.first;
    int32_t maxO = ne.rawSpan.second;
    auto expand = [&](int32_t s, int32_t e) {
      if (s < minO) minO = s;
      if (e > maxO) maxO = e;
    };

    // 1. Name
    auto nReasons = ne.reasons;
    if (ne.span.confidence < TAU_BIO_ACCEPT) addUnique(nReasons, "LOW_CONFIDENCE");
    const std::string nSt = nReasons.empty() ? "accepted" : "review";
    px.fullName = {nSt, ne.fullName, "crf", ne.span.confidence, true, ne.rawSpan.first, ne.rawSpan.second, nReasons, {}};
    if (!ne.surname.empty()) px.surname = {nSt, ne.surname, "crf", ne.span.confidence, true, ne.rawSpan.first, ne.rawSpan.second, nReasons, {}};
    if (!ne.givenName.empty()) px.givenName = {nSt, ne.givenName, "crf", ne.span.confidence, true, ne.rawSpan.first, ne.rawSpan.second, nReasons, {}};

    // 2. DOB
    std::string resolvedDob;
    if (d.hasDob) {
      expand(d.dob.rawSpan.first, d.dob.rawSpan.second);
      auto dReasons = d.dob.parsed.reasons;
      if (d.dob.span.confidence < TAU_BIO_ACCEPT || d.dobLinkConf < TAU_LINK_ACCEPT) addUnique(dReasons, "LOW_CONFIDENCE");
      resolvedDob = d.dob.parsed.iso;
      px.birthday = {dReasons.empty() ? "accepted" : "review", resolvedDob, "crf",
                     std::min(d.dob.span.confidence, d.dobLinkConf), true,
                     d.dob.rawSpan.first, d.dob.rawSpan.second, dReasons, {}};
    } else if (d.hasInvalidDob) {
      px.birthday = {"review", "", "", 0.0, false, 0, 0, {"INVALID_DOB"}, {}};
    }

    // 3. TITLE attrs (highest linkConf wins; gender conflict flagged as review)
    std::string tGender, tType;
    double gConf = 0.0, tConf = 0.0;
    std::pair<int32_t, int32_t> gSpan{0, 0}, tSpan{0, 0};
    bool gConflict = false;
    auto sortedTitles = d.titles;
    std::sort(sortedTitles.begin(), sortedTitles.end(),
              [](const TitleRef& a, const TitleRef& b) { return a.linkConf > b.linkConf; });
    for (const auto& tr : sortedTitles) {
      const auto rs = rawSpanOf(tr.span.tStart, tr.span.tEnd);
      expand(rs.first, rs.second);
      const auto& attr = pred.titleAttrs[tr.attrIdx];
      if (attr.gender > 0 && attr.gender < 3 && attr.genderConf >= TAU_TITLE_ATTR) {
        const std::string gVal = GENDER_STR[attr.gender];
        if (tGender.empty()) {
          tGender = gVal;
          gConf = std::min(attr.genderConf, tr.linkConf);
          gSpan = rs;
        } else if (tGender != gVal) {
          gConflict = true;
        }
      }
      if (attr.type > 0 && attr.type < 4 && attr.typeConf >= TAU_TITLE_ATTR && tType.empty()) {
        tType = TYPE_STR[attr.type];
        tConf = std::min(attr.typeConf, tr.linkConf);
        tSpan = rs;
      }
    }

    // 4. Document + CCCD cross-checks
    std::string cccdGender;
    if (d.hasDoc) {
      expand(d.doc.rawSpan.first, d.doc.rawSpan.second);
      const auto& pd = d.doc.parsed;
      cccdGender = pd.cccdGender;
      auto docReasons = pd.reasons;
      if (d.doc.span.confidence < TAU_BIO_ACCEPT || d.docLinkConf < TAU_LINK_ACCEPT) addUnique(docReasons, "LOW_CONFIDENCE");
      if (pd.docType == "CCCD" && pd.cccdBirthYear > 0 && !resolvedDob.empty() &&
          std::stoi(resolvedDob.substr(0, 4)) != pd.cccdBirthYear) {
        addUnique(docReasons, "CCCD_DOB_MISMATCH");
        if (px.birthday.status != "missing") {
          px.birthday.status = "review";
          addUnique(px.birthday.reasons, "CCCD_DOB_MISMATCH");
        }
      }
      if (pd.docType == "CCCD" && !cccdGender.empty() && !tGender.empty() && tGender != cccdGender) {
        addUnique(docReasons, "CCCD_GENDER_MISMATCH");
      }
      const std::string docSt = docReasons.empty() ? "accepted" : "review";
      const double conf = std::min(d.doc.span.confidence, d.docLinkConf);
      px.documentType = {docSt, pd.docType, "crf", conf, true, d.doc.rawSpan.first, d.doc.rawSpan.second, docReasons, {}};
      px.documentCode = {docSt, pd.docCode, "crf", conf, true, d.doc.rawSpan.first, d.doc.rawSpan.second, docReasons, pd.alternatives};
    }

    // Gender field
    if (!tGender.empty()) {
      std::vector<std::string> gReasons;
      if (gConflict) addUnique(gReasons, "LOW_CONFIDENCE");
      if (!cccdGender.empty() && cccdGender != tGender) addUnique(gReasons, "CCCD_GENDER_MISMATCH");
      px.gender = {gReasons.empty() ? "accepted" : "review", tGender, "crf", gConf, true, gSpan.first, gSpan.second, gReasons, {}};
    } else if (!cccdGender.empty()) {
      // The CCCD number encodes the gender: as reliable as the number itself, so it follows its status.
      if (px.documentCode.status == "accepted") {
        px.gender = {"accepted", cccdGender, "cccd", px.documentCode.confidence, true, d.doc.rawSpan.first, d.doc.rawSpan.second, {}, {}};
      } else {
        px.gender = {"review", cccdGender, "cccd", 0.70, true, d.doc.rawSpan.first, d.doc.rawSpan.second, {"CCCD_INFERRED_GENDER"}, {}};
      }
    }

    // 5. Hard UTC age bounds
    const std::string ageType = resolvedDob.empty() ? "" : inferPaxTypeFromDob(resolvedDob, flightDateIso, todayIso);
    if (ageType == "OUT_OF_RANGE") {
      if (px.birthday.status != "missing") {
        px.birthday.status = "review";
        addUnique(px.birthday.reasons, "DOB_OUT_OF_RANGE");
      }
      if (!tType.empty()) {
        px.type = {"review", tType, "crf", 0.55, true, tSpan.first, tSpan.second, {"DOB_OUT_OF_RANGE"}, {}};
      }
    } else if (!ageType.empty()) {
      // The title head labels every general child title (`be`, `em be`, `mstr`, `miss`) CHD, so CHD next
      // to an infant DOB is not a contradiction: the DOB decides. INF is specific and still conflicts.
      const bool childTitleForInfant = tType == "CHD" && ageType == "INF";
      if (!tType.empty() && tType != ageType && !childTitleForInfant) {
        px.type = {"review", ageType, "derived", 0.65, true, tSpan.first, tSpan.second, {"PAX_TYPE_AGE_MISMATCH"}, {tType}};
      } else {
        const int cccdYear = (d.hasDoc && d.doc.parsed.docType == "CCCD") ? d.doc.parsed.cccdBirthYear : 0;
        const bool cccdSameAgeType =
            cccdYear > 0 &&
            inferPaxTypeFromDob(std::to_string(cccdYear) + "-01-01", flightDateIso, todayIso) == ageType &&
            inferPaxTypeFromDob(std::to_string(cccdYear) + "-12-31", flightDateIso, todayIso) == ageType;
        std::vector<std::string> tReasons;
        if (px.birthday.status == "review") {
          for (const auto& r : px.birthday.reasons) {
            if (r == "CCCD_DOB_MISMATCH" && cccdSameAgeType) continue;
            addUnique(tReasons, r);
          }
        }
        px.type = {tReasons.empty() ? "accepted" : "review", ageType, "derived",
                   tReasons.empty() ? 0.98 : 0.65, true,
                   px.birthday.spanStart, px.birthday.spanEnd, tReasons, {}};
      }
    } else if (!tType.empty()) {
      px.type = {"accepted", tType, "crf", tConf, true, tSpan.first, tSpan.second, {}, {}};
    }

    px.sourceStart = minO;
    px.sourceEnd = maxO;
    px.needsReview = d.hasInvalidDob;
    std::set<std::string> pw;
    for (const Field* fp : {&px.fullName, &px.surname, &px.givenName, &px.gender, &px.type, &px.birthday, &px.documentType, &px.documentCode}) {
      for (const auto& r : fp->reasons) { pw.insert(r); res.warnings.insert(r); }
      if (fp->status == "review") px.needsReview = true;
    }
    px.warnings.assign(pw.begin(), pw.end());
    res.passengers.push_back(std::move(px));
  }

  return res;
}

void appendFieldJson(std::string& out, const Field& f) {
  out.append("{\"status\":");
  appendJsonString(out, f.status);
  if (!f.value.empty()) { out.append(",\"value\":"); appendJsonString(out, f.value); }
  if (!f.source.empty()) { out.append(",\"source\":"); appendJsonString(out, f.source); }
  if (f.status != "missing" && f.confidence > 0.0) { out.append(",\"confidence\":"); appendJsonFloat(out, f.confidence); }
  if (f.hasSpan) {
    out.append(",\"span\":[");
    out.append(std::to_string(f.spanStart));
    out.push_back(',');
    out.append(std::to_string(f.spanEnd));
    out.push_back(']');
  }
  if (!f.alternatives.empty()) {
    out.append(",\"alternatives\":[");
    for (size_t i = 0; i < f.alternatives.size(); ++i) {
      if (i > 0) out.push_back(',');
      appendJsonString(out, f.alternatives[i]);
    }
    out.push_back(']');
  }
  out.append(",\"reasons\":[");
  for (size_t i = 0; i < f.reasons.size(); ++i) {
    if (i > 0) out.push_back(',');
    appendJsonString(out, f.reasons[i]);
  }
  out.append("]}");
}

std::string serializeResultJson(const ChunkResult& res, double totalMs) {
  std::string out;
  out.reserve(512 + res.passengers.size() * 512);
  out.append("{\"passengers\":[");
  for (size_t i = 0; i < res.passengers.size(); ++i) {
    if (i > 0) out.push_back(',');
    const auto& p = res.passengers[i];
    out.append("{\"fields\":{");
    out.append("\"fullName\":"); appendFieldJson(out, p.fullName);
    out.append(",\"surname\":"); appendFieldJson(out, p.surname);
    out.append(",\"givenName\":"); appendFieldJson(out, p.givenName);
    out.append(",\"gender\":"); appendFieldJson(out, p.gender);
    out.append(",\"type\":"); appendFieldJson(out, p.type);
    out.append(",\"birthday\":"); appendFieldJson(out, p.birthday);
    out.append(",\"documentType\":"); appendFieldJson(out, p.documentType);
    out.append(",\"documentCode\":"); appendFieldJson(out, p.documentCode);
    out.append("},\"data\":{");
    bool firstD = true;
    auto maybeData = [&](const char* k, const Field& f) {
      if (f.status == "accepted" && !f.value.empty()) {
        if (!firstD) out.push_back(',');
        firstD = false;
        out.push_back('"'); out.append(k); out.append("\":");
        appendJsonString(out, f.value);
      }
    };
    maybeData("fullName", p.fullName);
    maybeData("surname", p.surname);
    maybeData("givenName", p.givenName);
    maybeData("gender", p.gender);
    maybeData("type", p.type);
    maybeData("birthday", p.birthday);
    maybeData("documentType", p.documentType);
    maybeData("documentCode", p.documentCode);
    out.append("},\"needsReview\":");
    out.append(p.needsReview ? "true" : "false");
    out.append(",\"sourceSpan\":[");
    out.append(std::to_string(p.sourceStart));
    out.push_back(',');
    out.append(std::to_string(p.sourceEnd));
    out.append("],\"warnings\":[");
    for (size_t w = 0; w < p.warnings.size(); ++w) {
      if (w > 0) out.push_back(',');
      appendJsonString(out, p.warnings[w]);
    }
    out.append("]}");
  }
  out.append("],\"unassigned\":[");
  for (size_t i = 0; i < res.unassigned.size(); ++i) {
    if (i > 0) out.push_back(',');
    const auto& u = res.unassigned[i];
    out.append("{\"text\":"); appendJsonString(out, u.text);
    out.append(",\"span\":[");
    out.append(std::to_string(u.start)); out.push_back(','); out.append(std::to_string(u.end));
    out.append("],\"kind\":"); appendJsonString(out, u.kind);
    out.push_back('}');
  }
  out.append("],\"warnings\":[");
  size_t wi = 0;
  for (const auto& w : res.warnings) {
    if (wi++ > 0) out.push_back(',');
    appendJsonString(out, w);
  }
  out.append("],\"engine\":\"neural\",\"nativeMs\":");
  appendJsonFloat(out, totalMs);
  out.push_back('}');
  return out;
}

// Split raw UTF-8 text on line boundaries using real `Tokenizer::tokenize()` counts (<= 512 tokens)
struct TextChunk {
  std::string text;
  int32_t utf16Offset = 0;
};

int32_t countUtf16Units(const std::string& s, size_t startByte, size_t endByte) noexcept {
  int32_t units = 0;
  size_t pos = startByte;
  while (pos < endByte && pos < s.size()) {
    const uint32_t cp = Tokenizer::nextUtf8(s, pos);
    units += cp > 0xFFFFU ? 2 : 1;
  }
  return units;
}

std::vector<TextChunk> splitIntoChunks(const std::string& raw) {
  std::vector<TextChunk> chunks;
  std::vector<std::pair<size_t, size_t>> lines; // [startByte, endByte) including newline
  size_t pos = 0;
  while (pos < raw.size()) {
    const size_t start = pos;
    while (pos < raw.size() && raw[pos] != '\n') pos++;
    if (pos < raw.size() && raw[pos] == '\n') pos++;
    lines.emplace_back(start, pos);
  }

  size_t curStart = 0, curEnd = 0, curToks = 0;
  int32_t curU16 = 0, runningU16 = 0;

  auto flush = [&](size_t s, size_t e, int32_t u16Off) {
    if (e <= s) return;
    const std::string slice = raw.substr(s, e - s);
    if (trimAscii(slice).empty()) return;
    const auto tk = Tokenizer::tokenize(slice);
    if (tk.tokens.size() <= HARD_MAX_TOKENS) {
      chunks.push_back({slice, u16Off});
      return;
    }
    // Single line > 512 tokens -> split cleanly at token boundaries
    int32_t segStartU16 = 0;
    for (size_t i = MAX_CHUNK_TOKENS; i < tk.tokens.size(); i += MAX_CHUNK_TOKENS) {
      const int32_t segEndU16 = tk.tokens[i].start;
      const std::string part = sliceByUtf16(slice, segStartU16, segEndU16);
      if (!trimAscii(part).empty()) chunks.push_back({part, u16Off + segStartU16});
      segStartU16 = segEndU16;
    }
    const std::string tail = sliceByUtf16(slice, segStartU16, countUtf16Units(slice, 0, slice.size()));
    if (!trimAscii(tail).empty()) chunks.push_back({tail, u16Off + segStartU16});
  };

  for (const auto& [ls, le] : lines) {
    const std::string ln = raw.substr(ls, le - ls);
    const size_t lineToks = trimAscii(ln).empty() ? 1 : (Tokenizer::tokenize(ln).tokens.size() + 1);
    const int32_t lineU16 = countUtf16Units(raw, ls, le);
    if (curToks > 0 && curToks + lineToks > MAX_CHUNK_TOKENS) {
      flush(curStart, curEnd, curU16);
      curStart = ls;
      curU16 = runningU16;
      curToks = 0;
    }
    curEnd = le;
    curToks += lineToks;
    runningU16 += lineU16;
  }
  flush(curStart, curEnd, curU16);
  return chunks;
}

} // namespace

std::string parseToJson(Pnr2Engine& engine,
                        const std::string& rawText,
                        const std::string& flightDateIso,
                        const std::string& todayIso) {
  const auto t0 = std::chrono::steady_clock::now();
  if (!engine.isModelLoaded()) {
    return Pnr2Engine::makeErrorJson("Model not loaded");
  }
  int tmpY = 0, tmpM = 0, tmpD = 0;
  const std::string today = (!todayIso.empty() && parseIsoYmd(todayIso, tmpY, tmpM, tmpD))
                                ? todayIso
                                : getDefaultTodayIso();
  const std::string flight = (!flightDateIso.empty() && parseIsoYmd(flightDateIso, tmpY, tmpM, tmpD))
                                 ? flightDateIso
                                 : today;

  if (trimAscii(rawText).empty()) {
    ChunkResult empty;
    const auto t1 = std::chrono::steady_clock::now();
    return serializeResultJson(empty, std::chrono::duration<double, std::milli>(t1 - t0).count());
  }

  const auto chunks = splitIntoChunks(rawText);
  ChunkResult merged;
  for (const auto& ch : chunks) {
    bool ok = false;
    std::string err;
    ChunkResult sub = parseSingleChunk(engine, ch.text, flight, today, ok, err);
    if (!ok) return Pnr2Engine::makeErrorJson(err);
    for (auto& p : sub.passengers) {
      shiftField(p.fullName, ch.utf16Offset);
      shiftField(p.surname, ch.utf16Offset);
      shiftField(p.givenName, ch.utf16Offset);
      shiftField(p.gender, ch.utf16Offset);
      shiftField(p.type, ch.utf16Offset);
      shiftField(p.birthday, ch.utf16Offset);
      shiftField(p.documentType, ch.utf16Offset);
      shiftField(p.documentCode, ch.utf16Offset);
      p.sourceStart += ch.utf16Offset;
      p.sourceEnd += ch.utf16Offset;
      merged.passengers.push_back(std::move(p));
    }
    for (auto& u : sub.unassigned) {
      u.start += ch.utf16Offset;
      u.end += ch.utf16Offset;
      merged.unassigned.push_back(std::move(u));
    }
    merged.warnings.insert(sub.warnings.begin(), sub.warnings.end());
  }
  std::sort(merged.passengers.begin(), merged.passengers.end(),
            [](const Passenger& a, const Passenger& b) {
              return a.sourceStart != b.sourceStart ? a.sourceStart < b.sourceStart : a.sourceEnd < b.sourceEnd;
            });

  const auto t1 = std::chrono::steady_clock::now();
  return serializeResultJson(merged, std::chrono::duration<double, std::milli>(t1 - t0).count());
}

} // namespace NativeParser

} // namespace margelo::nitro::datacomvn_tinyaeroner
