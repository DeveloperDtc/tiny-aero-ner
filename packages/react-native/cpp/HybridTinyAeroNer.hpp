#pragma once

#include "HybridTinyAeroNerSpec.hpp"
#include "Pnr2Engine.hpp"

#include <NitroModules/Promise.hpp>
#include <mutex>
#include <optional>
#include <string>

namespace margelo::nitro::datacomvn_tinyaeroner {

/**
 * Shared C++20 Nitro HybridObject implementation for `@datacomvn/tiny-aero-ner`.
 *
 * Runs identically on iOS and Android via Nitro Modules JSI bindings.
 * `parse()` executes the full pipeline in C++20 (Tokenizer -> Chunker -> PNR2
 * INT8 model -> deterministic calendar/CCCD/age validation) with zero JS heuristics.
 */
class HybridTinyAeroNer final : public HybridTinyAeroNerSpec {
public:
  HybridTinyAeroNer();
  ~HybridTinyAeroNer() override = default;

  std::string getEngineInfo() override;
  bool loadModel(const std::shared_ptr<ArrayBuffer>& weightsBuffer) override;
  bool isModelLoaded() override;
  std::string parse(const std::string& rawText,
                    const std::optional<std::string>& flightDate,
                    const std::optional<std::string>& today) override;
  std::shared_ptr<Promise<std::string>> parseAsync(
      const std::string& rawText,
      const std::optional<std::string>& flightDate,
      const std::optional<std::string>& today) override;
  std::string inferJson(const std::string& inputJson) override;

private:
  static constexpr const char* ENGINE_NAME = "nitro-cpp";
  static constexpr const char* ENGINE_VERSION = "1.0.1";
  static constexpr const char* MODEL_FORMAT = "PNR2";

  std::mutex _mutex;
  Pnr2Engine _engine;
};

} // namespace margelo::nitro::datacomvn_tinyaeroner
