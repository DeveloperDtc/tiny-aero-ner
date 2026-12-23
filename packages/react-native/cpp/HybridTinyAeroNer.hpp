#pragma once

#include "HybridTinyAeroNerSpec.hpp"
#include "Pnr2Engine.hpp"

#include <mutex>
#include <string>

namespace margelo::nitro::datacomvn_tinyaeroner {

/**
 * Shared C++20 Nitro HybridObject implementation for `@datacomvn/tiny-aero-ner`.
 *
 * Runs identically on iOS and Android via Nitro Modules JSI bindings.
 * Consumes the exact same `PNR2` INT8 binary (`model.pnr2`, ~132.7 KB) used by
 * the pure-TypeScript runtime (`PureTsRunner`) in Expo Go / Web / Node.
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

  std::mutex _mutex;
  Pnr2Engine _engine;
};

} // namespace margelo::nitro::datacomvn_tinyaeroner
