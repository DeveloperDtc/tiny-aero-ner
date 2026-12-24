#include "HybridTinyAeroNer.hpp"
#include "NativeParser.hpp"

#include <cstdio>
#include <exception>
#include <sstream>

namespace margelo::nitro::datacomvn_tinyaeroner {

HybridTinyAeroNer::HybridTinyAeroNer() : HybridObject(TAG) {}

std::string HybridTinyAeroNer::getEngineInfo() {
  try {
    std::lock_guard<std::mutex> lock(_mutex);

    char msBuf[32];
    std::snprintf(msBuf, sizeof(msBuf), "%.4f", _engine.lastInferenceMs());

    const size_t params = _engine.isModelLoaded() ? _engine.paramCount() : 0;

    std::ostringstream json;
    json << "{"
         << "\"engine\":\"" << ENGINE_NAME << "\","
         << "\"version\":\"" << ENGINE_VERSION << "\","
         << "\"kernelVersion\":\"" << Pnr2Engine::KERNEL_VERSION << "\","
         << "\"modelFormat\":\"" << MODEL_FORMAT << "\","
         << "\"format\":\"" << MODEL_FORMAT << "\","
         << "\"modelLoaded\":" << (_engine.isModelLoaded() ? "true" : "false") << ","
         << "\"rawBytes\":" << _engine.rawBytes() << ","
         << "\"params\":" << params << ","
         << "\"kernelStatus\":\"ready\","
         << "\"lastInferenceMs\":" << msBuf
         << "}";
    return json.str();
  } catch (const std::exception& e) {
    return Pnr2Engine::makeErrorJson(e.what());
  } catch (...) {
    return Pnr2Engine::makeErrorJson("Unknown native error in getEngineInfo");
  }
}

bool HybridTinyAeroNer::loadModel(
    const std::shared_ptr<ArrayBuffer>& weightsBuffer) {
  try {
    if (weightsBuffer == nullptr) {
      return false;
    }

    const uint8_t* rawData = weightsBuffer->data();
    const size_t rawSize = weightsBuffer->size();
    if (rawData == nullptr || rawSize < 8) {
      return false;
    }

    // `Pnr2Engine::loadModel` unpacks all tensors into owning `std::vector<float>`
    // buffers synchronously before returning, so it never retains borrowed JSI memory.
    std::lock_guard<std::mutex> lock(_mutex);
    return _engine.loadModel(rawData, rawSize);
  } catch (...) {
    return false;
  }
}

bool HybridTinyAeroNer::isModelLoaded() {
  try {
    std::lock_guard<std::mutex> lock(_mutex);
    return _engine.isModelLoaded();
  } catch (...) {
    return false;
  }
}

std::string HybridTinyAeroNer::parse(const std::string& rawText,
                                   const std::optional<std::string>& flightDate,
                                   const std::optional<std::string>& today) {
  try {
    std::lock_guard<std::mutex> lock(_mutex);
    return NativeParser::parseToJson(_engine, rawText,
                                     flightDate.value_or(""),
                                     today.value_or(""));
  } catch (const std::exception& e) {
    return Pnr2Engine::makeErrorJson(e.what());
  } catch (...) {
    return Pnr2Engine::makeErrorJson("Unknown native error in parse");
  }
}

std::shared_ptr<Promise<std::string>> HybridTinyAeroNer::parseAsync(
    const std::string& rawText,
    const std::optional<std::string>& flightDate,
    const std::optional<std::string>& today) {
  auto keepAlive = shared_from_this();
  return Promise<std::string>::async([keepAlive, this, rawText, flightDate, today]() {
    try {
      std::lock_guard<std::mutex> lock(_mutex);
      return NativeParser::parseToJson(_engine, rawText,
                                       flightDate.value_or(""),
                                       today.value_or(""));
    } catch (const std::exception& e) {
      return Pnr2Engine::makeErrorJson(e.what());
    } catch (...) {
      return Pnr2Engine::makeErrorJson("Unknown native error in parseAsync");
    }
  });
}

std::string HybridTinyAeroNer::inferJson(const std::string& inputJson) {
  try {
    std::lock_guard<std::mutex> lock(_mutex);
    return _engine.inferJson(inputJson);
  } catch (const std::exception& e) {
    return Pnr2Engine::makeErrorJson(e.what());
  } catch (...) {
    return Pnr2Engine::makeErrorJson("Unknown native error in inferJson");
  }
}

} // namespace margelo::nitro::datacomvn_tinyaeroner
