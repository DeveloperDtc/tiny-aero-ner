#pragma once

#include "HybridTinyAeroNerSpec.hpp"

#include <cstdint>
#include <mutex>
#include <string>
#include <vector>

namespace margelo::nitro::datacomvn_tinyaeroner {

/**
 * Shared C++20 Nitro HybridObject implementation for `@datacomvn/tiny-aero-ner`.
 *
 * Runs identically on iOS and Android via Nitro Modules JSI bindings.
 * Consumes the exact same `PNR2` INT8 binary (`model.pnr2`, ~132.7 KB) used by
 * the pure-TypeScript runtime (`PureTsRunner`) in Expo Go / Web / Node.
 *
 * TODO (post-Iter 5): Port the ~300-line `HierSepCNN_CRF` INT8 unpacker and
 * forward/Viterbi inference kernel from `src/neural/` into this class once
 * Iter 5 weights are frozen.
 */
class HybridTinyAeroNer final : public HybridTinyAeroNerSpec {
public:
  HybridTinyAeroNer();
  ~HybridTinyAeroNer() override = default;

  std::string getEngineInfo() override;
  bool loadModel(const std::shared_ptr<ArrayBuffer>& weightsBuffer) override;
  bool isModelLoaded() override;
  std::string inferJson(const std::string& inputJson) override;

private:
  static constexpr const char* ENGINE_NAME = "nitro-cpp";
  static constexpr const char* ENGINE_VERSION = "0.1.0";
  static constexpr const char* MODEL_FORMAT = "PNR2";

  static bool validatePnr2Header(const uint8_t* data, size_t size) noexcept;

  std::mutex _mutex;
  std::vector<uint8_t> _weightsBytes;
  bool _modelLoaded = false;
};

} // namespace margelo::nitro::datacomvn_tinyaeroner
