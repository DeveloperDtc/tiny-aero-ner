#include "Tokenizer.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <unordered_map>

namespace margelo::nitro::datacomvn_tinyaeroner {

namespace Tokenizer {

namespace {

// ============================================================================
// UTF-8 helpers
// ============================================================================

inline uint32_t utf16Units(uint32_t cp) noexcept {
  return cp > 0xFFFFU ? 2U : 1U;
}

inline bool isZeroWidth(uint32_t cp) noexcept {
  return (cp >= 0x200BU && cp <= 0x200DU) || cp == 0xFEFFU || cp == 0x2060U;
}

inline bool isNbspSpace(uint32_t cp) noexcept {
  return cp == 0x00A0U || cp == 0x2002U || cp == 0x2003U || cp == 0x2009U;
}

inline bool isSmartDash(uint32_t cp) noexcept {
  return cp == 0x2013U || cp == 0x2014U || cp == 0x2212U;
}

inline bool isSmartQuote(uint32_t cp) noexcept {
  return cp == 0x2018U || cp == 0x2019U || cp == 0x02BCU;
}

inline bool isWhitespace(uint32_t cp) noexcept {
  return cp == ' ' || cp == '\t' || cp == '\n' || cp == '\r' || cp == '\f' || cp == '\v' ||
         isNbspSpace(cp) || cp == 0x200AU || cp == 0x202FU || cp == 0x205FU || cp == 0x3000U ||
         cp == 0x1680U || (cp >= 0x2000U && cp <= 0x2008U) || cp == 0x2028U || cp == 0x2029U;
}

inline bool isCombiningMark(uint32_t cp) noexcept {
  return (cp >= 0x0300U && cp <= 0x036FU) || (cp >= 0x1AB0U && cp <= 0x1AFFU) ||
         (cp >= 0x1DC0U && cp <= 0x1DFFU) || (cp >= 0x20D0U && cp <= 0x20FFU) ||
         (cp >= 0xFE00U && cp <= 0xFE0FU) || (cp >= 0xFE20U && cp <= 0xFE2FU);
}

inline bool isAsciiDigit(uint32_t cp) noexcept {
  return cp >= '0' && cp <= '9';
}

// ============================================================================
// Complete Vietnamese Latin Unicode table (fold, case, NFD->NFC compose)
// ============================================================================

struct VnCharInfo {
  char ascii = 0; // lowercase base letter ('a'..'z', 'd' for đ/Đ)
  bool isUpper = false;
};

struct UnicodeTables {
  std::unordered_map<uint32_t, VnCharInfo> letters;
  std::unordered_map<uint64_t, uint32_t> nfcCompose;

