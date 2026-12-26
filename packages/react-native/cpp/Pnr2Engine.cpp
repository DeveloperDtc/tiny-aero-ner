#include "Pnr2Engine.hpp"

#include <algorithm>
#include <array>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <unordered_map>
#include <utility>

namespace margelo::nitro::datacomvn_tinyaeroner {

namespace {

// ============================================================================
// Constants & Labels
// ============================================================================

constexpr const char* BIO_LABEL_NAMES[Pnr2Engine::NUM_BIO_LABELS] = {
    "O",
    "B-NAME",
    "I-NAME",
    "B-CONTACT_NAME",
    "I-CONTACT_NAME",
    "B-TITLE",
    "I-TITLE",
    "B-DOB",
    "I-DOB",
    "B-DOC",
    "I-DOC",
    "B-DATE_OTHER",
    "I-DATE_OTHER",
};

constexpr const char* SPAN_LABEL_NAMES[6] = {
    "NAME",
    "CONTACT_NAME",
    "TITLE",
    "DOB",
    "DOC",
    "DATE_OTHER",
};

constexpr uint16_t packCharFactor(uint8_t base,
                                  uint8_t caze,
                                  uint8_t mod,
                                  uint8_t tone,
                                  uint8_t script) noexcept {
  return static_cast<uint16_t>(
      static_cast<uint16_t>(base) |
      (static_cast<uint16_t>(caze) << 6U) |
      (static_cast<uint16_t>(mod) << 8U) |
      (static_cast<uint16_t>(tone) << 11U) |
      (static_cast<uint16_t>(script) << 14U));
}

constexpr uint16_t UNKNOWN_PACKED = packCharFactor(47, 0, 0, 0, 0);

struct CharFactorTables {
  std::array<uint16_t, 0x0200> low{};   // U+0000 .. U+01FF
  std::array<uint16_t, 0x0060> vnExt{}; // U+1EA0 .. U+1EFF
  uint16_t rightSingleQuote = packCharFactor(39, 0, 0, 0, 0);

  CharFactorTables() {
    low.fill(UNKNOWN_PACKED);
    vnExt.fill(UNKNOWN_PACKED);

    auto reg = [this](uint32_t cp,
                      uint8_t base,
                      uint8_t caze,
                      uint8_t mod,
                      uint8_t tone,
                      uint8_t script) {
      const uint16_t val = packCharFactor(base, caze, mod, tone, script);
      if (cp < 0x0200U) {
        low[cp] = val;
      } else if (cp >= 0x1EA0U && cp < 0x1F00U) {
        vnExt[cp - 0x1EA0U] = val;
      }
    };

    // ASCII a-z / A-Z
    for (uint8_t i = 0; i < 26; ++i) {
      reg(static_cast<uint32_t>('a' + i), static_cast<uint8_t>(1 + i), 1, 0, 0, 0);
      reg(static_cast<uint32_t>('A' + i), static_cast<uint8_t>(1 + i), 2, 0, 0, 0);
    }
    // Digits 0-9
    for (uint8_t i = 0; i < 10; ++i) {
      reg(static_cast<uint32_t>('0' + i), static_cast<uint8_t>(27 + i), 0, 0, 0, 0);
    }
    // Key structural punctuation & whitespace
    reg('/', 37, 0, 0, 0, 0);
    reg('-', 38, 0, 0, 0, 0);
    reg('\'', 39, 0, 0, 0, 0);
    reg(':', 40, 0, 0, 0, 0);
    reg(',', 41, 0, 0, 0, 0);
    reg('.', 42, 0, 0, 0, 0);
    reg('|', 43, 0, 0, 0, 0);
    reg('\t', 44, 0, 0, 0, 0);
    reg('\n', 45, 0, 0, 0, 0);
    reg('(', 46, 0, 0, 0, 0);
    reg(')', 46, 0, 0, 0, 0);
    reg('@', 47, 0, 0, 0, 0);

    // Complete Vietnamese precomposed Latin table (mirrors `src/neural/char-factors.ts`)
    struct VnEntry {
      uint32_t lo;
      uint32_t hi;
      uint8_t base;
      uint8_t mod;
      uint8_t tone;
    };
    static constexpr VnEntry VN_ENTRIES[] = {
        {0x00E0, 0x00C0, 1, 0, 1},  {0x00E1, 0x00C1, 1, 0, 2},
        {0x1EA3, 0x1EA2, 1, 0, 3},  {0x00E3, 0x00C3, 1, 0, 4},
        {0x1EA1, 0x1EA0, 1, 0, 5},  {0x0103, 0x0102, 1, 1, 0},
        {0x1EB1, 0x1EB0, 1, 1, 1},  {0x1EAF, 0x1EAE, 1, 1, 2},
        {0x1EB3, 0x1EB2, 1, 1, 3},  {0x1EB5, 0x1EB4, 1, 1, 4},
        {0x1EB7, 0x1EB6, 1, 1, 5},  {0x00E2, 0x00C2, 1, 2, 0},
        {0x1EA7, 0x1EA6, 1, 2, 1},  {0x1EA5, 0x1EA4, 1, 2, 2},
        {0x1EA9, 0x1EA8, 1, 2, 3},  {0x1EAB, 0x1EAA, 1, 2, 4},
        {0x1EAD, 0x1EAC, 1, 2, 5},  {0x00E8, 0x00C8, 5, 0, 1},
        {0x00E9, 0x00C9, 5, 0, 2},  {0x1EBB, 0x1EBA, 5, 0, 3},
        {0x1EBD, 0x1EBC, 5, 0, 4},  {0x1EB9, 0x1EB8, 5, 0, 5},
        {0x00EA, 0x00CA, 5, 2, 0},  {0x1EC1, 0x1EC0, 5, 2, 1},
        {0x1EBF, 0x1EBE, 5, 2, 2},  {0x1EC3, 0x1EC2, 5, 2, 3},
        {0x1EC5, 0x1EC4, 5, 2, 4},  {0x1EC7, 0x1EC6, 5, 2, 5},
        {0x00EC, 0x00CC, 9, 0, 1},  {0x00ED, 0x00CD, 9, 0, 2},
        {0x1EC9, 0x1EC8, 9, 0, 3},  {0x0129, 0x0128, 9, 0, 4},
        {0x1ECB, 0x1ECA, 9, 0, 5},  {0x00F2, 0x00D2, 15, 0, 1},
        {0x00F3, 0x00D3, 15, 0, 2}, {0x1ECF, 0x1ECE, 15, 0, 3},
        {0x00F5, 0x00D5, 15, 0, 4}, {0x1ECD, 0x1ECC, 15, 0, 5},
        {0x00F4, 0x00D4, 15, 2, 0}, {0x1ED3, 0x1ED2, 15, 2, 1},
        {0x1ED1, 0x1ED0, 15, 2, 2}, {0x1ED5, 0x1ED4, 15, 2, 3},
        {0x1ED7, 0x1ED6, 15, 2, 4}, {0x1ED9, 0x1ED8, 15, 2, 5},
        {0x01A1, 0x01A0, 15, 3, 0}, {0x1EDD, 0x1EDC, 15, 3, 1},
        {0x1EDB, 0x1EDA, 15, 3, 2}, {0x1EDF, 0x1EDE, 15, 3, 3},
        {0x1EE1, 0x1EE0, 15, 3, 4}, {0x1EE3, 0x1EE2, 15, 3, 5},
        {0x00F9, 0x00D9, 21, 0, 1}, {0x00FA, 0x00DA, 21, 0, 2},
        {0x1EE7, 0x1EE6, 21, 0, 3}, {0x0169, 0x0168, 21, 0, 4},
        {0x1EE5, 0x1EE4, 21, 0, 5}, {0x01B0, 0x01AF, 21, 3, 0},
        {0x1EEB, 0x1EEA, 21, 3, 1}, {0x1EE9, 0x1EE8, 21, 3, 2},
        {0x1EED, 0x1EEC, 21, 3, 3}, {0x1EEF, 0x1EEE, 21, 3, 4},
        {0x1EF1, 0x1EF0, 21, 3, 5}, {0x1EF3, 0x1EF2, 25, 0, 1},
        {0x00FD, 0x00DD, 25, 0, 2}, {0x1EF7, 0x1EF6, 25, 0, 3},
        {0x1EF9, 0x1EF8, 25, 0, 4}, {0x1EF5, 0x1EF4, 25, 0, 5},
    };
    for (const auto& e : VN_ENTRIES) {
      reg(e.lo, e.base, 1, e.mod, e.tone, 1);
      reg(e.hi, e.base, 2, e.mod, e.tone, 1);
    }

    // Vietnamese đ / Đ
    reg(0x0111, 4, 1, 4, 0, 1);
    reg(0x0110, 4, 2, 4, 0, 1);

    // European Latin extensions (script=2)
    struct ExtEntry {
      uint32_t lo;
      uint32_t hi;
      uint8_t base;
    };
    static constexpr ExtEntry EXT_ENTRIES[] = {
        {0x00E4, 0x00C4, 1},  {0x00EB, 0x00CB, 5},  {0x00EF, 0x00CF, 9},
        {0x00F6, 0x00D6, 15}, {0x00FC, 0x00DC, 21}, {0x00E5, 0x00C5, 1},
        {0x00E6, 0x00C6, 1},  {0x00E7, 0x00C7, 3},  {0x00F1, 0x00D1, 14},
        {0x00F8, 0x00D8, 15}, {0x0142, 0x0141, 12}, {0x00DF, 0x0000, 19},
        {0x0161, 0x0160, 19}, {0x017E, 0x017D, 26}, {0x010D, 0x010C, 3},
    };
    for (const auto& e : EXT_ENTRIES) {
      reg(e.lo, e.base, 1, 0, 0, 2);
      if (e.hi != 0) {
        reg(e.hi, e.base, 2, 0, 0, 2);
      }
    }
  }

