#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "Pnr2Engine.hpp"

namespace margelo::nitro::datacomvn_tinyaeroner {

/**
 * Zero-dependency C++20 Unicode-safe tokenizer mirroring `src/normalize.ts` + `src/tokenize.ts`.
 *
 * - Normalizes CRLF/CR, NBSP, smart dashes/quotes, zero-width characters, and Vietnamese NFD->NFC.
 * - Preserves exact UTF-16 code-unit `start`/`end` offsets back into the raw input string (matching JS).
 * - Preserves `tab`, `nl`, `blank_nl` tokens and avoids fusing GDS prefixes (`1.1NGUYEN`, `NM1NGUYEN`).
 */
namespace Tokenizer {

struct RawOffsetMap {
  std::string clean;
  // Maps clean byte index [0..clean.size()] -> raw UTF-16 code unit index
  std::vector<int32_t> cleanByteToRawUtf16;
};

struct TokenizedDoc {
  std::string raw;
  std::string clean;
  std::vector<Pnr2Engine::TokenInput> tokens;
};

/** Decode one UTF-8 code point at `pos`; advances `pos`. Returns U+FFFD on invalid bytes. */
uint32_t nextUtf8(const std::string& s, size_t& pos) noexcept;

/** Append one Unicode code point encoded as UTF-8. */
void appendUtf8(std::string& out, uint32_t cp);

/** Fold a UTF-8 string to lowercase ASCII (`Đ/đ -> d`, Vietnamese diacritics stripped). */
std::string foldAscii(const std::string& input);

/** Uppercase ASCII (`Đ/đ -> D`, Vietnamese diacritics stripped). */
std::string toAsciiUpper(const std::string& input);

/** Clean ASCII uppercase name matching `src/normalize.ts:cleanNameAscii`. */
std::string cleanNameAscii(const std::string& input);

/** Normalize input text and build exact clean-byte -> raw-UTF-16 offset map. */
RawOffsetMap normalizeText(const std::string& raw);

/** Tokenize raw UTF-8 text into `Pnr2Engine::TokenInput` sequence. */
TokenizedDoc tokenize(const std::string& raw);

} // namespace Tokenizer

} // namespace margelo::nitro::datacomvn_tinyaeroner
