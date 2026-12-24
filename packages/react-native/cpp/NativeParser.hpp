#pragma once

#include <string>

#include "Pnr2Engine.hpp"

namespace margelo::nitro::datacomvn_tinyaeroner {

/**
 * Pure end-to-end C++20 inference & deterministic validation pipeline.
 *
 * Flow: raw UTF-8 text -> Tokenizer -> real-token Chunker (<= 512)
 *       -> Pnr2Engine -> pure Biaffine 1-to-1 assignment
 *       -> deterministic math validators (civil calendar, CCCD 07/2016, UTC age bounds, ASCII name)
 *       -> ParseResult JSON matching `src/types.ts`.
 *
 * Strictly zero language heuristics (no cue-word regexes, no GDS pre-parser, no title/name dicts).
 */
namespace NativeParser {

std::string parseToJson(Pnr2Engine& engine,
                        const std::string& rawText,
                        const std::string& flightDateIso,
                        const std::string& todayIso);

} // namespace NativeParser

} // namespace margelo::nitro::datacomvn_tinyaeroner