  uint16_t lookup(uint32_t cp) const noexcept {
    if (cp < 0x0200U) return low[cp];
    if (cp >= 0x1EA0U && cp < 0x1F00U) return vnExt[cp - 0x1EA0U];
    if (cp == 0x2019U) return rightSingleQuote;
    return UNKNOWN_PACKED;
  }
};

const CharFactorTables& getCharTables() noexcept {
  static const CharFactorTables tables;
  return tables;
}

// ============================================================================
// UTF-8 <-> Unicode Code Points
// ============================================================================

void appendUtf8CodePoint(std::string& out, uint32_t cp) {
  if (cp <= 0x7FU) {
    out.push_back(static_cast<char>(cp));
  } else if (cp <= 0x7FFU) {
    out.push_back(static_cast<char>(0xC0U | (cp >> 6U)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else if (cp <= 0xFFFFU) {
    out.push_back(static_cast<char>(0xE0U | (cp >> 12U)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else if (cp <= 0x10FFFFU) {
    out.push_back(static_cast<char>(0xF0U | (cp >> 18U)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 12U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | ((cp >> 6U) & 0x3FU)));
    out.push_back(static_cast<char>(0x80U | (cp & 0x3FU)));
  } else {
    // Replacement character U+FFFD
    out.append("\xEF\xBF\xBD", 3);
  }
}

size_t decodeUtf8CodePoints(const std::string& s, std::vector<uint32_t>& out) {
  out.clear();
  const auto* p = reinterpret_cast<const uint8_t*>(s.data());
  const size_t n = s.size();
  size_t i = 0;
  while (i < n) {
    const uint8_t b0 = p[i];
    if (b0 < 0x80U) {
      out.push_back(b0);
      i += 1;
    } else if ((b0 & 0xE0U) == 0xC0U && i + 1 < n && (p[i + 1] & 0xC0U) == 0x80U) {
      const uint32_t cp =
          (static_cast<uint32_t>(b0 & 0x1FU) << 6U) | static_cast<uint32_t>(p[i + 1] & 0x3FU);
      out.push_back(cp >= 0x80U ? cp : 0xFFFDU);
      i += 2;
    } else if ((b0 & 0xF0U) == 0xE0U && i + 2 < n && (p[i + 1] & 0xC0U) == 0x80U &&
               (p[i + 2] & 0xC0U) == 0x80U) {
      const uint32_t cp = (static_cast<uint32_t>(b0 & 0x0FU) << 12U) |
                          (static_cast<uint32_t>(p[i + 1] & 0x3FU) << 6U) |
                          static_cast<uint32_t>(p[i + 2] & 0x3FU);
      out.push_back(cp >= 0x800U ? cp : 0xFFFDU);
      i += 3;
    } else if ((b0 & 0xF8U) == 0xF0U && i + 3 < n && (p[i + 1] & 0xC0U) == 0x80U &&
               (p[i + 2] & 0xC0U) == 0x80U && (p[i + 3] & 0xC0U) == 0x80U) {
      const uint32_t cp = (static_cast<uint32_t>(b0 & 0x07U) << 18U) |
                          (static_cast<uint32_t>(p[i + 1] & 0x3FU) << 12U) |
                          (static_cast<uint32_t>(p[i + 2] & 0x3FU) << 6U) |
                          static_cast<uint32_t>(p[i + 3] & 0x3FU);
      out.push_back((cp >= 0x10000U && cp <= 0x10FFFFU) ? cp : 0xFFFDU);
      i += 4;
    } else {
      out.push_back(0xFFFDU);
      i += 1;
    }
  }
  return out.size();
}

// ============================================================================
// Minimal, Safe, Bounds-Checked JSON Parser (No Exceptions, Depth-Limited)
// ============================================================================

struct JsonValue {
  enum class Type : uint8_t { Null, Bool, Number, String, Array, Object };

  Type type = Type::Null;
  bool boolVal = false;
  double numVal = 0.0;
  int64_t intVal = 0;
  bool isInt = false;
  std::string strVal;
  std::vector<JsonValue> arrVal;
  std::vector<std::pair<std::string, JsonValue>> objVal;

  const JsonValue* find(const char* key) const noexcept {
    if (type != Type::Object) return nullptr;
    for (const auto& kv : objVal) {
      if (kv.first == key) return &kv.second;
    }
    return nullptr;
  }
};

class JsonParser final {
public:
  static constexpr int MAX_DEPTH = 32;

  JsonParser(const char* data, size_t len) noexcept : data_(data), len_(len), pos_(0) {}

  bool parse(JsonValue& out, std::string& err) {
    skipWs();
    if (!parseValue(out, 0, err)) return false;
    skipWs();
    if (pos_ != len_) {
      err = "Trailing data after JSON root value";
      return false;
    }
    return true;
  }

private:
  void skipWs() noexcept {
    while (pos_ < len_) {
      const char c = data_[pos_];
      if (c == ' ' || c == '\t' || c == '\n' || c == '\r') {
        ++pos_;
      } else {
        break;
      }
    }
  }

  static bool parseHex4(const char* p, uint32_t& out) noexcept {
    uint32_t v = 0;
    for (int i = 0; i < 4; ++i) {
      const char c = p[i];
      uint32_t d = 0;
      if (c >= '0' && c <= '9') {
        d = static_cast<uint32_t>(c - '0');
      } else if (c >= 'a' && c <= 'f') {
        d = static_cast<uint32_t>(10 + (c - 'a'));
      } else if (c >= 'A' && c <= 'F') {
        d = static_cast<uint32_t>(10 + (c - 'A'));
      } else {
        return false;
      }
      v = (v << 4U) | d;
    }
    out = v;
    return true;
  }

  bool parseString(std::string& out, std::string& err) {
    if (pos_ >= len_ || data_[pos_] != '"') {
      err = "Expected '\"'";
      return false;
    }
    ++pos_;
    out.clear();

    while (pos_ < len_) {
      const uint8_t ch = static_cast<uint8_t>(data_[pos_]);
      if (ch == '"') {
        ++pos_;
        return true;
      }
      if (ch < 0x20U) {
        err = "Unescaped control character in JSON string";
        return false;
      }
      if (ch != '\\') {
        out.push_back(static_cast<char>(ch));
        ++pos_;
        continue;
      }
      ++pos_;
      if (pos_ >= len_) {
        err = "Unterminated escape sequence in JSON string";
        return false;
      }
      const char esc = data_[pos_++];
      switch (esc) {
        case '"':
          out.push_back('"');
          break;
        case '\\':
          out.push_back('\\');
          break;
        case '/':
          out.push_back('/');
          break;
        case 'b':
          out.push_back('\b');
          break;
        case 'f':
          out.push_back('\f');
          break;
        case 'n':
          out.push_back('\n');
          break;
        case 'r':
          out.push_back('\r');
          break;
        case 't':
          out.push_back('\t');
          break;
        case 'u': {
          if (len_ - pos_ < 4) {
            err = "Truncated \\uXXXX escape in JSON string";
            return false;
          }
          uint32_t cp = 0;
          if (!parseHex4(data_ + pos_, cp)) {
            err = "Invalid hex digits in \\uXXXX escape";
            return false;
          }
          pos_ += 4;
          // Handle UTF-16 surrogate pairs
          if (cp >= 0xD800U && cp <= 0xDBFFU) {
            if (len_ - pos_ >= 6 && data_[pos_] == '\\' && data_[pos_ + 1] == 'u') {
              uint32_t low = 0;
              if (parseHex4(data_ + pos_ + 2, low) && low >= 0xDC00U && low <= 0xDFFFU) {
                pos_ += 6;
                cp = 0x10000U + ((cp - 0xD800U) << 10U) + (low - 0xDC00U);
              } else {
                cp = 0xFFFDU;
              }
            } else {
              cp = 0xFFFDU;
            }
          } else if (cp >= 0xDC00U && cp <= 0xDFFFU) {
            cp = 0xFFFDU;
          }
          appendUtf8CodePoint(out, cp);
          break;
        }
        default:
          err = "Invalid escape sequence in JSON string";
          return false;
      }
    }
    err = "Unterminated JSON string";
    return false;
  }

  bool parseNumber(JsonValue& out, std::string& err) {
    const size_t start = pos_;
    if (pos_ < len_ && data_[pos_] == '-') ++pos_;
    if (pos_ >= len_) {
      err = "Unexpected end in JSON number";
      return false;
    }
    if (data_[pos_] == '0') {
      ++pos_;
    } else if (data_[pos_] >= '1' && data_[pos_] <= '9') {
      while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
    } else {
      err = "Invalid JSON number";
      return false;
    }

    bool isFloat = false;
    if (pos_ < len_ && data_[pos_] == '.') {
      isFloat = true;
      ++pos_;
      if (pos_ >= len_ || data_[pos_] < '0' || data_[pos_] > '9') {
        err = "Invalid fraction in JSON number";
        return false;
      }
      while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
    }
    if (pos_ < len_ && (data_[pos_] == 'e' || data_[pos_] == 'E')) {
      isFloat = true;
      ++pos_;
      if (pos_ < len_ && (data_[pos_] == '+' || data_[pos_] == '-')) ++pos_;
      if (pos_ >= len_ || data_[pos_] < '0' || data_[pos_] > '9') {
        err = "Invalid exponent in JSON number";
        return false;
      }
      while (pos_ < len_ && data_[pos_] >= '0' && data_[pos_] <= '9') ++pos_;
    }

    const size_t tokLen = pos_ - start;
    if (tokLen == 0 || tokLen > 64) {
      err = "JSON number out of range";
      return false;
    }
    char buf[65];
    std::memcpy(buf, data_ + start, tokLen);
    buf[tokLen] = '\0';

    out.type = JsonValue::Type::Number;
    if (!isFloat) {
      errno = 0;
      char* endPtr = nullptr;
      const long long v = std::strtoll(buf, &endPtr, 10);
      if (errno == 0 && endPtr == buf + tokLen) {
        out.isInt = true;
        out.intVal = static_cast<int64_t>(v);
        out.numVal = static_cast<double>(v);
        return true;
      }
    }
    errno = 0;
    char* endPtr = nullptr;
    const double d = std::strtod(buf, &endPtr);
    if (errno != 0 || endPtr != buf + tokLen || !std::isfinite(d)) {
      err = "Failed to parse JSON number";
      return false;
    }
    out.isInt = false;
    out.numVal = d;
    out.intVal = (d >= -9e18 && d <= 9e18) ? static_cast<int64_t>(d) : 0;
    return true;
  }

  bool parseArray(JsonValue& out, int depth, std::string& err) {
    ++pos_; // skip '['
    out.type = JsonValue::Type::Array;
    out.arrVal.clear();
    skipWs();
    if (pos_ < len_ && data_[pos_] == ']') {
      ++pos_;
      return true;
    }
    while (pos_ < len_) {
      JsonValue elem;
      if (!parseValue(elem, depth + 1, err)) return false;
      out.arrVal.push_back(std::move(elem));
      skipWs();
      if (pos_ < len_ && data_[pos_] == ',') {
        ++pos_;
        skipWs();
        continue;
      }
      if (pos_ < len_ && data_[pos_] == ']') {
        ++pos_;
        return true;
      }
      err = "Expected ',' or ']' in JSON array";
      return false;
    }
    err = "Unterminated JSON array";
    return false;
  }

  bool parseObject(JsonValue& out, int depth, std::string& err) {
    ++pos_; // skip '{'
    out.type = JsonValue::Type::Object;
    out.objVal.clear();
    skipWs();
    if (pos_ < len_ && data_[pos_] == '}') {
      ++pos_;
      return true;
    }
    while (pos_ < len_) {
      std::string key;
      if (!parseString(key, err)) return false;
      skipWs();
      if (pos_ >= len_ || data_[pos_] != ':') {
        err = "Expected ':' after JSON object key";
        return false;
      }
      ++pos_;
      skipWs();
      JsonValue val;
      if (!parseValue(val, depth + 1, err)) return false;
      out.objVal.emplace_back(std::move(key), std::move(val));
      skipWs();
      if (pos_ < len_ && data_[pos_] == ',') {
        ++pos_;
        skipWs();
        continue;
      }
      if (pos_ < len_ && data_[pos_] == '}') {
        ++pos_;
        return true;
      }
      err = "Expected ',' or '}' in JSON object";
      return false;
    }
    err = "Unterminated JSON object";
    return false;
  }

  bool parseValue(JsonValue& out, int depth, std::string& err) {
    if (depth > MAX_DEPTH) {
      err = "JSON nesting depth exceeded";
      return false;
    }
    skipWs();
    if (pos_ >= len_) {
      err = "Unexpected end of JSON input";
      return false;
    }
    const char c = data_[pos_];
    if (c == '{') return parseObject(out, depth, err);
    if (c == '[') return parseArray(out, depth, err);
    if (c == '"') {
      out.type = JsonValue::Type::String;
      return parseString(out.strVal, err);
    }
    if (c == '-' || (c >= '0' && c <= '9')) return parseNumber(out, err);
    if (len_ - pos_ >= 4 && std::memcmp(data_ + pos_, "true", 4) == 0) {
      pos_ += 4;
      out.type = JsonValue::Type::Bool;
      out.boolVal = true;
      return true;
    }
    if (len_ - pos_ >= 5 && std::memcmp(data_ + pos_, "false", 5) == 0) {
      pos_ += 5;
      out.type = JsonValue::Type::Bool;
      out.boolVal = false;
      return true;
    }
    if (len_ - pos_ >= 4 && std::memcmp(data_ + pos_, "null", 4) == 0) {
      pos_ += 4;
      out.type = JsonValue::Type::Null;
      return true;
    }
    err = "Unexpected character in JSON input";
    return false;
  }

  const char* data_;
  size_t len_;
  size_t pos_;
};

// ============================================================================
// JSON Serialization Helpers
// ============================================================================

void appendJsonEscapedString(std::string& out, const std::string& s) {
  out.push_back('"');
  for (const unsigned char c : s) {
    switch (c) {
      case '"':
        out.append("\\\"", 2);
        break;
      case '\\':
        out.append("\\\\", 2);
        break;
      case '\b':
        out.append("\\b", 2);
        break;
      case '\f':
        out.append("\\f", 2);
        break;
      case '\n':
        out.append("\\n", 2);
        break;
      case '\r':
        out.append("\\r", 2);
        break;
      case '\t':
        out.append("\\t", 2);
        break;
      default:
        if (c < 0x20U) {
          char hex[7];
          std::snprintf(hex, sizeof(hex), "\\u%04x", static_cast<unsigned int>(c));
          out.append(hex, 6);
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
}

void appendJsonFloat(std::string& out, double v) {
  if (!std::isfinite(v)) {
    out.push_back('0');
    return;
  }
  char buf[32];
  const int n = std::snprintf(buf, sizeof(buf), "%.7g", v);
  if (n > 0) {
    out.append(buf, static_cast<size_t>(n));
  } else {
    out.push_back('0');
  }
}

void appendJsonInt(std::string& out, int64_t v) {
  char buf[32];
  const int n = std::snprintf(buf, sizeof(buf), "%lld", static_cast<long long>(v));
  if (n > 0) out.append(buf, static_cast<size_t>(n));
}

void appendSpanJson(std::string& out, const Pnr2Engine::NeuralSpan& sp) {
  out.append("{\"label\":\"");
  out.append(SPAN_LABEL_NAMES[sp.labelId < 6 ? sp.labelId : 0]);
  out.append("\",\"tStart\":");
  appendJsonInt(out, sp.tStart);
  out.append(",\"tEnd\":");
  appendJsonInt(out, sp.tEnd);
  out.append(",\"confidence\":");
  appendJsonFloat(out, sp.confidence);
  out.push_back('}');
}

// ============================================================================
// Binary Reading Helpers
// ============================================================================

inline uint32_t readU32Le(const uint8_t* p) noexcept {
  return static_cast<uint32_t>(p[0]) |
         (static_cast<uint32_t>(p[1]) << 8U) |
         (static_cast<uint32_t>(p[2]) << 16U) |
         (static_cast<uint32_t>(p[3]) << 24U);
}

inline float readF32Le(const uint8_t* p) noexcept {
  const uint32_t bits = readU32Le(p);
  float f = 0.0f;
  std::memcpy(&f, &bits, sizeof(float));
  return f;
}

// ============================================================================
// Math Kernels (Exact Mirror of `src/neural/ops.ts` & `src/neural/model.ts`)
// ============================================================================

inline float gelu(float x) noexcept {
  const float z = x * 0.7071067811865475f;
  const float sign = z < 0.0f ? -1.0f : 1.0f;
  const float az = std::fabs(z);
  const float t = 1.0f / (1.0f + 0.3275911f * az);
  const float poly =
      ((((1.061405429f * t - 1.453152027f) * t + 1.421413741f) * t - 0.284496736f) * t +
       0.254829592f) *
      t;
  const float y = 1.0f - poly * std::expf(-az * az);
  return 0.5f * x * (1.0f + sign * y);
}

inline void softmaxInplace(float* arr, size_t len) noexcept {
  float mx = -std::numeric_limits<float>::infinity();
  for (size_t i = 0; i < len; ++i) {
    if (arr[i] > mx) mx = arr[i];
  }
  double sum = 0.0;
  for (size_t i = 0; i < len; ++i) {
    const double e = std::exp(static_cast<double>(arr[i] - mx));
    arr[i] = static_cast<float>(e);
    sum += e;
  }
  const float inv = sum > 0.0 ? static_cast<float>(1.0 / sum) : 0.0f;
  for (size_t i = 0; i < len; ++i) {
    arr[i] *= inv;
  }
}

inline float logSumExp(const float* arr, size_t len) noexcept {
  float mx = -std::numeric_limits<float>::infinity();
  for (size_t i = 0; i < len; ++i) {
    if (arr[i] > mx) mx = arr[i];
  }
  if (!std::isfinite(mx)) return mx;
  double sum = 0.0;
  for (size_t i = 0; i < len; ++i) {
    sum += std::exp(static_cast<double>(arr[i] - mx));
  }
  return static_cast<float>(static_cast<double>(mx) + std::log(sum));
}

inline void layerNormRow(const float* __restrict x,
                         const float* __restrict w,
                         const float* __restrict b,
                         size_t dim,
                         float* __restrict out) noexcept {
  float mean = 0.0f;
  for (size_t i = 0; i < dim; ++i) mean += x[i];
  mean /= static_cast<float>(dim);

  float varSum = 0.0f;
  for (size_t i = 0; i < dim; ++i) {
    const float d = x[i] - mean;
    varSum += d * d;
  }
  const float invStd = 1.0f / std::sqrt(varSum / static_cast<float>(dim) + 1e-5f);
  for (size_t i = 0; i < dim; ++i) {
    out[i] = (x[i] - mean) * invStd * w[i] + b[i];
  }
}

inline void linearRowDyn(const float* __restrict x,
                         const float* __restrict w,
                         const float* __restrict b,
                         size_t inDim,
                         size_t outDim,
                         float* __restrict out) noexcept {
  size_t o = 0;
  for (; o + 4 <= outDim; o += 4) {
    const float* __restrict w0 = w + (o + 0) * inDim;
    const float* __restrict w1 = w + (o + 1) * inDim;
    const float* __restrict w2 = w + (o + 2) * inDim;
    const float* __restrict w3 = w + (o + 3) * inDim;
    float a00 = 0.0f, a01 = 0.0f, a02 = 0.0f, a03 = 0.0f;
    float a10 = 0.0f, a11 = 0.0f, a12 = 0.0f, a13 = 0.0f;
    float a20 = 0.0f, a21 = 0.0f, a22 = 0.0f, a23 = 0.0f;
    float a30 = 0.0f, a31 = 0.0f, a32 = 0.0f, a33 = 0.0f;
    size_t i = 0;
    for (; i + 4 <= inDim; i += 4) {
      const float x0 = x[i];
      const float x1 = x[i + 1];
      const float x2 = x[i + 2];
      const float x3 = x[i + 3];
      a00 += x0 * w0[i]; a01 += x1 * w0[i + 1]; a02 += x2 * w0[i + 2]; a03 += x3 * w0[i + 3];
      a10 += x0 * w1[i]; a11 += x1 * w1[i + 1]; a12 += x2 * w1[i + 2]; a13 += x3 * w1[i + 3];
      a20 += x0 * w2[i]; a21 += x1 * w2[i + 1]; a22 += x2 * w2[i + 2]; a23 += x3 * w2[i + 3];
      a30 += x0 * w3[i]; a31 += x1 * w3[i + 1]; a32 += x2 * w3[i + 2]; a33 += x3 * w3[i + 3];
    }
    float r0 = b[o + 0] + ((a00 + a01) + (a02 + a03));
    float r1 = b[o + 1] + ((a10 + a11) + (a12 + a13));
    float r2 = b[o + 2] + ((a20 + a21) + (a22 + a23));
    float r3 = b[o + 3] + ((a30 + a31) + (a32 + a33));
    for (; i < inDim; ++i) {
      const float xv = x[i];
      r0 += xv * w0[i]; r1 += xv * w1[i]; r2 += xv * w2[i]; r3 += xv * w3[i];
    }
    out[o + 0] = r0; out[o + 1] = r1; out[o + 2] = r2; out[o + 3] = r3;
  }
  for (; o < outDim; ++o) {
    const float* __restrict wRow = w + o * inDim;
    float s0 = 0.0f, s1 = 0.0f, s2 = 0.0f, s3 = 0.0f;
    size_t i = 0;
    for (; i + 4 <= inDim; i += 4) {
      s0 += x[i] * wRow[i]; s1 += x[i + 1] * wRow[i + 1];
      s2 += x[i + 2] * wRow[i + 2]; s3 += x[i + 3] * wRow[i + 3];
    }
    float acc = b[o] + ((s0 + s1) + (s2 + s3));
    for (; i < inDim; ++i) acc += x[i] * wRow[i];
    out[o] = acc;
  }
}

// ----------------------------------------------------------------------------
// Packed linear kernels for the SepCNN blocks (~90% of inference time) and the character encoder.
//
// Weights are stored in panels of PANEL_WIDTH outputs so that each input value is broadcast over one
// contiguous strip of weights. 128-bit vector extensions (Clang/GCC) map to NEON on arm and SSE on
// x86, so there are no per-architecture intrinsics and no runtime dispatch.
// Output widths are rounded up to whole panels (zero weights, zero bias), so no tail loop is needed.
// ----------------------------------------------------------------------------

constexpr size_t PANEL_WIDTH = 16;
constexpr size_t CHAR_PAD = 2;         // zero rows on each side of the characters (conv5 needs two)
constexpr size_t POINTWISE_BATCH = 16; // tokens per batch; keeps both scratch buffers in L1/L2

constexpr size_t roundUpToPanel(size_t n) noexcept {
  return (n + PANEL_WIDTH - 1) / PANEL_WIDTH * PANEL_WIDTH;
}

using F32x4 = float __attribute__((vector_size(16)));
using I32x4 = int32_t __attribute__((vector_size(16)));

inline F32x4 loadF32x4(const float* p) noexcept {
  F32x4 v;
  std::memcpy(&v, p, sizeof(v));
  return v;
}

inline void storeF32x4(float* p, F32x4 v) noexcept { std::memcpy(p, &v, sizeof(v)); }

inline F32x4 splatF32x4(float x) noexcept { return F32x4{x, x, x, x}; }

/** Repack a row-major [outDim, inDim] matrix into [panel][inDim][PANEL_WIDTH]. */
std::vector<float> packPanels(const std::vector<float>& w, size_t inDim, size_t outDim) {
  std::vector<float> packed(inDim * roundUpToPanel(outDim), 0.0f);
  for (size_t o = 0; o < outDim; ++o) {
    float* panel = packed.data() + (o / PANEL_WIDTH) * inDim * PANEL_WIDTH;
    for (size_t i = 0; i < inDim; ++i) panel[i * PANEL_WIDTH + o % PANEL_WIDTH] = w[o * inDim + i];
  }
  return packed;
}

/** PANEL_WIDTH outputs held in four registers. Written out by hand so that -Os/-O2 keep them there. */
struct PanelAcc {
  F32x4 v0, v1, v2, v3;

  explicit PanelAcc(const float* b) noexcept
      : v0(loadF32x4(b)), v1(loadF32x4(b + 4)), v2(loadF32x4(b + 8)), v3(loadF32x4(b + 12)) {}

  void store(float* out) const noexcept {
    storeF32x4(out, v0);
    storeF32x4(out + 4, v1);
    storeF32x4(out + 8, v2);
    storeF32x4(out + 12, v3);
  }
};

inline void linearPanel1(const float* __restrict x,
                         const float* __restrict panel,
                         const float* __restrict b,
                         size_t inDim,
                         float* __restrict out) noexcept {
  PanelAcc acc(b);
  for (size_t i = 0; i < inDim; ++i, panel += PANEL_WIDTH) {
    const F32x4 xv = splatF32x4(x[i]);
    acc.v0 += xv * loadF32x4(panel);
    acc.v1 += xv * loadF32x4(panel + 4);
    acc.v2 += xv * loadF32x4(panel + 8);
    acc.v3 += xv * loadF32x4(panel + 12);
  }
  acc.store(out);
}

/** Two input rows per pass, so each weight is loaded once for both. */
inline void linearPanel2(const float* __restrict xA,
                         const float* __restrict xB,
                         const float* __restrict panel,
                         const float* __restrict b,
                         size_t inDim,
                         float* __restrict outA,
                         float* __restrict outB) noexcept {
  PanelAcc accA(b);
  PanelAcc accB(b);
  for (size_t i = 0; i < inDim; ++i, panel += PANEL_WIDTH) {
    const F32x4 w0 = loadF32x4(panel), w1 = loadF32x4(panel + 4);
    const F32x4 w2 = loadF32x4(panel + 8), w3 = loadF32x4(panel + 12);
    const F32x4 a = splatF32x4(xA[i]);
    const F32x4 c = splatF32x4(xB[i]);
    accA.v0 += a * w0; accA.v1 += a * w1; accA.v2 += a * w2; accA.v3 += a * w3;
    accB.v0 += c * w0; accB.v1 += c * w1; accB.v2 += c * w2; accB.v3 += c * w3;
  }
  accA.store(outA);
  accB.store(outB);
}

#if defined(__aarch64__)
/**
 * Four input rows per pass (24 of the 32 vector registers). Two rows leave half of the multiply-add units
 * of a wide arm64 core idle. 32-bit arm and x86 only have 16 registers, so they stay on linearPanel2.
 */
inline void linearPanel4(const float* __restrict x,
                         size_t xStride,
                         const float* __restrict panel,
                         const float* __restrict b,
                         size_t inDim,
                         float* __restrict out,
                         size_t outStride) noexcept {
  const float* __restrict x1 = x + xStride;
  const float* __restrict x2 = x1 + xStride;
  const float* __restrict x3 = x2 + xStride;
  PanelAcc acc0(b), acc1(b), acc2(b), acc3(b);
  for (size_t i = 0; i < inDim; ++i, panel += PANEL_WIDTH) {
    const F32x4 w0 = loadF32x4(panel), w1 = loadF32x4(panel + 4);
    const F32x4 w2 = loadF32x4(panel + 8), w3 = loadF32x4(panel + 12);
    const F32x4 a = splatF32x4(x[i]), c = splatF32x4(x1[i]);
    const F32x4 d = splatF32x4(x2[i]), e = splatF32x4(x3[i]);
    acc0.v0 += a * w0; acc0.v1 += a * w1; acc0.v2 += a * w2; acc0.v3 += a * w3;
    acc1.v0 += c * w0; acc1.v1 += c * w1; acc1.v2 += c * w2; acc1.v3 += c * w3;
    acc2.v0 += d * w0; acc2.v1 += d * w1; acc2.v2 += d * w2; acc2.v3 += d * w3;
    acc3.v0 += e * w0; acc3.v1 += e * w1; acc3.v2 += e * w2; acc3.v3 += e * w3;
  }
  acc0.store(out);
  acc1.store(out + outStride);
  acc2.store(out + 2 * outStride);
  acc3.store(out + 3 * outStride);
}
#endif

/**
 * out[r] = W * x[r] + b for `rows` rows. `packed` comes from packPanels(); `b` and every output row
 * hold roundUpToPanel(outDim) floats.
 */
inline void linearPacked(const float* __restrict x,
                         size_t xStride,
                         size_t rows,
                         const float* __restrict packed,
                         const float* __restrict b,
                         size_t inDim,
                         size_t outDim,
                         float* __restrict out) noexcept {
  const size_t outStride = roundUpToPanel(outDim);
  for (size_t o = 0; o < outStride; o += PANEL_WIDTH) {
    const float* panel = packed + o * inDim;
    size_t r = 0;
#if defined(__aarch64__)
    for (; r + 4 <= rows; r += 4) {
      linearPanel4(x + r * xStride, xStride, panel, b + o, inDim, out + r * outStride + o, outStride);
    }
#endif
    for (; r + 2 <= rows; r += 2) {
      const float* xRow = x + r * xStride;
      float* outRow = out + r * outStride + o;
      linearPanel2(xRow, xRow + xStride, panel, b + o, inDim, outRow, outRow + outStride);
    }
    if (r < rows) linearPanel1(x + r * xStride, panel, b + o, inDim, out + r * outStride + o);
  }
}

/** exp(x) for x <= 0 (Cephes `expf` polynomial, clamped at -87 where the result is still normal). */
inline F32x4 expNonPositive(F32x4 x) noexcept {
  const F32x4 lo = splatF32x4(-87.0f);
  const I32x4 below = x < lo;
  x = (F32x4)(((I32x4)lo & below) | ((I32x4)x & ~below));
  // Truncation toward zero of (z - 0.5) rounds to nearest because z <= 0.
  const I32x4 n = __builtin_convertvector(x * splatF32x4(1.44269504f) - splatF32x4(0.5f), I32x4);
  const F32x4 nf = __builtin_convertvector(n, F32x4);
  const F32x4 r = x - nf * splatF32x4(0.693359375f) + nf * splatF32x4(2.12194440e-4f);
  F32x4 p = splatF32x4(1.9875691500e-4f);
  p = p * r + splatF32x4(1.3981999507e-3f);
  p = p * r + splatF32x4(8.3334519073e-3f);
  p = p * r + splatF32x4(4.1665795894e-2f);
  p = p * r + splatF32x4(1.6666665459e-1f);
  p = p * r + splatF32x4(5.0000001201e-1f);
  p = p * r * r + r + splatF32x4(1.0f);
  return p * (F32x4)((n + 127) << 23);
}

/** Vector form of gelu() above; `len` must be a multiple of 4. */
inline void geluInplace(float* arr, size_t len) noexcept {
  const F32x4 one = splatF32x4(1.0f);
  const I32x4 signMask = (I32x4)splatF32x4(-0.0f);
  for (size_t i = 0; i < len; i += 4) {
    const F32x4 x = loadF32x4(arr + i);
    const F32x4 z = x * splatF32x4(0.7071067811865475f);
    const I32x4 sign = (I32x4)z & signMask;
    const F32x4 az = (F32x4)((I32x4)z ^ sign);
    const F32x4 t = one / (one + splatF32x4(0.3275911f) * az);
    F32x4 poly = splatF32x4(1.061405429f) * t - splatF32x4(1.453152027f);
    poly = poly * t + splatF32x4(1.421413741f);
    poly = poly * t - splatF32x4(0.284496736f);
    poly = (poly * t + splatF32x4(0.254829592f)) * t;
    const F32x4 y = one - poly * expNonPositive(-az * az);
    storeF32x4(arr + i, splatF32x4(0.5f) * x * (one + (F32x4)((I32x4)y | sign)));
  }
}

inline void depthwiseConv1dDilatedDyn(const float* __restrict x,
                                      size_t seqT,
                                      size_t dim,
                                      size_t k,
                                      const float* __restrict wTransposed,
                                      const float* __restrict b,
                                      int dilation,
                                      float* __restrict out) noexcept {
  const int pad = static_cast<int>((k - 1) >> 1U) * dilation;
  for (size_t t = 0; t < seqT; ++t) {
    float* __restrict tOut = out + t * dim;
    for (size_t d = 0; d < dim; ++d) tOut[d] = b[d];
    for (size_t j = 0; j < k; ++j) {
      const int srcT = static_cast<int>(t) + static_cast<int>(j) * dilation - pad;
      if (srcT >= 0 && static_cast<size_t>(srcT) < seqT) {
        const float* __restrict xRow = x + static_cast<size_t>(srcT) * dim;
        const float* __restrict wRow = wTransposed + j * dim;
        for (size_t d = 0; d < dim; ++d) tOut[d] += xRow[d] * wRow[d];
      }
    }
  }
}

inline void spanReprDyn(const float* __restrict h,
                        size_t dim,
                        int32_t s,
                        int32_t e,
                        float* __restrict out) noexcept {
  const float* __restrict sPtr = h + static_cast<size_t>(s) * dim;
  const float* __restrict ePtr = h + static_cast<size_t>(e - 1) * dim;
  const float inv = 1.0f / static_cast<float>(std::max<int32_t>(1, e - s));
  for (size_t d = 0; d < dim; ++d) {
    out[d] = sPtr[d];
    out[dim + d] = ePtr[d];
    float sum = 0.0f;
    for (int32_t t = s; t < e; ++t) sum += h[static_cast<size_t>(t) * dim + d];
    out[dim * 2 + d] = sum * inv;
  }
}

/** [outC, inC, k] -> [outC, k * inC]: a convolution is then linearPacked() over overlapping windows. */
std::vector<float> transposeConv1dWeight(const std::vector<float>& w,
                                         size_t outC,
                                         size_t inC,
                                         size_t k) {
  std::vector<float> out(outC * k * inC);
  for (size_t o = 0; o < outC; ++o) {
    for (size_t c = 0; c < inC; ++c) {
      for (size_t j = 0; j < k; ++j) {
        out[(o * k + j) * inC + c] = w[(o * inC + c) * k + j];
      }
    }
  }
  return out;
}

std::vector<float> transposeDepthwiseWeight(const std::vector<float>& w,
                                            size_t dim,
                                            size_t k) {
  std::vector<float> out(k * dim);
  for (size_t d = 0; d < dim; ++d) {
    for (size_t j = 0; j < k; ++j) {
      out[j * dim + d] = w[d * k + j];
    }
  }
  return out;
}

inline void computePairFeatures(int32_t attrLine,
                                int32_t attrTokStart,
                                int32_t attrTabCol,
                                int32_t attrOrdinal,
                                uint8_t attrKind,
                                int32_t nameLine,
                                int32_t nameTokStart,
                                int32_t nameTabCol,
                                int32_t nameOrdinal,
                                bool hasBlankBetween,
                                float* __restrict out) noexcept {
  const int64_t dLine = static_cast<int64_t>(attrLine) - static_cast<int64_t>(nameLine);
  const int64_t dTok = static_cast<int64_t>(attrTokStart) - static_cast<int64_t>(nameTokStart);
  out[0] = (dLine == 0) ? 1.0f : 0.0f;
  out[1] = std::max(-1.0f, std::min(1.0f, static_cast<float>(dLine) / 8.0f));
  out[2] = std::max(-1.0f, std::min(1.0f, static_cast<float>(dTok) / 16.0f));
  out[3] = (attrTabCol == nameTabCol) ? 1.0f : 0.0f;
  out[4] = (attrOrdinal == nameOrdinal) ? 1.0f : 0.0f;
  out[5] = (dTok < 0) ? 1.0f : 0.0f;
  out[6] = (attrKind == 0) ? 1.0f : 0.0f;
  out[7] = (attrKind == 1) ? 1.0f : 0.0f;
  out[8] = (attrKind == 2) ? 1.0f : 0.0f;
  out[9] = hasBlankBetween ? 1.0f : 0.0f;
}

bool parseTokenKind(const std::string& s, Pnr2Engine::TokenKind& out) noexcept {
  if (s == "word") {
    out = Pnr2Engine::TokenKind::Word;
    return true;
  }
  if (s == "digits") {
    out = Pnr2Engine::TokenKind::Digits;
    return true;
  }
  if (s == "alnum") {
    out = Pnr2Engine::TokenKind::Alnum;
    return true;
  }
  if (s == "punct") {
    out = Pnr2Engine::TokenKind::Punct;
    return true;
  }
  if (s == "tab") {
    out = Pnr2Engine::TokenKind::Tab;
    return true;
  }
  if (s == "nl") {
    out = Pnr2Engine::TokenKind::Nl;
    return true;
  }
  if (s == "blank_nl") {
    out = Pnr2Engine::TokenKind::BlankNl;
    return true;
  }
  return false;
}

bool parseTokenCasing(const std::string& s, Pnr2Engine::TokenCasing& out) noexcept {
  if (s == "none") {
    out = Pnr2Engine::TokenCasing::None;
    return true;
  }
  if (s == "lower") {
    out = Pnr2Engine::TokenCasing::Lower;
    return true;
  }
  if (s == "upper") {
    out = Pnr2Engine::TokenCasing::Upper;
    return true;
  }
  if (s == "title") {
    out = Pnr2Engine::TokenCasing::Title;
    return true;
  }
  if (s == "mixed") {
    out = Pnr2Engine::TokenCasing::Mixed;
    return true;
  }
  return false;
}

} // namespace

// ============================================================================
// Pnr2Engine Implementation
// ============================================================================

Pnr2Engine::Pnr2Engine() {
  // Build BIO transition validity mask (exact mirror of `buildBioValidMask` in `src/neural/model.ts`)
  std::memset(validMask_, 1, sizeof(validMask_));
  for (size_t j = 1; j < NUM_BIO_LABELS; ++j) {
    if ((j % 2U) == 0U) {
      validMask_[0 * NUM_BIO_LABELS + j] = 0;
      const size_t bOfJ = j - 1;
      for (size_t i = 1; i < NUM_BIO_LABELS; ++i) {
        if (i != bOfJ && i != j) {
          validMask_[i * NUM_BIO_LABELS + j] = 0;
        }
      }
    }
  }
  std::memset(startValid_, 1, sizeof(startValid_));
  for (size_t j = 2; j < NUM_BIO_LABELS; j += 2) {
    startValid_[j] = 0;
  }
}

uint16_t Pnr2Engine::lookupCharFactor(uint32_t codePoint) noexcept {
  return getCharTables().lookup(codePoint);
}

std::string Pnr2Engine::makeErrorJson(const std::string& message) {
  std::string out;
  out.reserve(message.size() + 16);
  out.append("{\"error\":");
  appendJsonEscapedString(out, message);
  out.push_back('}');
  return out;
}

void Pnr2Engine::Workspace::ensureSeqCapacity(size_t seqLen, const ModelConfig& cfg) {
  const size_t dimSize = seqLen * cfg.dim;
  const size_t bioSize = seqLen * NUM_BIO_LABELS;
  if (x.size() < dimSize) x.resize(dimSize);
  if (normed.size() < dimSize) normed.resize(dimSize);
  if (dwOut.size() < dimSize) dwOut.resize(dimSize);
  if (h.size() < dimSize) h.resize(dimSize);
  if (emit.size() < bioSize) emit.resize(bioSize);
  if (dp.size() < bioSize) dp.resize(bioSize);
  if (back.size() < bioSize) back.resize(bioSize);
  if (alpha.size() < bioSize) alpha.resize(bioSize);
  if (beta.size() < bioSize) beta.resize(bioSize);
  if (blankPrefix.size() < seqLen + 1) blankPrefix.resize(seqLen + 1);
  const size_t charOutSize = MAX_CHARS_PER_TOKEN * roundUpToPanel(cfg.charHidden);
  if (c3Out.size() < charOutSize) c3Out.resize(charOutSize);
  if (c5Out.size() < charOutSize) c5Out.resize(charOutSize);
  if (pooled.size() < cfg.charHidden * 4) pooled.resize(cfg.charHidden * 4);
  const size_t inCatSize = roundUpToPanel(cfg.tokCharOut) + TOKEN_META_DIM;
  const size_t xPreSize = roundUpToPanel(cfg.dim);
  if (inCat.size() < inCatSize) inCat.resize(inCatSize);
  if (xPre.size() < xPreSize) xPre.resize(xPreSize);
  const size_t pw1Size = POINTWISE_BATCH * roundUpToPanel(cfg.blockHidden);
  const size_t pw2Size = POINTWISE_BATCH * roundUpToPanel(cfg.dim);
  if (pw1Out.size() < pw1Size) pw1Out.resize(pw1Size);
  if (pw2Out.size() < pw2Size) pw2Out.resize(pw2Size);
  if (pooledTmp.size() < cfg.dim) pooledTmp.resize(cfg.dim);
  if (repBuf.size() < cfg.dim * 3) repBuf.resize(cfg.dim * 3);
  if (aProj.size() < cfg.linkDim) aProj.resize(cfg.linkDim);
  if (aU.size() < cfg.linkDim) aU.resize(cfg.linkDim);
}

bool Pnr2Engine::loadModel(const uint8_t* data, size_t size) {
  if (data == nullptr || size < 8) {
    return false;
  }
  if (data[0] != 0x50 || data[1] != 0x4E || data[2] != 0x52 || data[3] != 0x32) {
    return false;
  }

  const uint32_t metaLen = readU32Le(data + 4);
  if (metaLen == 0 || static_cast<size_t>(metaLen) > size - 8) {
    return false;
  }

  const size_t headerEnd = 8 + static_cast<size_t>(metaLen);
  const size_t padMeta = (4 - (headerEnd % 4)) % 4;
  if (padMeta > size - headerEnd) {
    return false;
  }
  const size_t dataBase = headerEnd + padMeta;
  const size_t dataSize = size - dataBase;

  JsonValue metaRoot;
  std::string parseErr;
  JsonParser parser(reinterpret_cast<const char*>(data + 8), metaLen);
  if (!parser.parse(metaRoot, parseErr) || metaRoot.type != JsonValue::Type::Object) {
    return false;
  }

  const JsonValue* versionVal = metaRoot.find("version");
  if (versionVal != nullptr &&
      (versionVal->type != JsonValue::Type::Number || !versionVal->isInt ||
       versionVal->intVal != 2)) {
    return false;
  }

  const JsonValue* tensorsVal = metaRoot.find("tensors");
  if (tensorsVal == nullptr || tensorsVal->type != JsonValue::Type::Array ||
      tensorsVal->arrVal.empty()) {
    return false;
  }

  std::unordered_map<std::string, std::vector<float>> unpacked;
  unpacked.reserve(tensorsVal->arrVal.size());
  size_t totalParams = 0;

  for (const auto& tObj : tensorsVal->arrVal) {
    if (tObj.type != JsonValue::Type::Object) return false;
    const JsonValue* nameV = tObj.find("name");
    const JsonValue* dtypeV = tObj.find("dtype");
    const JsonValue* shapeV = tObj.find("shape");
    const JsonValue* offsetV = tObj.find("offset");
    const JsonValue* byteLenV = tObj.find("byteLength");
    const JsonValue* scalesOffV = tObj.find("scalesOffset");
    const JsonValue* scalesLenV = tObj.find("scalesLength");

    if (!nameV || nameV->type != JsonValue::Type::String || nameV->strVal.empty()) return false;
    if (!dtypeV || dtypeV->type != JsonValue::Type::String) return false;
    if (!shapeV || shapeV->type != JsonValue::Type::Array || shapeV->arrVal.empty()) return false;
    if (!offsetV || offsetV->type != JsonValue::Type::Number || !offsetV->isInt ||
        offsetV->intVal < 0) {
      return false;
    }
    if (!byteLenV || byteLenV->type != JsonValue::Type::Number || !byteLenV->isInt ||
        byteLenV->intVal < 0) {
      return false;
    }
    if (!scalesOffV || scalesOffV->type != JsonValue::Type::Number || !scalesOffV->isInt) {
      return false;
    }
    if (!scalesLenV || scalesLenV->type != JsonValue::Type::Number || !scalesLenV->isInt ||
        scalesLenV->intVal < 0) {
      return false;
    }

    size_t elemCount = 1;
    size_t rows = 0;
    for (size_t si = 0; si < shapeV->arrVal.size(); ++si) {
      const auto& dv = shapeV->arrVal[si];
      if (dv.type != JsonValue::Type::Number || !dv.isInt || dv.intVal <= 0) return false;
      const size_t dim = static_cast<size_t>(dv.intVal);
      if (si == 0) rows = dim;
      if (dim > std::numeric_limits<size_t>::max() / elemCount) return false;
      elemCount *= dim;
    }

    const size_t offset = static_cast<size_t>(offsetV->intVal);
    const size_t byteLength = static_cast<size_t>(byteLenV->intVal);
    if (offset > dataSize || byteLength > dataSize - offset) return false;

    std::vector<float> tensorData;
    if (dtypeV->strVal == "f32") {
      if ((byteLength % 4U) != 0U || (byteLength / 4U) != elemCount) return false;
      tensorData.resize(elemCount);
      const uint8_t* src = data + dataBase + offset;
      for (size_t i = 0; i < elemCount; ++i) {
        tensorData[i] = readF32Le(src + i * 4U);
      }
    } else if (dtypeV->strVal == "i8") {
      if (rows == 0 || byteLength != elemCount || (byteLength % rows) != 0U) return false;
      const size_t cols = byteLength / rows;
      if (scalesOffV->intVal < 0) return false;
      const size_t scalesOffset = static_cast<size_t>(scalesOffV->intVal);
      const size_t scalesLength = static_cast<size_t>(scalesLenV->intVal);
      if (scalesLength != rows) return false;
      if (scalesLength > (std::numeric_limits<size_t>::max() / 4U)) return false;
      const size_t scalesBytes = scalesLength * 4U;
      if (scalesOffset > dataSize || scalesBytes > dataSize - scalesOffset) return false;

      tensorData.resize(elemCount);
      const uint8_t* qSrc = data + dataBase + offset;
      const uint8_t* sSrc = data + dataBase + scalesOffset;
      for (size_t r = 0; r < rows; ++r) {
        const float scale = readF32Le(sSrc + r * 4U);
        const size_t rOff = r * cols;
        for (size_t c = 0; c < cols; ++c) {
          const int8_t q = static_cast<int8_t>(qSrc[rOff + c]);
          tensorData[rOff + c] = static_cast<float>(q) * scale;
        }
      }
    } else {
      return false;
    }

    if (elemCount > std::numeric_limits<size_t>::max() - totalParams) return false;
    totalParams += elemCount;
    unpacked.emplace(nameV->strVal, std::move(tensorData));
  }

  // Bind optional dynamic model config from manifest JSON (defaults to v1 constants!)
  ModelWeights next;
  ModelConfig& cfg = next.cfg;
  if (const JsonValue* cfgV = metaRoot.find("config"); cfgV && cfgV->type == JsonValue::Type::Object) {
    auto readPos = [&](const char* k, size_t& dst) {
      const JsonValue* v = cfgV->find(k);
      if (v && v->type == JsonValue::Type::Number && v->isInt && v->intVal > 0) {
        dst = static_cast<size_t>(v->intVal);
      }
    };
    readPos("dim", cfg.dim);
    readPos("blockHidden", cfg.blockHidden);
    readPos("linkDim", cfg.linkDim);
    readPos("charHidden", cfg.charHidden);
    readPos("tokCharOut", cfg.tokCharOut);
    if (const JsonValue* dilsV = cfgV->find("dilations"); dilsV && dilsV->type == JsonValue::Type::Array && !dilsV->arrVal.empty()) {
      cfg.dilations.clear();
      for (const auto& dv : dilsV->arrVal) {
        if (dv.type != JsonValue::Type::Number || !dv.isInt || dv.intVal <= 0 || dv.intVal > 64) return false;
        cfg.dilations.push_back(static_cast<int>(dv.intVal));
      }
      cfg.numBlocks = cfg.dilations.size();
    }
    if (const JsonValue* h4V = cfgV->find("hasDocTypeHead"); h4V && h4V->type == JsonValue::Type::Bool) {
      cfg.hasDocTypeHead = h4V->boolVal;
    }
  }
  if (cfg.dim > 512 || cfg.blockHidden > 1024 || cfg.numBlocks == 0 || cfg.numBlocks > 16 ||
      cfg.charHidden > 128 || cfg.tokCharOut > 512 || cfg.linkDim > 256) {
    return false;
  }

  auto take = [&unpacked](const std::string& name, size_t expectedLen,
                          std::vector<float>& dst) -> bool {
    auto it = unpacked.find(name);
    if (it == unpacked.end() || it->second.size() != expectedLen) return false;
    dst = std::move(it->second);
    return true;
  };

  if (!take("char_enc.emb_base.weight", 48 * 12, next.embBase)) return false;
  if (!take("char_enc.emb_case.weight", 3 * 4, next.embCase)) return false;
  if (!take("char_enc.emb_mod.weight", 5 * 4, next.embMod)) return false;
  if (!take("char_enc.emb_tone.weight", 6 * 4, next.embTone)) return false;
  if (!take("char_enc.emb_script.weight", 3 * 2, next.embScript)) return false;
  std::vector<float> c3Raw;
  std::vector<float> c5Raw;
  if (!take("char_enc.conv3.weight", cfg.charHidden * CHAR_DIM * 3, c3Raw)) return false;
  if (!take("char_enc.conv3.bias", cfg.charHidden, next.c3B)) return false;
  if (!take("char_enc.conv5.weight", cfg.charHidden * CHAR_DIM * 5, c5Raw)) return false;
  if (!take("char_enc.conv5.bias", cfg.charHidden, next.c5B)) return false;
  next.c3W = packPanels(transposeConv1dWeight(c3Raw, cfg.charHidden, CHAR_DIM, 3), 3 * CHAR_DIM, cfg.charHidden);
  next.c5W = packPanels(transposeConv1dWeight(c5Raw, cfg.charHidden, CHAR_DIM, 5), 5 * CHAR_DIM, cfg.charHidden);
  next.c3B.resize(roundUpToPanel(cfg.charHidden), 0.0f);
  next.c5B.resize(roundUpToPanel(cfg.charHidden), 0.0f);
  std::vector<float> projRaw;
  if (!take("char_enc.proj.weight", cfg.tokCharOut * (cfg.charHidden * 4), projRaw)) return false;
  next.cProjW = packPanels(projRaw, cfg.charHidden * 4, cfg.tokCharOut);
  if (!take("char_enc.proj.bias", cfg.tokCharOut, next.cProjB)) return false;
  next.cProjB.resize(roundUpToPanel(cfg.tokCharOut), 0.0f);
  if (!take("in_proj.weight", cfg.dim * (cfg.tokCharOut + TOKEN_META_DIM), projRaw)) return false;
  next.inProjW = packPanels(projRaw, cfg.tokCharOut + TOKEN_META_DIM, cfg.dim);
  if (!take("in_proj.bias", cfg.dim, next.inProjB)) return false;
  next.inProjB.resize(roundUpToPanel(cfg.dim), 0.0f);
  if (!take("in_norm.weight", cfg.dim, next.inNormW)) return false;
  if (!take("in_norm.bias", cfg.dim, next.inNormB)) return false;

  next.blocks.resize(cfg.numBlocks);
  for (size_t idx = 0; idx < cfg.numBlocks; ++idx) {
    const std::string pfx = "blocks." + std::to_string(idx) + ".";
    auto& blk = next.blocks[idx];
    blk.dilation = cfg.dilations[idx];
    if (!take(pfx + "norm.weight", cfg.dim, blk.normW)) return false;
    if (!take(pfx + "norm.bias", cfg.dim, blk.normB)) return false;
    std::vector<float> dwRaw;
    if (!take(pfx + "dw.weight", cfg.dim * 5, dwRaw)) return false;
    blk.dwW = transposeDepthwiseWeight(dwRaw, cfg.dim, 5);
    if (!take(pfx + "dw.bias", cfg.dim, blk.dwB)) return false;
    std::vector<float> pwRaw;
    if (!take(pfx + "pw1.weight", cfg.blockHidden * cfg.dim, pwRaw)) return false;
    blk.pw1W = packPanels(pwRaw, cfg.dim, cfg.blockHidden);
    if (!take(pfx + "pw1.bias", cfg.blockHidden, blk.pw1B)) return false;
    blk.pw1B.resize(roundUpToPanel(cfg.blockHidden), 0.0f);
    if (!take(pfx + "pw2.weight", cfg.dim * cfg.blockHidden, pwRaw)) return false;
    blk.pw2W = packPanels(pwRaw, cfg.blockHidden, cfg.dim);
    if (!take(pfx + "pw2.bias", cfg.dim, blk.pw2B)) return false;
    blk.pw2B.resize(roundUpToPanel(cfg.dim), 0.0f);
  }

  if (!take("out_norm.weight", cfg.dim, next.outNormW)) return false;
  if (!take("out_norm.bias", cfg.dim, next.outNormB)) return false;
  if (!take("bio_head.weight", NUM_BIO_LABELS * cfg.dim, next.bioW)) return false;
  if (!take("bio_head.bias", NUM_BIO_LABELS, next.bioB)) return false;
  if (!take("crf.transitions", NUM_BIO_LABELS * NUM_BIO_LABELS, next.crfTrans)) return false;
  if (!take("crf.start_transitions", NUM_BIO_LABELS, next.crfStart)) return false;
  if (!take("crf.end_transitions", NUM_BIO_LABELS, next.crfEnd)) return false;
  if (!take("title_gender_head.weight", 3 * cfg.dim, next.tGenW)) return false;
  if (!take("title_gender_head.bias", 3, next.tGenB)) return false;
  if (!take("title_type_head.weight", 4 * cfg.dim, next.tTypeW)) return false;
  if (!take("title_type_head.bias", 4, next.tTypeB)) return false;
  if (cfg.hasDocTypeHead) {
    if (!take("doc_type_head.weight", 3 * cfg.dim, next.dTypeW)) return false;
    if (!take("doc_type_head.bias", 3, next.dTypeB)) return false;
  }
  if (!take("attr_mlp.weight", cfg.linkDim * (cfg.dim * 3), next.attrMlpW)) return false;
  if (!take("attr_mlp.bias", cfg.linkDim, next.attrMlpB)) return false;
  if (!take("name_mlp.weight", cfg.linkDim * (cfg.dim * 3), next.nameMlpW)) return false;
  if (!take("name_mlp.bias", cfg.linkDim, next.nameMlpB)) return false;
  if (!take("biaffine_U", cfg.linkDim * cfg.linkDim, next.biaffineU)) return false;
  if (!take("none_vec", cfg.linkDim, next.noneVec)) return false;
  if (!take("pair_w.weight", PAIR_FEAT_DIM, next.pairW)) return false;

  next.rawBytes = size;
  next.paramCount = totalParams;

  weights_ = std::move(next);
  rawBytes_ = size;
  paramCount_ = totalParams;
  modelLoaded_ = true;
  return true;
}

bool Pnr2Engine::parseTokensJson(const std::string& inputJson,
                                 std::vector<TokenInput>& outTokens,
                                 std::string& errorOut) {
  outTokens.clear();
  JsonValue root;
  JsonParser parser(inputJson.data(), inputJson.size());
  if (!parser.parse(root, errorOut)) {
    return false;
  }
  if (root.type != JsonValue::Type::Object) {
    errorOut = "Input JSON root must be an object";
    return false;
  }
  const JsonValue* tokensVal = root.find("tokens");
  if (tokensVal == nullptr || tokensVal->type != JsonValue::Type::Array) {
    errorOut = "Missing or invalid 'tokens' array";
    return false;
  }
  if (tokensVal->arrVal.size() > MAX_SEQ_TOKENS) {
    errorOut = "Token count exceeds maximum limit of " + std::to_string(MAX_SEQ_TOKENS);
    return false;
  }

  outTokens.reserve(tokensVal->arrVal.size());
  for (size_t idx = 0; idx < tokensVal->arrVal.size(); ++idx) {
    const auto& obj = tokensVal->arrVal[idx];
    if (obj.type != JsonValue::Type::Object) {
      errorOut = "Token element at index " + std::to_string(idx) + " must be an object";
      return false;
    }

    TokenInput tok;
    const JsonValue* cleanV = obj.find("clean");
    const JsonValue* kindV = obj.find("kind");
    const JsonValue* casingV = obj.find("casing");
    const JsonValue* lineIdxV = obj.find("lineIdx");
    const JsonValue* tabColIdxV = obj.find("tabColIdx");
    const JsonValue* spaceBeforeV = obj.find("spaceBefore");
    const JsonValue* spaceAfterV = obj.find("spaceAfter");
    const JsonValue* startV = obj.find("start");
    const JsonValue* endV = obj.find("end");

    if (!cleanV || cleanV->type != JsonValue::Type::String) {
      errorOut = "Token missing string 'clean' at index " + std::to_string(idx);
      return false;
    }
    tok.clean = cleanV->strVal;

    if (!kindV || kindV->type != JsonValue::Type::String ||
        !parseTokenKind(kindV->strVal, tok.kind)) {
      errorOut = "Token invalid 'kind' at index " + std::to_string(idx);
      return false;
    }
    if (!casingV || casingV->type != JsonValue::Type::String ||
        !parseTokenCasing(casingV->strVal, tok.casing)) {
      errorOut = "Token invalid 'casing' at index " + std::to_string(idx);
      return false;
    }
    if (lineIdxV != nullptr) {
      if (lineIdxV->type != JsonValue::Type::Number || !lineIdxV->isInt) {
        errorOut = "Token invalid 'lineIdx' at index " + std::to_string(idx);
        return false;
      }
      tok.lineIdx = static_cast<int32_t>(lineIdxV->intVal);
    }
    if (tabColIdxV != nullptr) {
      if (tabColIdxV->type != JsonValue::Type::Number || !tabColIdxV->isInt) {
        errorOut = "Token invalid 'tabColIdx' at index " + std::to_string(idx);
        return false;
      }
      tok.tabColIdx = static_cast<int32_t>(tabColIdxV->intVal);
    }
    if (spaceBeforeV != nullptr) {
      if (spaceBeforeV->type != JsonValue::Type::Bool) {
        errorOut = "Token invalid 'spaceBefore' at index " + std::to_string(idx);
        return false;
      }
      tok.spaceBefore = spaceBeforeV->boolVal;
    }
    if (spaceAfterV != nullptr) {
      if (spaceAfterV->type != JsonValue::Type::Bool) {
        errorOut = "Token invalid 'spaceAfter' at index " + std::to_string(idx);
        return false;
      }
      tok.spaceAfter = spaceAfterV->boolVal;
    }
    if (startV != nullptr && startV->type == JsonValue::Type::Number && startV->isInt) {
      tok.start = static_cast<int32_t>(startV->intVal);
    }
    if (endV != nullptr && endV->type == JsonValue::Type::Number && endV->isInt) {
      tok.end = static_cast<int32_t>(endV->intVal);
    }

    outTokens.push_back(std::move(tok));
  }
  return true;
}

bool Pnr2Engine::inferTokens(const std::vector<TokenInput>& tokens,
                             Prediction& out,
                             std::string& errorOut) {
  if (!modelLoaded_) {
    errorOut = "Model not loaded";
    return false;
  }

  const size_t T = tokens.size();
  if (T > MAX_SEQ_TOKENS) {
    errorOut = "Token count exceeds maximum limit of " + std::to_string(MAX_SEQ_TOKENS);
    return false;
  }

  const auto t0 = std::chrono::steady_clock::now();

  out.bioIds.clear();
  out.marginals.clear();
  out.spans.clear();
  out.titleAttrs.clear();
  out.docAttrs.clear();
  out.links.clear();

  if (T == 0) {
    const auto t1 = std::chrono::steady_clock::now();
    out.inferenceMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
    lastInferenceMs_ = out.inferenceMs;
    return true;
  }

  const ModelConfig& cfg = weights_.cfg;
  scratch_.ensureSeqCapacity(T, cfg);

  uint8_t baseBuf[MAX_CHARS_PER_TOKEN];
  uint8_t caseBuf[MAX_CHARS_PER_TOKEN];
  uint8_t modBuf[MAX_CHARS_PER_TOKEN];
  uint8_t toneBuf[MAX_CHARS_PER_TOKEN];
  uint8_t scriptBuf[MAX_CHARS_PER_TOKEN];
  float charPadded[(MAX_CHARS_PER_TOKEN + 2 * CHAR_PAD) * CHAR_DIM] = {};
  float* const charBuf = charPadded + CHAR_PAD * CHAR_DIM;
  const size_t charStride = roundUpToPanel(cfg.charHidden);
  float* c3Out = scratch_.c3Out.data();
  float* c5Out = scratch_.c5Out.data();
  float* pooled = scratch_.pooled.data();
  float* inCat = scratch_.inCat.data();
  float* xPre = scratch_.xPre.data();

  const auto& tables = getCharTables();

  // 1. Factored CharCNN + Token Meta -> x[T, DIM]
  for (size_t t = 0; t < T; ++t) {
    const auto& tok = tokens[t];
    std::memset(baseBuf, 0, sizeof(baseBuf));
    std::memset(caseBuf, 0, sizeof(caseBuf));
    std::memset(modBuf, 0, sizeof(modBuf));
    std::memset(toneBuf, 0, sizeof(toneBuf));
    std::memset(scriptBuf, 0, sizeof(scriptBuf));

    const size_t cpLen = decodeUtf8CodePoints(tok.clean, scratch_.cpScratch);
    size_t rawLen = cpLen;
    if (cpLen <= MAX_CHARS_PER_TOKEN) {
      for (size_t i = 0; i < cpLen; ++i) {
        const uint16_t p = tables.lookup(scratch_.cpScratch[i]);
        baseBuf[i] = static_cast<uint8_t>(p & 63U);
        caseBuf[i] = static_cast<uint8_t>((p >> 6U) & 3U);
        modBuf[i] = static_cast<uint8_t>((p >> 8U) & 7U);
        toneBuf[i] = static_cast<uint8_t>((p >> 11U) & 7U);
        scriptBuf[i] = static_cast<uint8_t>((p >> 14U) & 3U);
      }
    } else {
      rawLen = MAX_CHARS_PER_TOKEN;
      for (size_t i = 0; i < 12; ++i) {
        const uint16_t p = tables.lookup(scratch_.cpScratch[i]);
        baseBuf[i] = static_cast<uint8_t>(p & 63U);
        caseBuf[i] = static_cast<uint8_t>((p >> 6U) & 3U);
        modBuf[i] = static_cast<uint8_t>((p >> 8U) & 7U);
        toneBuf[i] = static_cast<uint8_t>((p >> 11U) & 7U);
        scriptBuf[i] = static_cast<uint8_t>((p >> 14U) & 3U);
      }
      for (size_t i = 0; i < 4; ++i) {
        const uint16_t p = tables.lookup(scratch_.cpScratch[cpLen - 4 + i]);
        const size_t idx = 12 + i;
        baseBuf[idx] = static_cast<uint8_t>(p & 63U);
        caseBuf[idx] = static_cast<uint8_t>((p >> 6U) & 3U);
        modBuf[idx] = static_cast<uint8_t>((p >> 8U) & 7U);
        toneBuf[idx] = static_cast<uint8_t>((p >> 11U) & 7U);
        scriptBuf[idx] = static_cast<uint8_t>((p >> 14U) & 3U);
      }
    }

    const size_t L = std::max<size_t>(1, rawLen);
    // Exact border-padding parity: fill positions 0..min(16, L+2) seen by conv5 for t in [0..L-1]
    const size_t fillEnd = std::min<size_t>(MAX_CHARS_PER_TOKEN, L + 2);
    for (size_t i = 0; i < fillEnd; ++i) {
      float* __restrict dst = charBuf + i * CHAR_DIM;
      std::memcpy(dst, weights_.embBase.data() + static_cast<size_t>(baseBuf[i]) * 12,
                  12 * sizeof(float));
      std::memcpy(dst + 12, weights_.embCase.data() + static_cast<size_t>(caseBuf[i]) * 4,
                  4 * sizeof(float));
      std::memcpy(dst + 16, weights_.embMod.data() + static_cast<size_t>(modBuf[i]) * 4,
                  4 * sizeof(float));
      std::memcpy(dst + 20, weights_.embTone.data() + static_cast<size_t>(toneBuf[i]) * 4,
                  4 * sizeof(float));
      const size_t scOff = static_cast<size_t>(scriptBuf[i]) * 2;
      dst[24] = weights_.embScript[scOff];
      dst[25] = weights_.embScript[scOff + 1];
    }

    linearPacked(charBuf - CHAR_DIM, CHAR_DIM, L, weights_.c3W.data(), weights_.c3B.data(),
                 3 * CHAR_DIM, cfg.charHidden, c3Out);
    linearPacked(charBuf - 2 * CHAR_DIM, CHAR_DIM, L, weights_.c5W.data(), weights_.c5B.data(),
                 5 * CHAR_DIM, cfg.charHidden, c5Out);
    geluInplace(c3Out, L * charStride);
    geluInplace(c5Out, L * charStride);

    const float invL = 1.0f / static_cast<float>(L);
    for (size_t c = 0; c < cfg.charHidden; ++c) {
      float mx3 = -std::numeric_limits<float>::infinity();
      float s3 = 0.0f;
      float mx5 = -std::numeric_limits<float>::infinity();
      float s5 = 0.0f;
      for (size_t i = 0; i < L; ++i) {
        const float v3 = c3Out[i * charStride + c];
        const float v5 = c5Out[i * charStride + c];
        if (v3 > mx3) mx3 = v3;
        if (v5 > mx5) mx5 = v5;
        s3 += v3;
        s5 += v5;
      }
      pooled[c] = mx3;
      pooled[cfg.charHidden + c] = s3 * invL;
      pooled[cfg.charHidden * 2 + c] = mx5;
      pooled[cfg.charHidden * 3 + c] = s5 * invL;
    }

    linearPacked(pooled, 0, 1, weights_.cProjW.data(), weights_.cProjB.data(),
                 cfg.charHidden * 4, cfg.tokCharOut, inCat);

    // 16-dim Token Meta encoder
    float* metaOut = inCat + cfg.tokCharOut;
    std::memset(metaOut, 0, TOKEN_META_DIM * sizeof(float));
    metaOut[static_cast<size_t>(tok.kind)] = 1.0f;
    metaOut[7 + static_cast<size_t>(tok.casing)] = 1.0f;
    metaOut[12] = static_cast<float>(
        std::min(1.5, std::log1p(static_cast<double>(cpLen)) / 3.0));
    size_t digits = 0;
    for (const unsigned char ch : tok.clean) {
      if (ch >= '0' && ch <= '9') ++digits;
    }
    metaOut[13] = cpLen > 0 ? static_cast<float>(static_cast<double>(digits) /
                                                 static_cast<double>(cpLen))
                            : 0.0f;
    metaOut[14] = tok.spaceBefore ? 1.0f : 0.0f;
    metaOut[15] = tok.spaceAfter ? 1.0f : 0.0f;

    linearPacked(inCat, 0, 1, weights_.inProjW.data(), weights_.inProjB.data(),
                 cfg.tokCharOut + TOKEN_META_DIM, cfg.dim, xPre);
    layerNormRow(xPre, weights_.inNormW.data(), weights_.inNormB.data(), cfg.dim,
                 scratch_.x.data() + t * cfg.dim);
  }

  // 2. Pre-Norm Depthwise-Separable Dilated CNN blocks (dynamic depth & width)
  float* pw1Out = scratch_.pw1Out.data();
  float* pw2Out = scratch_.pw2Out.data();
  const size_t pw1Stride = roundUpToPanel(cfg.blockHidden);
  const size_t pw2Stride = roundUpToPanel(cfg.dim);
  for (size_t bi = 0; bi < cfg.numBlocks; ++bi) {
    const auto& blk = weights_.blocks[bi];
    for (size_t t = 0; t < T; ++t) {
      layerNormRow(scratch_.x.data() + t * cfg.dim, blk.normW.data(), blk.normB.data(), cfg.dim,
                   scratch_.normed.data() + t * cfg.dim);
    }
    depthwiseConv1dDilatedDyn(scratch_.normed.data(), T, cfg.dim, 5, blk.dwW.data(),
                              blk.dwB.data(), blk.dilation, scratch_.dwOut.data());
    for (size_t t = 0; t < T; t += POINTWISE_BATCH) {
      const size_t rows = std::min(POINTWISE_BATCH, T - t);
      linearPacked(scratch_.dwOut.data() + t * cfg.dim, cfg.dim, rows, blk.pw1W.data(),
                   blk.pw1B.data(), cfg.dim, cfg.blockHidden, pw1Out);
      geluInplace(pw1Out, rows * pw1Stride);
      linearPacked(pw1Out, pw1Stride, rows, blk.pw2W.data(), blk.pw2B.data(), cfg.blockHidden,
                   cfg.dim, pw2Out);
      for (size_t r = 0; r < rows; ++r) {
        float* __restrict xRow = scratch_.x.data() + (t + r) * cfg.dim;
        const float* __restrict dRow = pw2Out + r * pw2Stride;
        for (size_t d = 0; d < cfg.dim; ++d) xRow[d] += dRow[d];
      }
    }
  }

  for (size_t t = 0; t < T; ++t) {
    layerNormRow(scratch_.x.data() + t * cfg.dim, weights_.outNormW.data(), weights_.outNormB.data(),
                 cfg.dim, scratch_.h.data() + t * cfg.dim);
  }

  // 3. Head 1: BIO emissions + BIO-masked Viterbi + Forward-Backward marginals
  constexpr size_t C = NUM_BIO_LABELS;
  for (size_t t = 0; t < T; ++t) {
    linearRowDyn(scratch_.h.data() + t * cfg.dim, weights_.bioW.data(),
                 weights_.bioB.data(), cfg.dim, NUM_BIO_LABELS, scratch_.emit.data() + t * C);
  }

  constexpr float NEG = -1e4f;
  for (size_t c = 0; c < C; ++c) {
    scratch_.dp[c] = (startValid_[c] ? weights_.crfStart[c] : NEG) + scratch_.emit[c];
  }
  for (size_t t = 1; t < T; ++t) {
    const size_t prevOff = (t - 1) * C;
    const size_t curOff = t * C;
    for (size_t j = 0; j < C; ++j) {
      float best = -std::numeric_limits<float>::infinity();
      int8_t bestI = 0;
      for (size_t i = 0; i < C; ++i) {
        const float tr = validMask_[i * C + j] ? weights_.crfTrans[i * C + j] : NEG;
        const float sc = scratch_.dp[prevOff + i] + tr;
        if (sc > best) {
          best = sc;
          bestI = static_cast<int8_t>(i);
        }
      }
      scratch_.dp[curOff + j] = best + scratch_.emit[curOff + j];
      scratch_.back[curOff + j] = bestI;
    }
  }

  uint8_t bestLast = 0;
  float bestScore = -std::numeric_limits<float>::infinity();
  for (size_t c = 0; c < C; ++c) {
    const float sc = scratch_.dp[(T - 1) * C + c] + weights_.crfEnd[c];
    if (sc > bestScore) {
      bestScore = sc;
      bestLast = static_cast<uint8_t>(c);
    }
  }

  out.bioIds.resize(T);
  out.bioIds[T - 1] = bestLast;
  for (size_t t = T - 1; t > 0; --t) {
    out.bioIds[t - 1] = static_cast<uint8_t>(scratch_.back[t * C + out.bioIds[t]]);
  }

  // Forward-backward (BIO-masked) for calibrated per-token marginals
  float tmp[C];
  for (size_t c = 0; c < C; ++c) {
    scratch_.alpha[c] = (startValid_[c] ? weights_.crfStart[c] : NEG) + scratch_.emit[c];
  }
  for (size_t t = 1; t < T; ++t) {
    const size_t pOff = (t - 1) * C;
    const size_t cOff = t * C;
    for (size_t j = 0; j < C; ++j) {
      for (size_t i = 0; i < C; ++i) {
        const float tr = validMask_[i * C + j] ? weights_.crfTrans[i * C + j] : NEG;
        tmp[i] = scratch_.alpha[pOff + i] + tr;
      }
      scratch_.alpha[cOff + j] = logSumExp(tmp, C) + scratch_.emit[cOff + j];
    }
  }
  for (size_t c = 0; c < C; ++c) {
    scratch_.beta[(T - 1) * C + c] = weights_.crfEnd[c];
    tmp[c] = scratch_.alpha[(T - 1) * C + c] + weights_.crfEnd[c];
  }
  const float logZ = logSumExp(tmp, C);
  for (size_t t = T - 1; t > 0; --t) {
    const size_t cOff = (t - 1) * C;
    const size_t nOff = t * C;
    for (size_t i = 0; i < C; ++i) {
      for (size_t j = 0; j < C; ++j) {
        const float tr = validMask_[i * C + j] ? weights_.crfTrans[i * C + j] : NEG;
        tmp[j] = tr + scratch_.emit[nOff + j] + scratch_.beta[nOff + j];
      }
      scratch_.beta[cOff + i] = logSumExp(tmp, C);
    }
  }

  out.marginals.resize(T);
  for (size_t t = 0; t < T; ++t) {
    const uint8_t tag = out.bioIds[t];
    const double p = std::exp(static_cast<double>(scratch_.alpha[t * C + tag]) +
                              static_cast<double>(scratch_.beta[t * C + tag]) -
                              static_cast<double>(logZ));
    out.marginals[t] = static_cast<float>(std::min(1.0, std::max(0.0, p)));
  }

  // Extract spans
  // BIO IDs: 0=O, 1=B-NAME, 2=I-NAME, 3=B-CONTACT_NAME, 4=I-CONTACT_NAME,
  // 5=B-TITLE, 6=I-TITLE, 7=B-DOB, 8=I-DOB, 9=B-DOC, 10=I-DOC, 11=B-DATE_OTHER, 12=I-DATE_OTHER
  scratch_.nameSpanIndices.clear();
  scratch_.titleSpanIndices.clear();
  scratch_.docSpanIndices.clear();
  scratch_.attrSpanIndices.clear();

  for (size_t i = 0; i < T;) {
    const uint8_t tag = out.bioIds[i];
    if (tag >= 1 && (tag % 2U) == 1U) {
      const uint8_t labelId = static_cast<uint8_t>((tag - 1) / 2);
      const uint8_t insideTag = static_cast<uint8_t>(tag + 1);
      size_t j = i + 1;
      float minP = out.marginals[i];
      while (j < T && out.bioIds[j] == insideTag) {
        if (out.marginals[j] < minP) minP = out.marginals[j];
        ++j;
      }
      const size_t spanIdx = out.spans.size();
      out.spans.push_back(NeuralSpan{labelId, static_cast<int32_t>(i), static_cast<int32_t>(j),
                                     minP});
      if (labelId == 0) {
        scratch_.nameSpanIndices.push_back(spanIdx);
      } else if (labelId == 2) {
        scratch_.titleSpanIndices.push_back(spanIdx);
        scratch_.attrSpanIndices.push_back(spanIdx);
      } else if (labelId == 3) {
        scratch_.attrSpanIndices.push_back(spanIdx);
      } else if (labelId == 4) {
        scratch_.docSpanIndices.push_back(spanIdx);
        scratch_.attrSpanIndices.push_back(spanIdx);
      }
      i = j;
    } else {
      ++i;
    }
  }

  // 4. Head 2: TITLE attributes
  float* pooledTit = scratch_.pooledTmp.data();
  float gLogits[3];
  float tLogits[4];
  out.titleAttrs.reserve(scratch_.titleSpanIndices.size());
  for (const size_t spanIdx : scratch_.titleSpanIndices) {
    const auto& ts = out.spans[spanIdx];
    const float inv = 1.0f / static_cast<float>(std::max<int32_t>(1, ts.tEnd - ts.tStart));
    for (size_t d = 0; d < cfg.dim; ++d) {
      float sum = 0.0f;
      for (int32_t t = ts.tStart; t < ts.tEnd; ++t) {
        sum += scratch_.h[static_cast<size_t>(t) * cfg.dim + d];
      }
      pooledTit[d] = sum * inv;
    }
    linearRowDyn(pooledTit, weights_.tGenW.data(), weights_.tGenB.data(), cfg.dim, 3, gLogits);
    softmaxInplace(gLogits, 3);
    linearRowDyn(pooledTit, weights_.tTypeW.data(), weights_.tTypeB.data(), cfg.dim, 4, tLogits);
    softmaxInplace(tLogits, 4);

    uint8_t gBest = 0;
    for (uint8_t k = 1; k < 3; ++k) {
      if (gLogits[k] > gLogits[gBest]) gBest = k;
    }
    uint8_t tBest = 0;
    for (uint8_t k = 1; k < 4; ++k) {
      if (tLogits[k] > tLogits[tBest]) tBest = k;
    }
    out.titleAttrs.push_back(TitleAttrPrediction{gBest, gLogits[gBest], tBest, tLogits[tBest]});
  }

  // 4b. Optional Head 4: DOC type (`0=UNKNOWN, 1=CCCD, 2=PASSPORT`)
  if (cfg.hasDocTypeHead) {
    float dLogits[3];
    out.docAttrs.reserve(scratch_.docSpanIndices.size());
    for (const size_t spanIdx : scratch_.docSpanIndices) {
      const auto& ds = out.spans[spanIdx];
      const float inv = 1.0f / static_cast<float>(std::max<int32_t>(1, ds.tEnd - ds.tStart));
      for (size_t d = 0; d < cfg.dim; ++d) {
        float sum = 0.0f;
        for (int32_t t = ds.tStart; t < ds.tEnd; ++t) {
          sum += scratch_.h[static_cast<size_t>(t) * cfg.dim + d];
        }
        pooledTit[d] = sum * inv;
      }
      linearRowDyn(pooledTit, weights_.dTypeW.data(), weights_.dTypeB.data(), cfg.dim, 3, dLogits);
      softmaxInplace(dLogits, 3);
      uint8_t dBest = 0;
      for (uint8_t k = 1; k < 3; ++k) {
        if (dLogits[k] > dLogits[dBest]) dBest = k;
      }
      out.docAttrs.push_back(DocAttrPrediction{dBest, dLogits[dBest]});
    }
  }

  // 5. Head 3: Biaffine linkDim + 10d pair geometry
  const size_t N = scratch_.nameSpanIndices.size();
  float* repBuf = scratch_.repBuf.data();
  if (scratch_.nameProj.size() < (N + 1) * cfg.linkDim) {
    scratch_.nameProj.resize((N + 1) * cfg.linkDim);
  }
  for (size_t ni = 0; ni < N; ++ni) {
    const auto& ns = out.spans[scratch_.nameSpanIndices[ni]];
    spanReprDyn(scratch_.h.data(), cfg.dim, ns.tStart, ns.tEnd, repBuf);
    float* dst = scratch_.nameProj.data() + ni * cfg.linkDim;
    linearRowDyn(repBuf, weights_.nameMlpW.data(), weights_.nameMlpB.data(),
                 cfg.dim * 3, cfg.linkDim, dst);
    for (size_t d = 0; d < cfg.linkDim; ++d) dst[d] = gelu(dst[d]);
  }
  std::memcpy(scratch_.nameProj.data() + N * cfg.linkDim, weights_.noneVec.data(),
              cfg.linkDim * sizeof(float));

  scratch_.blankPrefix[0] = 0;
  for (size_t k = 0; k < T; ++k) {
    scratch_.blankPrefix[k + 1] =
        scratch_.blankPrefix[k] + (tokens[k].kind == TokenKind::BlankNl ? 1 : 0);
  }
  auto hasBlankBetween = [this](int32_t a, int32_t b) noexcept -> bool {
    const int32_t lo = a < b ? a : b;
    const int32_t hi = a < b ? b : a;
    return scratch_.blankPrefix[static_cast<size_t>(hi)] >
           scratch_.blankPrefix[static_cast<size_t>(lo)];
  };

  float* aProj = scratch_.aProj.data();
  float* aU = scratch_.aU.data();
  float pf[PAIR_FEAT_DIM];
  int32_t ordCount[3] = {0, 0, 0};

  out.links.reserve(scratch_.attrSpanIndices.size());
  for (const size_t spanIdx : scratch_.attrSpanIndices) {
    const auto& as = out.spans[spanIdx];
    const uint8_t ak = (as.labelId == 2) ? 0 : (as.labelId == 3 ? 1 : 2);
    const int32_t aOrd = ordCount[ak]++;

    spanReprDyn(scratch_.h.data(), cfg.dim, as.tStart, as.tEnd, repBuf);
    linearRowDyn(repBuf, weights_.attrMlpW.data(), weights_.attrMlpB.data(),
                 cfg.dim * 3, cfg.linkDim, aProj);
    for (size_t d = 0; d < cfg.linkDim; ++d) aProj[d] = gelu(aProj[d]);

    for (size_t j = 0; j < cfg.linkDim; ++j) {
      float sum = 0.0f;
      for (size_t i = 0; i < cfg.linkDim; ++i) {
        sum += aProj[i] * weights_.biaffineU[i * cfg.linkDim + j];
      }
      aU[j] = sum;
    }

    LinkPrediction lp;
    lp.attrSpan = as;
    lp.attrKind = ak;
    lp.probs.resize(N + 1);

    for (size_t ni = 0; ni <= N; ++ni) {
      float sc = 0.0f;
      const float* nPtr = scratch_.nameProj.data() + ni * cfg.linkDim;
      for (size_t j = 0; j < cfg.linkDim; ++j) sc += aU[j] * nPtr[j];
      if (ni < N) {
        const auto& ns = out.spans[scratch_.nameSpanIndices[ni]];
        const auto& at = tokens[static_cast<size_t>(as.tStart)];
        const auto& nt = tokens[static_cast<size_t>(ns.tStart)];
        computePairFeatures(at.lineIdx, as.tStart, at.tabColIdx, aOrd, ak, nt.lineIdx, ns.tStart,
                            nt.tabColIdx, static_cast<int32_t>(ni),
                            hasBlankBetween(as.tStart, ns.tStart), pf);
        for (size_t p = 0; p < PAIR_FEAT_DIM; ++p) sc += pf[p] * weights_.pairW[p];
      }
      lp.probs[ni] = sc;
    }

    softmaxInplace(lp.probs.data(), N + 1);
    size_t best = 0;
    for (size_t k = 1; k <= N; ++k) {
      if (lp.probs[k] > lp.probs[best]) best = k;
    }
    lp.targetNameIdx = (best < N) ? static_cast<int32_t>(best) : -1;
    lp.conf = lp.probs[best];
    out.links.push_back(std::move(lp));
  }

  const auto t1 = std::chrono::steady_clock::now();
  out.inferenceMs = std::chrono::duration<double, std::milli>(t1 - t0).count();
  lastInferenceMs_ = out.inferenceMs;
  return true;
}

std::string Pnr2Engine::serializePredictionJson(const Prediction& pred) {
  std::string out;
  out.reserve(512 + pred.bioIds.size() * 24 + pred.links.size() * 96);

  out.append("{\"bioIds\":[");
  for (size_t i = 0; i < pred.bioIds.size(); ++i) {
    if (i > 0) out.push_back(',');
    appendJsonInt(out, pred.bioIds[i]);
  }

  out.append("],\"bioLabels\":[");
  for (size_t i = 0; i < pred.bioIds.size(); ++i) {
    if (i > 0) out.push_back(',');
    const uint8_t id = pred.bioIds[i] < NUM_BIO_LABELS ? pred.bioIds[i] : 0;
    out.push_back('"');
    out.append(BIO_LABEL_NAMES[id]);
    out.push_back('"');
  }

  out.append("],\"marginals\":[");
  for (size_t i = 0; i < pred.marginals.size(); ++i) {
    if (i > 0) out.push_back(',');
    appendJsonFloat(out, pred.marginals[i]);
  }

  out.append("],\"spans\":[");
  for (size_t i = 0; i < pred.spans.size(); ++i) {
    if (i > 0) out.push_back(',');
    appendSpanJson(out, pred.spans[i]);
  }

  out.append("],\"titleAttrs\":[");
  for (size_t i = 0; i < pred.titleAttrs.size(); ++i) {
    if (i > 0) out.push_back(',');
    const auto& ta = pred.titleAttrs[i];
    out.append("{\"gender\":");
    appendJsonInt(out, ta.gender);
    out.append(",\"genderConf\":");
    appendJsonFloat(out, ta.genderConf);
    out.append(",\"type\":");
    appendJsonInt(out, ta.type);
    out.append(",\"typeConf\":");
    appendJsonFloat(out, ta.typeConf);
    out.push_back('}');
  }

  out.append("],\"docAttrs\":[");
  for (size_t i = 0; i < pred.docAttrs.size(); ++i) {
    if (i > 0) out.push_back(',');
    const auto& da = pred.docAttrs[i];
    out.append("{\"docType\":");
    appendJsonInt(out, da.docType);
    out.append(",\"docTypeConf\":");
    appendJsonFloat(out, da.docTypeConf);
    out.push_back('}');
  }

  out.append("],\"links\":[");
  for (size_t i = 0; i < pred.links.size(); ++i) {
    if (i > 0) out.push_back(',');
    const auto& lk = pred.links[i];
    out.append("{\"attrSpan\":");
    appendSpanJson(out, lk.attrSpan);
    out.append(",\"attrKind\":");
    appendJsonInt(out, lk.attrKind);
    out.append(",\"targetNameIdx\":");
    appendJsonInt(out, lk.targetNameIdx);
    out.append(",\"conf\":");
    appendJsonFloat(out, lk.conf);
    out.append(",\"probs\":[");
    for (size_t p = 0; p < lk.probs.size(); ++p) {
      if (p > 0) out.push_back(',');
      appendJsonFloat(out, lk.probs[p]);
    }
    out.append("]}");
  }

  out.append("],\"inferenceMs\":");
  appendJsonFloat(out, pred.inferenceMs);
  out.push_back('}');
  return out;
}

std::string Pnr2Engine::inferJson(const std::string& inputJson) {
  if (!modelLoaded_) {
    return makeErrorJson("Model not loaded");
  }

  std::vector<TokenInput> tokens;
  std::string err;
  if (!parseTokensJson(inputJson, tokens, err)) {
    return makeErrorJson(err);
  }

  Prediction pred;
  if (!inferTokens(tokens, pred, err)) {
    return makeErrorJson(err);
  }

  return serializePredictionJson(pred);
}

} // namespace margelo::nitro::datacomvn_tinyaeroner
