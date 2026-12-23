#include "HybridTinyAeroNer.hpp"

#include <sstream>

namespace margelo::nitro::datacomvn_tinyaeroner {

HybridTinyAeroNer::HybridTinyAeroNer() : HybridObject(TAG) {}

bool HybridTinyAeroNer::validatePnr2Header(const uint8_t* data,
                                           size_t size) noexcept {
  // PNR2 binary layout (matches `src/neural/ops.ts#unpackPnr2Weights`):
  //   bytes 0..3 : ASCII magic "PNR2" (0x50, 0x4E, 0x52, 0x32)
  //   bytes 4..7 : uint32_t little-endian JSON metadata byte length (`metaLen`)
  //   bytes 8..  : JSON metadata + 4-byte alignment padding + quantized tensors
  if (data == nullptr || size < 8) {
    return false;
  }
  if (data[0] != 0x50 || data[1] != 0x4E || data[2] != 0x52 ||
      data[3] != 0x32) {
    return false;
  }

  const uint32_t metaLen = static_cast<uint32_t>(data[4]) |
                           (static_cast<uint32_t>(data[5]) << 8U) |
                           (static_cast<uint32_t>(data[6]) << 16U) |
                           (static_cast<uint32_t>(data[7]) << 24U);

  if (metaLen == 0 || static_cast<size_t>(metaLen) > size - 8) {
    return false;
  }

  return true;
}

std::string HybridTinyAeroNer::getEngineInfo() {
  std::lock_guard<std::mutex> lock(_mutex);

  std::ostringstream json;
  json << "{"
       << "\"engine\":\"" << ENGINE_NAME << "\","
       << "\"version\":\"" << ENGINE_VERSION << "\","
       << "\"modelFormat\":\"" << MODEL_FORMAT << "\","
       << "\"modelLoaded\":" << (_modelLoaded ? "true" : "false") << ","
       << "\"rawBytes\":" << _weightsBytes.size() << ","
       << "\"kernelStatus\":\"stub\""
       << "}";
  return json.str();
}

bool HybridTinyAeroNer::loadModel(
    const std::shared_ptr<ArrayBuffer>& weightsBuffer) {
  if (weightsBuffer == nullptr) {
    return false;
  }

  const uint8_t* rawData = weightsBuffer->data();
  const size_t rawSize = weightsBuffer->size();

  if (!validatePnr2Header(rawData, rawSize)) {
    return false;
  }

  // Copy bytes into owning C++ storage because a JS-backed ArrayBuffer may be
  // borrowed and reclaimed by Hermes GC after this JSI call returns.
  std::vector<uint8_t> copied(rawData, rawData + rawSize);

  // TODO (post-Iter 5): Unpack PNR2 INT8 tensors into aligned float32/int8
  // buffers here once the ~300-line C++ HierSepCNN_CRF kernel is ported.

  std::lock_guard<std::mutex> lock(_mutex);
  _weightsBytes = std::move(copied);
  _modelLoaded = true;
  return true;
}

bool HybridTinyAeroNer::isModelLoaded() {
  std::lock_guard<std::mutex> lock(_mutex);
  return _modelLoaded;
}

std::string HybridTinyAeroNer::inferJson(const std::string& inputJson) {
  std::lock_guard<std::mutex> lock(_mutex);

  // =========================================================================
  // PLACEHOLDER C++ STUB IMPLEMENTATION
  // =========================================================================
  // Intentionally returns a structured stub JSON payload until Iter 5 neural
  // training completes and we port the ~300-line C++ `PNR2` `HierSepCNN_CRF`
  // kernel (char-factor embeddings, depthwise-separable dilated Conv1D blocks,
  // BIO-masked Viterbi CRF, title & biaffine link heads).
  // =========================================================================
  std::ostringstream json;
  json << "{"
       << "\"status\":\"stub\","
       << "\"engine\":\"" << ENGINE_NAME << "\","
       << "\"version\":\"" << ENGINE_VERSION << "\","
       << "\"modelLoaded\":" << (_modelLoaded ? "true" : "false") << ","
       << "\"rawBytes\":" << _weightsBytes.size() << ","
       << "\"inputLength\":" << inputJson.size() << ","
       << "\"passengers\":[],"
       << "\"message\":\"C++ PNR2 HierSepCNN_CRF kernel stub — pending Iter 5 "
          "completion and C++ kernel port.\""
       << "}";
  return json.str();
}

} // namespace margelo::nitro::datacomvn_tinyaeroner