  UnicodeTables() {
    auto addPair = [this](uint32_t lo, uint32_t hi, char ascii) {
      letters[lo] = VnCharInfo{ascii, false};
      letters[hi] = VnCharInfo{ascii, true};
    };
    auto addComp = [this](uint32_t base, uint32_t mark, uint32_t res) {
      nfcCompose[(static_cast<uint64_t>(base) << 32U) | mark] = res;
    };

    // ASCII a-z / A-Z
    for (uint32_t i = 0; i < 26; ++i) {
      addPair('a' + i, 'A' + i, static_cast<char>('a' + i));
    }
    // Vietnamese đ / Đ
    addPair(0x0111U, 0x0110U, 'd');

    // Vietnamese precomposed vowels (exact mirror of Pnr2Engine.cpp)
    struct VnEntry { uint32_t lo; uint32_t hi; char ascii; };
    static constexpr VnEntry VN[] = {
        {0x00E0, 0x00C0, 'a'}, {0x00E1, 0x00C1, 'a'}, {0x1EA3, 0x1EA2, 'a'}, {0x00E3, 0x00C3, 'a'}, {0x1EA1, 0x1EA0, 'a'},
        {0x0103, 0x0102, 'a'}, {0x1EB1, 0x1EB0, 'a'}, {0x1EAF, 0x1EAE, 'a'}, {0x1EB3, 0x1EB2, 'a'}, {0x1EB5, 0x1EB4, 'a'}, {0x1EB7, 0x1EB6, 'a'},
        {0x00E2, 0x00C2, 'a'}, {0x1EA7, 0x1EA6, 'a'}, {0x1EA5, 0x1EA4, 'a'}, {0x1EA9, 0x1EA8, 'a'}, {0x1EAB, 0x1EAA, 'a'}, {0x1EAD, 0x1EAC, 'a'},
        {0x00E8, 0x00C8, 'e'}, {0x00E9, 0x00C9, 'e'}, {0x1EBB, 0x1EBA, 'e'}, {0x1EBD, 0x1EBC, 'e'}, {0x1EB9, 0x1EB8, 'e'},
        {0x00EA, 0x00CA, 'e'}, {0x1EC1, 0x1EC0, 'e'}, {0x1EBF, 0x1EBE, 'e'}, {0x1EC3, 0x1EC2, 'e'}, {0x1EC5, 0x1EC4, 'e'}, {0x1EC7, 0x1EC6, 'e'},
        {0x00EC, 0x00CC, 'i'}, {0x00ED, 0x00CD, 'i'}, {0x1EC9, 0x1EC8, 'i'}, {0x0129, 0x0128, 'i'}, {0x1ECB, 0x1ECA, 'i'},
        {0x00F2, 0x00D2, 'o'}, {0x00F3, 0x00D3, 'o'}, {0x1ECF, 0x1ECE, 'o'}, {0x00F5, 0x00D5, 'o'}, {0x1ECD, 0x1ECC, 'o'},
        {0x00F4, 0x00D4, 'o'}, {0x1ED3, 0x1ED2, 'o'}, {0x1ED1, 0x1ED0, 'o'}, {0x1ED5, 0x1ED4, 'o'}, {0x1ED7, 0x1ED6, 'o'}, {0x1ED9, 0x1ED8, 'o'},
        {0x01A1, 0x01A0, 'o'}, {0x1EDD, 0x1EDC, 'o'}, {0x1EDB, 0x1EDA, 'o'}, {0x1EDF, 0x1EDE, 'o'}, {0x1EE1, 0x1EE0, 'o'}, {0x1EE3, 0x1EE2, 'o'},
        {0x00F9, 0x00D9, 'u'}, {0x00FA, 0x00DA, 'u'}, {0x1EE7, 0x1EE6, 'u'}, {0x0169, 0x0168, 'u'}, {0x1EE5, 0x1EE4, 'u'},
        {0x01B0, 0x01AF, 'u'}, {0x1EEB, 0x1EEA, 'u'}, {0x1EE9, 0x1EE8, 'u'}, {0x1EED, 0x1EEC, 'u'}, {0x1EEF, 0x1EEE, 'u'}, {0x1EF1, 0x1EF0, 'u'},
        {0x1EF3, 0x1EF2, 'y'}, {0x00FD, 0x00DD, 'y'}, {0x1EF7, 0x1EF6, 'y'}, {0x1EF9, 0x1EF8, 'y'}, {0x1EF5, 0x1EF4, 'y'},
    };
    for (const auto& e : VN) addPair(e.lo, e.hi, e.ascii);

    // Common European Latin letters for foreign traveler names
    static constexpr VnEntry EU[] = {
        {0x00E4, 0x00C4, 'a'}, {0x00E5, 0x00C5, 'a'}, {0x00E6, 0x00C6, 'a'},
        {0x00E7, 0x00C7, 'c'}, {0x00EB, 0x00CB, 'e'}, {0x00EF, 0x00CF, 'i'},
        {0x00F1, 0x00D1, 'n'}, {0x00F6, 0x00D6, 'o'}, {0x00F8, 0x00D8, 'o'},
        {0x00FC, 0x00DC, 'u'},
    };
    for (const auto& e : EU) addPair(e.lo, e.hi, e.ascii);

    // NFD -> NFC composition table for Vietnamese diacritics
    // Tone marks: grave 0x0300, acute 0x0301, hook 0x0309, tilde 0x0303, dot 0x0323
    // Modifiers: circumflex 0x0302, breve 0x0306, horn 0x031B
    struct CompRow { uint32_t base; uint32_t m; uint32_t out; };
    static constexpr CompRow COMP[] = {
        // a / A
        {'a', 0x0300, 0x00E0}, {'a', 0x0301, 0x00E1}, {'a', 0x0309, 0x1EA3}, {'a', 0x0303, 0x00E3}, {'a', 0x0323, 0x1EA1},
        {'A', 0x0300, 0x00C0}, {'A', 0x0301, 0x00C1}, {'A', 0x0309, 0x1EA2}, {'A', 0x0303, 0x00C3}, {'A', 0x0323, 0x1EA0},
        {'a', 0x0306, 0x0103}, {'A', 0x0306, 0x0102}, {'a', 0x0302, 0x00E2}, {'A', 0x0302, 0x00C2},
        {0x0103, 0x0300, 0x1EB1}, {0x0103, 0x0301, 0x1EAF}, {0x0103, 0x0309, 0x1EB3}, {0x0103, 0x0303, 0x1EB5}, {0x0103, 0x0323, 0x1EB7},
        {0x0102, 0x0300, 0x1EB0}, {0x0102, 0x0301, 0x1EAE}, {0x0102, 0x0309, 0x1EB2}, {0x0102, 0x0303, 0x1EB4}, {0x0102, 0x0323, 0x1EB6},
        {0x00E2, 0x0300, 0x1EA7}, {0x00E2, 0x0301, 0x1EA5}, {0x00E2, 0x0309, 0x1EA9}, {0x00E2, 0x0303, 0x1EAB}, {0x00E2, 0x0323, 0x1EAD},
        {0x00C2, 0x0300, 0x1EA6}, {0x00C2, 0x0301, 0x1EA4}, {0x00C2, 0x0309, 0x1EA8}, {0x00C2, 0x0303, 0x1EAA}, {0x00C2, 0x0323, 0x1EAC},
        // e / E
        {'e', 0x0300, 0x00E8}, {'e', 0x0301, 0x00E9}, {'e', 0x0309, 0x1EBB}, {'e', 0x0303, 0x1EBD}, {'e', 0x0323, 0x1EB9},
        {'E', 0x0300, 0x00C8}, {'E', 0x0301, 0x00C9}, {'E', 0x0309, 0x1EBA}, {'E', 0x0303, 0x1EBC}, {'E', 0x0323, 0x1EB8},
        {'e', 0x0302, 0x00EA}, {'E', 0x0302, 0x00CA},
        {0x00EA, 0x0300, 0x1EC1}, {0x00EA, 0x0301, 0x1EBF}, {0x00EA, 0x0309, 0x1EC3}, {0x00EA, 0x0303, 0x1EC5}, {0x00EA, 0x0323, 0x1EC7},
        {0x00CA, 0x0300, 0x1EC0}, {0x00CA, 0x0301, 0x1EBE}, {0x00CA, 0x0309, 0x1EC2}, {0x00CA, 0x0303, 0x1EC4}, {0x00CA, 0x0323, 0x1EC6},
        // i / I
        {'i', 0x0300, 0x00EC}, {'i', 0x0301, 0x00ED}, {'i', 0x0309, 0x1EC9}, {'i', 0x0303, 0x0129}, {'i', 0x0323, 0x1ECB},
        {'I', 0x0300, 0x00CC}, {'I', 0x0301, 0x00CD}, {'I', 0x0309, 0x1EC8}, {'I', 0x0303, 0x0128}, {'I', 0x0323, 0x1ECA},
        // o / O
        {'o', 0x0300, 0x00F2}, {'o', 0x0301, 0x00F3}, {'o', 0x0309, 0x1ECF}, {'o', 0x0303, 0x00F5}, {'o', 0x0323, 0x1ECD},
        {'O', 0x0300, 0x00D2}, {'O', 0x0301, 0x00D3}, {'O', 0x0309, 0x1ECE}, {'O', 0x0303, 0x00D5}, {'O', 0x0323, 0x1ECC},
        {'o', 0x0302, 0x00F4}, {'O', 0x0302, 0x00D4}, {'o', 0x031B, 0x01A1}, {'O', 0x031B, 0x01A0},
        {0x00F4, 0x0300, 0x1ED3}, {0x00F4, 0x0301, 0x1ED1}, {0x00F4, 0x0309, 0x1ED5}, {0x00F4, 0x0303, 0x1ED7}, {0x00F4, 0x0323, 0x1ED9},
        {0x00D4, 0x0300, 0x1ED2}, {0x00D4, 0x0301, 0x1ED0}, {0x00D4, 0x0309, 0x1ED4}, {0x00D4, 0x0303, 0x1ED6}, {0x00D4, 0x0323, 0x1ED8},
        {0x01A1, 0x0300, 0x1EDD}, {0x01A1, 0x0301, 0x1EDB}, {0x01A1, 0x0309, 0x1EDF}, {0x01A1, 0x0303, 0x1EE1}, {0x01A1, 0x0323, 0x1EE3},
        {0x01A0, 0x0300, 0x1EDC}, {0x01A0, 0x0301, 0x1EDA}, {0x01A0, 0x0309, 0x1EDE}, {0x01A0, 0x0303, 0x1EE0}, {0x01A0, 0x0323, 0x1EE2},
        // u / U
        {'u', 0x0300, 0x00F9}, {'u', 0x0301, 0x00FA}, {'u', 0x0309, 0x1EE7}, {'u', 0x0303, 0x0169}, {'u', 0x0323, 0x1EE5},
        {'U', 0x0300, 0x00D9}, {'U', 0x0301, 0x00DA}, {'U', 0x0309, 0x1EE6}, {'U', 0x0303, 0x0168}, {'U', 0x0323, 0x1EE4},
        {'u', 0x031B, 0x01B0}, {'U', 0x031B, 0x01AF},
        {0x01B0, 0x0300, 0x1EEB}, {0x01B0, 0x0301, 0x1EE9}, {0x01B0, 0x0309, 0x1EED}, {0x01B0, 0x0303, 0x1EEF}, {0x01B0, 0x0323, 0x1EF1},
        {0x01AF, 0x0300, 0x1EEA}, {0x01AF, 0x0301, 0x1EE8}, {0x01AF, 0x0309, 0x1EEC}, {0x01AF, 0x0303, 0x1EEE}, {0x01AF, 0x0323, 0x1EF0},
        // Reverse canonical NFD order (CCC=220 dot below before CCC=230 circumflex/breve, common on iOS/macOS)
        {0x1EA1, 0x0302, 0x1EAD}, {0x1EA0, 0x0302, 0x1EAC},
        {0x1EA1, 0x0306, 0x1EB7}, {0x1EA0, 0x0306, 0x1EB6},
        {0x1EB9, 0x0302, 0x1EC7}, {0x1EB8, 0x0302, 0x1EC6},
        {0x1ECD, 0x0302, 0x1ED9}, {0x1ECC, 0x0302, 0x1ED8},
        // y / Y
        {'y', 0x0300, 0x1EF3}, {'y', 0x0301, 0x00FD}, {'y', 0x0309, 0x1EF7}, {'y', 0x0303, 0x1EF9}, {'y', 0x0323, 0x1EF5},
        {'Y', 0x0300, 0x1EF2}, {'Y', 0x0301, 0x00DD}, {'Y', 0x0309, 0x1EF6}, {'Y', 0x0303, 0x1EF8}, {'Y', 0x0323, 0x1EF4},
    };
    for (const auto& r : COMP) addComp(r.base, r.m, r.out);
    // Common European NFD -> NFC pairs
    addComp('a', 0x0308, 0x00E4); addComp('A', 0x0308, 0x00C4);
    addComp('e', 0x0308, 0x00EB); addComp('E', 0x0308, 0x00CB);
    addComp('i', 0x0308, 0x00EF); addComp('I', 0x0308, 0x00CF);
    addComp('n', 0x0303, 0x00F1); addComp('N', 0x0303, 0x00D1);
    addComp('o', 0x0308, 0x00F6); addComp('O', 0x0308, 0x00D6);
    addComp('u', 0x0308, 0x00FC); addComp('U', 0x0308, 0x00DC);
    addComp('c', 0x0327, 0x00E7); addComp('C', 0x0327, 0x00C7);
  }
};

const UnicodeTables& tables() {
  static const UnicodeTables t;
  return t;
}

inline bool isLetter(uint32_t cp) noexcept {
  if ((cp >= 'a' && cp <= 'z') || (cp >= 'A' && cp <= 'Z')) return true;
  if (tables().letters.find(cp) != tables().letters.end()) return true;
  // Broad Latin Extended / Cyrillic / Greek / CJK / Hangul / Kana letter ranges
  return (cp >= 0x00C0U && cp <= 0x024FU && cp != 0x00D7U && cp != 0x00F7U) ||
         (cp >= 0x1E00U && cp <= 0x1EFFU) ||
         (cp >= 0x0400U && cp <= 0x04FFU) ||
         (cp >= 0x0370U && cp <= 0x03FFU) ||
         (cp >= 0x3040U && cp <= 0x30FFU) ||
         (cp >= 0x4E00U && cp <= 0x9FFFU) ||
         (cp >= 0xAC00U && cp <= 0xD7AFU);
}

inline bool isLetterOrMark(uint32_t cp) noexcept {
  return isLetter(cp) || isCombiningMark(cp);
}

Pnr2Engine::TokenCasing detectCasing(const std::string& clean) {
  const auto& tbl = tables().letters;
  size_t pos = 0;
  size_t total = 0;
  size_t uppers = 0;
  size_t lowers = 0;
  bool firstUpper = false;
  while (pos < clean.size()) {
    const uint32_t cp = nextUtf8(clean, pos);
    auto it = tbl.find(cp);
    if (it == tbl.end()) continue;
    if (total == 0) firstUpper = it->second.isUpper;
    total++;
    if (it->second.isUpper) uppers++;
    else lowers++;
  }
  if (total == 0) return Pnr2Engine::TokenCasing::None;
  if (uppers == total) return Pnr2Engine::TokenCasing::Upper;
  if (lowers == total) return Pnr2Engine::TokenCasing::Lower;
  if (firstUpper && lowers == total - 1 && total > 1) return Pnr2Engine::TokenCasing::Title;
  return Pnr2Engine::TokenCasing::Mixed;
}

bool isGdsUnmergeable(const std::string& combined) {
  // Matches `^(?:NM\d+|\d+)[A-Za-zÀ-ỹ]{2,}$`
  size_t i = 0;
  const size_t n = combined.size();
  if (n >= 3 && (combined[0] == 'N' || combined[0] == 'n') &&
      (combined[1] == 'M' || combined[1] == 'm') && isAsciiDigit(static_cast<uint8_t>(combined[2]))) {
    i = 3;
    while (i < n && isAsciiDigit(static_cast<uint8_t>(combined[i]))) i++;
  } else if (n >= 2 && isAsciiDigit(static_cast<uint8_t>(combined[0]))) {
    i = 1;
    while (i < n && isAsciiDigit(static_cast<uint8_t>(combined[i]))) i++;
  } else {
    return false;
  }
  size_t letterCount = 0;
  while (i < n) {
    const uint32_t cp = nextUtf8(combined, i);
    if (!isLetter(cp)) return false;
    letterCount++;
  }
  return letterCount >= 2;
}

} // namespace

uint32_t nextUtf8(const std::string& s, size_t& pos) noexcept {
  const size_t n = s.size();
  if (pos >= n) return 0;
  const uint8_t b0 = static_cast<uint8_t>(s[pos++]);
  if (b0 < 0x80U) return b0;
  if ((b0 & 0xE0U) == 0xC0U && pos < n) {
    const uint8_t b1 = static_cast<uint8_t>(s[pos]);
    if ((b1 & 0xC0U) == 0x80U) {
      ++pos;
      const uint32_t cp = ((b0 & 0x1FU) << 6U) | (b1 & 0x3FU);
      if (cp >= 0x80U) return cp;
    }
    return 0xFFFDU;
  }
  if ((b0 & 0xF0U) == 0xE0U && pos + 1 < n) {
    const uint8_t b1 = static_cast<uint8_t>(s[pos]);
    const uint8_t b2 = static_cast<uint8_t>(s[pos + 1]);
    if ((b1 & 0xC0U) == 0x80U && (b2 & 0xC0U) == 0x80U) {
      pos += 2;
      const uint32_t cp = ((b0 & 0x0FU) << 12U) | ((b1 & 0x3FU) << 6U) | (b2 & 0x3FU);
      if (cp >= 0x800U) return cp;
    }
    return 0xFFFDU;
  }
  if ((b0 & 0xF8U) == 0xF0U && pos + 2 < n) {
    const uint8_t b1 = static_cast<uint8_t>(s[pos]);
    const uint8_t b2 = static_cast<uint8_t>(s[pos + 1]);
    const uint8_t b3 = static_cast<uint8_t>(s[pos + 2]);
    if ((b1 & 0xC0U) == 0x80U && (b2 & 0xC0U) == 0x80U && (b3 & 0xC0U) == 0x80U) {
      pos += 3;
      const uint32_t cp = ((b0 & 0x07U) << 18U) | ((b1 & 0x3FU) << 12U) | ((b2 & 0x3FU) << 6U) | (b3 & 0x3FU);
      if (cp >= 0x10000U && cp <= 0x10FFFFU) return cp;
    }
    return 0xFFFDU;
  }
  return 0xFFFDU;
}

void appendUtf8(std::string& out, uint32_t cp) {
  if (cp < 0x80U) {
    out.push_back(static_cast<char>(cp));
  } else if (cp < 0x800U) {
    out.push_back(static_cast<char>(0xC0U | (cp >> 6U)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else if (cp < 0x10000U) {
    out.push_back(static_cast<char>(0xE0U | (cp >> 12U)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else if (cp <= 0x10FFFFU) {
    out.push_back(static_cast<char>(0xF0U | (cp >> 18U)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else {
    out.append("\xEF\xBF\xBD");
  }
}

std::string foldAscii(const std::string& input) {
  const auto& tbl = tables().letters;
  std::string out;
  out.reserve(input.size());
  size_t pos = 0;
  while (pos < input.size()) {
    const uint32_t cp = nextUtf8(input, pos);
    if (isCombiningMark(cp)) continue;
    auto it = tbl.find(cp);
    if (it != tbl.end()) {
      out.push_back(it->second.ascii);
    } else if (cp < 0x80U) {
      out.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(cp))));
    } else {
      appendUtf8(out, cp);
    }
  }
  return out;
}

std::string toAsciiUpper(const std::string& input) {
  const auto& tbl = tables().letters;
  std::string out;
  out.reserve(input.size());
  size_t pos = 0;
  while (pos < input.size()) {
    const uint32_t cp = nextUtf8(input, pos);
    if (isCombiningMark(cp)) continue;
    auto it = tbl.find(cp);
    if (it != tbl.end()) {
      out.push_back(static_cast<char>(std::toupper(static_cast<unsigned char>(it->second.ascii))));
    } else if (cp < 0x80U) {
      out.push_back(static_cast<char>(std::toupper(static_cast<unsigned char>(cp))));
    } else {
      appendUtf8(out, cp);
    }
  }
  return out;
}

std::string cleanNameAscii(const std::string& input) {
  const std::string up = toAsciiUpper(input);
  std::string out;
  out.reserve(up.size());
  bool prevSpace = true;
  for (char ch : up) {
    if (ch >= 'A' && ch <= 'Z') {
      out.push_back(ch);
      prevSpace = false;
    } else if (!prevSpace) {
      out.push_back(' ');
      prevSpace = true;
    }
  }
  while (!out.empty() && out.back() == ' ') out.pop_back();
  return out;
}

RawOffsetMap normalizeText(const std::string& raw) {
  const auto& comp = tables().nfcCompose;
  std::vector<uint32_t> cps;
  std::vector<int32_t> cpRawUtf16;
  cps.reserve(raw.size());
  cpRawUtf16.reserve(raw.size() + 1);

  size_t pos = 0;
  int32_t rawUtf16Pos = 0;
  while (pos < raw.size()) {
    const int32_t startUtf16 = rawUtf16Pos;
    const uint32_t cp = nextUtf8(raw, pos);
    rawUtf16Pos += static_cast<int32_t>(utf16Units(cp));

    if (isZeroWidth(cp)) continue;
    if (cp == '\r') {
      if (pos < raw.size() && raw[pos] == '\n') continue;
      cps.push_back('\n');
      cpRawUtf16.push_back(startUtf16);
      continue;
    }
    if (isNbspSpace(cp)) {
      cps.push_back(' ');
      cpRawUtf16.push_back(startUtf16);
      continue;
    }
    if (isSmartDash(cp)) {
      cps.push_back('-');
      cpRawUtf16.push_back(startUtf16);
      continue;
    }
    if (isSmartQuote(cp)) {
      cps.push_back('\'');
      cpRawUtf16.push_back(startUtf16);
      continue;
    }
    if (cp >= 0x0300U && cp <= 0x036FU && !cps.empty()) {
      const uint64_t key = (static_cast<uint64_t>(cps.back()) << 32U) | cp;
      auto it = comp.find(key);
      if (it != comp.end()) {
        cps.back() = it->second;
        continue;
      }
    }
    cps.push_back(cp);
    cpRawUtf16.push_back(startUtf16);
  }

  RawOffsetMap result;
  result.clean.reserve(raw.size());
  result.cleanByteToRawUtf16.reserve(raw.size() + 1);
  for (size_t i = 0; i < cps.size(); ++i) {
    const size_t before = result.clean.size();
    appendUtf8(result.clean, cps[i]);
    const size_t added = result.clean.size() - before;
    for (size_t k = 0; k < added; ++k) {
      result.cleanByteToRawUtf16.push_back(cpRawUtf16[i]);
    }
  }
  result.cleanByteToRawUtf16.push_back(rawUtf16Pos);
  return result;
}

TokenizedDoc tokenize(const std::string& raw) {
  const RawOffsetMap norm = normalizeText(raw);
  const std::string& clean = norm.clean;

  struct RawPiece {
    std::string text;
    size_t cStart = 0;
    size_t cEnd = 0;
    Pnr2Engine::TokenKind kind = Pnr2Engine::TokenKind::Word;
  };

  std::vector<RawPiece> rawPieces;
  size_t pos = 0;
  const size_t n = clean.size();

  while (pos < n) {
    const size_t s = pos;
    const uint32_t cp = nextUtf8(clean, pos);
    if (cp == '\n') {
      while (pos < n && clean[pos] == '\n') pos++;
      const size_t len = pos - s;
      rawPieces.push_back({clean.substr(s, len), s, pos,
                           len >= 2 ? Pnr2Engine::TokenKind::BlankNl : Pnr2Engine::TokenKind::Nl});
    } else if (cp == '\t') {
      while (pos < n && clean[pos] == '\t') pos++;
      rawPieces.push_back({clean.substr(s, pos - s), s, pos, Pnr2Engine::TokenKind::Tab});
    } else if (isWhitespace(cp)) {
      continue;
    } else if (isLetterOrMark(cp)) {
      while (pos < n) {
        size_t save = pos;
        const uint32_t nxt = nextUtf8(clean, pos);
        if (!isLetterOrMark(nxt)) { pos = save; break; }
      }
      rawPieces.push_back({clean.substr(s, pos - s), s, pos, Pnr2Engine::TokenKind::Word});
    } else if (isAsciiDigit(cp)) {
      while (pos < n && isAsciiDigit(static_cast<uint8_t>(clean[pos]))) pos++;
      rawPieces.push_back({clean.substr(s, pos - s), s, pos, Pnr2Engine::TokenKind::Digits});
    } else {
      rawPieces.push_back({clean.substr(s, pos - s), s, pos, Pnr2Engine::TokenKind::Punct});
    }
  }

  // Collapse whitespace-only lines into blank_nl
  std::vector<RawPiece> collapsed;
  collapsed.reserve(rawPieces.size());
  for (const auto& p : rawPieces) {
    if (p.kind == Pnr2Engine::TokenKind::Nl && !collapsed.empty() &&
        (collapsed.back().kind == Pnr2Engine::TokenKind::Nl ||
         collapsed.back().kind == Pnr2Engine::TokenKind::BlankNl)) {
      collapsed.back().text = "\n\n";
      collapsed.back().cEnd = p.cEnd;
      collapsed.back().kind = Pnr2Engine::TokenKind::BlankNl;
      continue;
    }
    collapsed.push_back(p);
  }

  // Merge adjacent word+digit pieces into alnum, EXCEPT GDS line-start prefixes (`1NGUYEN`, `NM1NGUYEN`)
  std::vector<RawPiece> pieces;
  pieces.reserve(collapsed.size());
  for (size_t i = 0; i < collapsed.size(); ++i) {
    const auto& cur = collapsed[i];
    if (cur.kind == Pnr2Engine::TokenKind::Word || cur.kind == Pnr2Engine::TokenKind::Digits) {
      size_t endIdx = i;
      bool hasL = (cur.kind == Pnr2Engine::TokenKind::Word);
      bool hasD = (cur.kind == Pnr2Engine::TokenKind::Digits);
      while (endIdx + 1 < collapsed.size()) {
        const auto& nxt = collapsed[endIdx + 1];
        if (nxt.cStart != collapsed[endIdx].cEnd ||
            (nxt.kind != Pnr2Engine::TokenKind::Word && nxt.kind != Pnr2Engine::TokenKind::Digits)) {
          break;
        }
        hasL = hasL || (nxt.kind == Pnr2Engine::TokenKind::Word);
        hasD = hasD || (nxt.kind == Pnr2Engine::TokenKind::Digits);
        endIdx++;
      }
      if (endIdx > i && hasL && hasD) {
        const size_t cStart = cur.cStart;
        const size_t cEnd = collapsed[endIdx].cEnd;
        const std::string combined = clean.substr(cStart, cEnd - cStart);
        const bool isLineStart = pieces.empty() ||
                                 pieces.back().kind == Pnr2Engine::TokenKind::Nl ||
                                 pieces.back().kind == Pnr2Engine::TokenKind::BlankNl ||
                                 pieces.back().kind == Pnr2Engine::TokenKind::Tab;
        if (isLineStart && isGdsUnmergeable(combined)) {
          pieces.push_back(cur);
          continue;
        }
        pieces.push_back({combined, cStart, cEnd, Pnr2Engine::TokenKind::Alnum});
        i = endIdx;
        continue;
      }
    }
    pieces.push_back(cur);
  }

  TokenizedDoc doc;
  doc.raw = raw;
  doc.clean = clean;
  doc.tokens.reserve(pieces.size());

  int32_t lineIdx = 0;
  int32_t tabColIdx = 0;
  const size_t mapMax = norm.cleanByteToRawUtf16.size() - 1;

  for (size_t i = 0; i < pieces.size(); ++i) {
    const auto& p = pieces[i];
    Pnr2Engine::TokenInput tk;
    tk.clean = p.text;
    tk.kind = p.kind;
    tk.casing = (p.kind == Pnr2Engine::TokenKind::Word || p.kind == Pnr2Engine::TokenKind::Alnum)
                    ? detectCasing(p.text)
                    : Pnr2Engine::TokenCasing::None;
    tk.lineIdx = lineIdx;
    tk.tabColIdx = tabColIdx;
    tk.spaceBefore = (i > 0) && (p.cStart > pieces[i - 1].cEnd);
    tk.spaceAfter = (i + 1 < pieces.size()) && (pieces[i + 1].cStart > p.cEnd);
    tk.start = norm.cleanByteToRawUtf16[std::min(p.cStart, mapMax)];
    tk.end = norm.cleanByteToRawUtf16[std::min(p.cEnd, mapMax)];

    doc.tokens.push_back(std::move(tk));

    if (p.kind == Pnr2Engine::TokenKind::Nl) {
      lineIdx += 1;
      tabColIdx = 0;
    } else if (p.kind == Pnr2Engine::TokenKind::BlankNl) {
      lineIdx += 2;
      tabColIdx = 0;
    } else if (p.kind == Pnr2Engine::TokenKind::Tab) {
      tabColIdx += 1;
    }
  }

  return doc;
}

} // namespace Tokenizer

} // namespace margelo::nitro::datacomvn_tinyaeroner
