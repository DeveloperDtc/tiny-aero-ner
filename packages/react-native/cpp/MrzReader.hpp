#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace margelo::nitro::datacomvn_tinyaeroner {

/** 8-bit grey image that the caller keeps alive. */
struct GrayImage {
  const uint8_t* data;
  size_t width;
  size_t height;
  size_t stride;
};

struct PointF {
  float x;
  float y;
};

/** One text line found by the OS OCR: corners clockwise from the top-left of the text, plus its text. */
struct OcrLine {
  std::array<PointF, 4> quad;
  std::string text;
};

/**
 * Reads the machine readable zone (MRZ) of passports and ID cards.
 *
 * The OS OCR (Apple Vision / ML Kit) finds where the text lines are. This class picks the MRZ-looking ones,
 * straightens each row into a 640x32 strip and reads it with a small convolutional network (FastMRZ weights,
 * Apache-2.0, INT8). It returns exactly what the network sees: check digits, repairs and the accepted/review
 * decision stay in `src/id-doc/mrz.ts`.
 */
class MrzReader final {
public:
  static constexpr size_t STRIP_W = 640;
  static constexpr size_t STRIP_H = 32;

  struct Row {
    std::string text;
    float confidence;
  };

  /** Returns null when the bytes are not a valid `MRZ1` model. */
  static std::unique_ptr<MrzReader> create(const uint8_t* model, size_t size);

  std::vector<Row> read(const GrayImage& image, const std::vector<OcrLine>& lines) const;

  /** Reads one STRIP_W x STRIP_H strip with values in 0..1. */
  Row recognize(const std::vector<float>& strip) const;

private:
  struct Layer {
    size_t inC, outC, kernelH, kernelW, padH, padW, poolH, poolW;
    bool relu;
    std::vector<float> weights; // packPanels() layout, inputs ordered [kernelW][kernelH][inC]
    std::vector<float> bias;    // rounded up to whole panels
  };

  std::vector<Layer> _layers;
};

} // namespace margelo::nitro::datacomvn_tinyaeroner
