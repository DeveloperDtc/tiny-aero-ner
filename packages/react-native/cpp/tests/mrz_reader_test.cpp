// MRZ line reader: invalid models, a tilted passport MRZ with fragmented OCR boxes, and unusable input.
//
//   clang++ -std=c++20 -O2 cpp/tests/mrz_reader_test.cpp cpp/MrzReader.cpp -o /tmp/mrz_test
//   /tmp/mrz_test assets/mrz_ocr.bin cpp/tests/fixtures/mrz_td3.pgm
#include "../MrzReader.hpp"
#include "../MrzReaderC.h"

#include <cmath>
#include <fstream>
#include <iostream>
#include <iterator>
#include <limits>

using namespace margelo::nitro::datacomvn_tinyaeroner;

#define CHECK(cond, msg)                                                  \
  do {                                                                    \
    if (!(cond)) {                                                        \
      std::cerr << "[FAIL] " << (msg) << " (line " << __LINE__ << ")\n"; \
      return 1;                                                           \
    }                                                                     \
  } while (0)

int main(int argc, char** argv) {
  CHECK(argc == 3, "usage: mrz_reader_test <mrz_ocr.bin> <mrz_td3.pgm>");
  std::ifstream modelFile(argv[1], std::ios::binary);
  std::vector<char> raw((std::istreambuf_iterator<char>(modelFile)), {});
  std::vector<uint8_t> model(raw.begin(), raw.end());

  // 1. Damaged models are refused
  CHECK(MrzReader::create(model.data(), 0) == nullptr, "empty model");
  for (size_t size : {size_t(3), size_t(8), size_t(44), model.size() / 2, model.size() - 1}) {
    const std::vector<uint8_t> cut(model.begin(), model.begin() + static_cast<std::ptrdiff_t>(size));
    CHECK(MrzReader::create(cut.data(), cut.size()) == nullptr, "truncated model");
  }
  for (size_t offset = 0; offset < 44; ++offset) {
    std::vector<uint8_t> bad(model);
    bad[offset] ^= 0xFF;
    // The last header field is only a flag: any non-zero value means "relu".
    if (offset < 40) CHECK(MrzReader::create(bad.data(), bad.size()) == nullptr, "corrupt header byte " + std::to_string(offset));
  }
  const auto reader = MrzReader::create(model.data(), model.size());
  CHECK(reader != nullptr, "model must load");

  // 2. Tilted passport MRZ: the OCR lost the end of row 1 and split row 2 in two
  std::ifstream pgm(argv[2], std::ios::binary);
  std::string magic;
  size_t width = 0, height = 0, maxValue = 0;
  pgm >> magic >> width >> height >> maxValue;
  pgm.get();
  CHECK(magic == "P5" && maxValue == 255, "fixture must be an 8-bit PGM");
  std::vector<char> pixels(width * height);
  pgm.read(pixels.data(), static_cast<std::streamsize>(pixels.size()));
  CHECK(pgm.good(), "fixture is too short");
  const GrayImage image{reinterpret_cast<const uint8_t*>(pixels.data()), width, height, width};
  const std::vector<OcrLine> lines = {
      {{{{38, 38}, {427, 66}, {425, 94}, {36, 63}}}, "P<VNMNGUYEN<<VANKAN<<<"},
      {{{{35, 79}, {319, 103}, {317, 130}, {34, 104}}}, "C1234567<OVNM950315 7M"},
      {{{{424, 111}, {734, 138}, {732, 168}, {422, 139}}}, "<<<<\u00AB<2"},
  };
  const std::string expected1 = "P<VNMNGUYEN<<VAN<AN<<<<<<<<<<<<<<<<<<<<<<<<<";
  const std::string expected2 = "C1234567<0VNM9503157M3205105<<<<<<<<<<<<<<<2";
  {
    const auto rows = reader->read(image, lines);
    CHECK(rows.size() == 2, "expected two rows, got " + std::to_string(rows.size()));
    CHECK(rows[0].text == expected1, "row 1: " + rows[0].text);
    CHECK(rows[1].text == expected2, "row 2: " + rows[1].text);
    CHECK(rows[0].confidence > 0.8f && rows[1].confidence > 0.8f, "confidence too low");
  }

  // 3. Upside-down photo: corners are relative to the text, so the result is the same
  {
    std::vector<char> turned(pixels.rbegin(), pixels.rend());
    std::vector<OcrLine> seeds = lines;
    for (OcrLine& line : seeds) {
      for (PointF& p : line.quad) p = {static_cast<float>(width) - p.x, static_cast<float>(height) - p.y};
    }
    const auto rows = reader->read({reinterpret_cast<const uint8_t*>(turned.data()), width, height, width}, seeds);
    CHECK(rows.size() == 2 && rows[0].text == expected1 && rows[1].text == expected2, "upside-down photo");
  }

  // 4. Nothing to read
  {
    const float nan = std::numeric_limits<float>::quiet_NaN();
    CHECK(reader->read(image, {}).empty(), "no lines");
    CHECK(reader->read(image, {{lines[0].quad, "NGUYEN VAN AN"}, {lines[1].quad, "So: 001095123456"}}).empty(),
          "printed text is not an MRZ");
    CHECK(reader->read(image, {{{{{nan, nan}, {nan, 1}, {1, nan}, {0, 0}}}, "P<VNM<<<"}}).empty(), "NaN corners");
    CHECK(reader->read(image, {{{{{5, 5}, {5, 5}, {5, 5}, {5, 5}}}, "P<VNM<<<"}}).empty(), "zero-size corners");
    reader->read(image, {{{{{-900, -900}, {9000, -900}, {9000, 5000}, {-900, 5000}}}, "P<VNM<<<"}}); // must not crash
  }

  // 5. C entry points used by Swift and JNI
  {
    TinyMrzReader* handle = tiny_mrz_create(model.data(), model.size());
    CHECK(handle != nullptr, "C create");
    CHECK(tiny_mrz_create(model.data(), 10) == nullptr, "C create with a bad model");
    std::vector<float> quads;
    for (const OcrLine& line : lines) {
      for (const PointF& p : line.quad) quads.insert(quads.end(), {p.x, p.y});
    }
    char* text = tiny_mrz_read(handle, image.data, width, height, width, quads.data(), 3, "P<VNM<<\nC123<<\n<<2<");
    CHECK(text != nullptr && std::string(text) == expected1 + "\n" + expected2, "C read");
    tiny_mrz_free(text);
    CHECK(tiny_mrz_read(handle, nullptr, width, height, width, quads.data(), 3, "") == nullptr, "C read without pixels");
    tiny_mrz_destroy(handle);
  }

  std::cout << "[PASS] mrz_reader_test (5 groups)\n";
  return 0;
}
