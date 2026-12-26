#include "MrzReader.hpp"
#include "MrzReaderC.h"
#include "PackedLinear.hpp"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <optional>
#include <string_view>

namespace margelo::nitro::datacomvn_tinyaeroner {

namespace {

constexpr std::string_view CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ<";
constexpr size_t NUM_CLASSES = CHARSET.size() + 1; // the last class is the CTC blank
constexpr float ROW_HEIGHT = 1.55f;                // strip height in character heights, as in training
constexpr float ROW_MARGIN = 0.9f;                 // space left and right of the text, in character heights
constexpr float MIN_CONFIDENCE = 0.6f;
constexpr size_t MIN_ROW_CHARS = 20;
constexpr size_t MAX_ROWS = 4;

PointF operator+(PointF a, PointF b) { return {a.x + b.x, a.y + b.y}; }
PointF operator-(PointF a, PointF b) { return {a.x - b.x, a.y - b.y}; }
PointF operator*(PointF a, float k) { return {a.x * k, a.y * k}; }
float dot(PointF a, PointF b) { return a.x * b.x + a.y * b.y; }
float length(PointF a) { return std::sqrt(dot(a, a)); }
PointF middle(PointF a, PointF b) { return (a + b) * 0.5f; }
PointF perpendicular(PointF u) { return {-u.y, u.x}; }

// ---------------------------------------------------------------------------- picking the MRZ rows

/** The OS OCR misreads MRZ text often, so this only looks at its shape: fillers, or a long run of codes. */
bool looksLikeMrz(const std::string& text) {
  size_t fillers = 0, codes = 0, digits = 0, other = 0;
  for (size_t i = 0; i < text.size(); ++i) {
    const auto c = static_cast<unsigned char>(text[i]);
    if (c == ' ') continue;
    if (c == '<') {
      ++fillers;
    } else if (c >= '0' && c <= '9') {
      ++codes;
      ++digits;
    } else if (c >= 'A' && c <= 'Z') {
      ++codes;
    } else if (text.compare(i, 2, "\u00AB") == 0) { // «
      fillers += 2;
      ++i;
    } else if (text.compare(i, 3, "\u2039") == 0) { // ‹
      ++fillers;
      i += 2;
    } else {
      ++other;
    }
  }
  if (fillers >= 2 || (fillers == 1 && codes >= 10 && other <= 2)) return true;
  return codes + fillers >= 24 && digits >= 8 && other <= 2;
}

/** One MRZ row: a straight centre line and the height of its characters. */
struct TextRow {
  PointF start;
  PointF end;
  float height;

  float span() const { return length(end - start); }
};

float quadHeight(const OcrLine& l) {
  return 0.5f * (length(l.quad[3] - l.quad[0]) + length(l.quad[2] - l.quad[1]));
}

/** Joins the fragments of each row and gives all rows the same left and right end. */
std::vector<TextRow> findRows(const std::vector<OcrLine>& lines) {
  std::vector<TextRow> parts;
  for (const OcrLine& l : lines) {
    if (!looksLikeMrz(l.text)) continue;
    const TextRow part{middle(l.quad[0], l.quad[3]), middle(l.quad[1], l.quad[2]), quadHeight(l)};
    // A NaN from a broken box fails both comparisons.
    if (part.height >= 4.0f && part.span() >= part.height && std::isfinite(part.span())) parts.push_back(part);
  }
  if (parts.empty()) return {};

  std::sort(parts.begin(), parts.end(), [](const TextRow& a, const TextRow& b) { return a.span() > b.span(); });
  const TextRow& longest = parts.front();
  const PointF along = (longest.end - longest.start) * (1.0f / longest.span());
  const PointF down = perpendicular(along);

  std::vector<TextRow> rows;
  for (const TextRow& part : parts) {
    if (part.height < 0.5f * longest.height || part.height > 2.0f * longest.height) continue;
    const PointF centre = middle(part.start, part.end);
    auto same = std::find_if(rows.begin(), rows.end(), [&](const TextRow& row) {
      // distance to the row's own line: with perspective the rows are not parallel
      const PointF dir = (row.end - row.start) * (1.0f / row.span());
      return std::fabs(dot(centre - row.start, perpendicular(dir))) < 0.5f * row.height;
    });
    if (same == rows.end()) {
      rows.push_back(part);
      continue;
    }
    // extend the longer part along its own direction
    const PointF dir = (same->end - same->start) * (1.0f / same->span());
    const float lo = std::min(0.0f, dot(part.start - same->start, dir));
    const float hi = std::max(same->span(), dot(part.end - same->start, dir));
    same->end = same->start + dir * hi;
    same->start = same->start + dir * lo;
  }

  std::sort(rows.begin(), rows.end(), [&](const TextRow& a, const TextRow& b) {
    return dot(middle(a.start, a.end), down) < dot(middle(b.start, b.end), down);
  });
  if (rows.size() > MAX_ROWS) rows.erase(rows.begin(), rows.end() - MAX_ROWS); // the MRZ is at the bottom

  // MRZ rows are equally long, so a row the OCR cut short takes the ends of the others.
  float lo = dot(rows[0].start, along), hi = dot(rows[0].end, along);
  for (const TextRow& row : rows) {
    lo = std::min(lo, dot(row.start, along));
    hi = std::max(hi, dot(row.end, along));
  }
  for (TextRow& row : rows) {
    // A short fragment has an unreliable slope: use the longest row's instead.
    const bool isShort = row.span() < 0.4f * longest.span();
    const PointF dir = isShort ? along : (row.end - row.start) * (1.0f / row.span());
    const float step = 1.0f / std::max(0.5f, dot(dir, along));
    const PointF base = row.start;
    row.start = base + dir * ((lo - dot(base, along)) * step);
    row.end = base + dir * ((hi - dot(base, along)) * step);
  }
  return rows;
}

// ---------------------------------------------------------------------------- straightening

/** Maps the unit square to a quad (projective), so tilted and foreshortened rows become straight. */
class UnitSquareToQuad {
public:
  explicit UnitSquareToQuad(const std::array<PointF, 4>& q) {
    const PointF d1 = q[1] - q[2], d2 = q[3] - q[2], s = q[0] - q[1] + q[2] - q[3];
    const float det = d1.x * d2.y - d2.x * d1.y;
    if (std::fabs(det) > 1e-6f) {
      _g = (s.x * d2.y - d2.x * s.y) / det;
      _h = (d1.x * s.y - s.x * d1.y) / det;
    }
    _a = q[1].x - q[0].x + _g * q[1].x;
    _b = q[3].x - q[0].x + _h * q[3].x;
    _c = q[0].x;
    _d = q[1].y - q[0].y + _g * q[1].y;
    _e = q[3].y - q[0].y + _h * q[3].y;
    _f = q[0].y;
  }

  PointF operator()(float u, float v) const {
    const float w = 1.0f / (_g * u + _h * v + 1.0f);
    return {(_a * u + _b * v + _c) * w, (_d * u + _e * v + _f) * w};
  }

private:
  float _a, _b, _c, _d, _e, _f, _g = 0.0f, _h = 0.0f;
};

float sample(const GrayImage& img, PointF p) {
  const float x = std::clamp(p.x - 0.5f, 0.0f, static_cast<float>(img.width - 1));
  const float y = std::clamp(p.y - 0.5f, 0.0f, static_cast<float>(img.height - 1));
  const auto x0 = static_cast<size_t>(x), y0 = static_cast<size_t>(y);
  const size_t x1 = std::min(x0 + 1, img.width - 1), y1 = std::min(y0 + 1, img.height - 1);
  const float fx = x - static_cast<float>(x0), fy = y - static_cast<float>(y0);
  const uint8_t* r0 = img.data + y0 * img.stride;
  const uint8_t* r1 = img.data + y1 * img.stride;
  const float top = r0[x0] + (static_cast<float>(r0[x1]) - r0[x0]) * fx;
  const float bottom = r1[x0] + (static_cast<float>(r1[x1]) - r1[x0]) * fx;
  return top + (bottom - top) * fy;
}

/** Straightens `quad` to outW x outH, averaging several samples per pixel when the source is larger. */
std::vector<float> warp(const GrayImage& img, const std::array<PointF, 4>& quad, size_t outW, size_t outH) {
  const UnitSquareToQuad map(quad);
  const float ratio = std::max(length(quad[1] - quad[0]) / static_cast<float>(outW),
                               length(quad[3] - quad[0]) / static_cast<float>(outH));
  const auto n = static_cast<size_t>(std::clamp(std::ceil(ratio), 1.0f, 4.0f));
  const float inv = 1.0f / static_cast<float>(n * n);
  std::vector<float> out(outW * outH);
  for (size_t y = 0; y < outH; ++y) {
    for (size_t x = 0; x < outW; ++x) {
      float sum = 0.0f;
      for (size_t j = 0; j < n; ++j) {
        const float v = (static_cast<float>(y) + (static_cast<float>(j) + 0.5f) / static_cast<float>(n)) / static_cast<float>(outH);
        for (size_t i = 0; i < n; ++i) {
          const float u = (static_cast<float>(x) + (static_cast<float>(i) + 0.5f) / static_cast<float>(n)) / static_cast<float>(outW);
          sum += sample(img, map(u, v));
        }
      }
      out[y * outW + x] = sum * inv;
    }
  }
  return out;
}

/** Stretches the 2nd..98th percentile to 0..1, as in training. */
void normalizeContrast(std::vector<float>& strip) {
  std::vector<float> sorted(strip);
  const size_t lowIdx = sorted.size() * 2 / 100, highIdx = sorted.size() * 98 / 100;
  std::nth_element(sorted.begin(), sorted.begin() + static_cast<std::ptrdiff_t>(lowIdx), sorted.end());
  const float lo = sorted[lowIdx];
  std::nth_element(sorted.begin(), sorted.begin() + static_cast<std::ptrdiff_t>(highIdx), sorted.end());
  const float range = std::max(1.0f, sorted[highIdx] - lo);
  for (float& v : strip) v = std::clamp((v - lo) / range, 0.0f, 1.0f);
}

std::array<PointF, 4> rowQuad(const TextRow& row, float height, float margin) {
  const PointF dir = (row.end - row.start) * (1.0f / row.span());
  const PointF half = perpendicular(dir) * (0.5f * height);
  const PointF a = row.start - dir * margin, b = row.end + dir * margin;
  return {a - half, b - half, b + half, a + half};
}

struct InkBand {
  float centre;
  float height;
};

/** Finds the text band around the middle of columns [x0, x1) of a normalised strip (dark ink on light). */
std::optional<InkBand> findInkBand(const std::vector<float>& strip, size_t w, size_t h, size_t x0, size_t x1) {
  std::vector<float> ink(h, 0.0f);
  for (size_t y = 0; y < h; ++y) {
    // Horizontal contrast, so shading and wide dark edges do not count as text.
    for (size_t x = x0 + 1; x < x1; ++x) ink[y] += std::fabs(strip[y * w + x] - strip[y * w + x - 1]);
  }
  const auto from = static_cast<std::ptrdiff_t>(h / 4), to = static_cast<std::ptrdiff_t>(h - h / 4);
  const auto peak = std::max_element(ink.begin() + from, ink.begin() + to);
  const float limit = 0.35f * *peak;
  if (*peak <= 0.0f) return std::nullopt;
  auto top = static_cast<size_t>(peak - ink.begin()), bottom = top;
  const auto isInk = [&](size_t y) { return ink[y] > limit; };
  // `<` has little ink at mid height: step over single quiet rows.
  while (top > 0 && (isInk(top - 1) || (top > 1 && isInk(top - 2)))) --top;
  while (bottom + 1 < h && (isInk(bottom + 1) || (bottom + 2 < h && isInk(bottom + 2)))) ++bottom;
  return InkBand{0.5f * static_cast<float>(top + bottom + 1), static_cast<float>(bottom - top + 1)};
}

/** OCR boxes have loose heights and slopes. Measures the real character band on each half of the row. */
TextRow refineRow(const GrayImage& img, const TextRow& row) {
  constexpr size_t W = 480, H = 48;
  const float height = 2.2f * row.height;
  std::vector<float> strip = warp(img, rowQuad(row, height, 0.0f), W, H);
  normalizeContrast(strip);
  const auto left = findInkBand(strip, W, H, 0, W / 2);
  const auto right = findInkBand(strip, W, H, W / 2, W);
  if (!left || !right) return row;
  const float unit = height / static_cast<float>(H);
  const float band = 0.5f * (left->height + right->height) * unit;
  if (band < 0.35f * row.height || band > 1.6f * row.height) return row;
  // The half centres sit at 1/4 and 3/4 of the row: extrapolate to both ends.
  const float mid = 0.5f * static_cast<float>(H);
  const float l = (left->centre - mid) * unit, r = (right->centre - mid) * unit;
  if (std::fabs(l - r) > 0.8f * band) return row;
  const PointF down = perpendicular((row.end - row.start) * (1.0f / row.span()));
  return {row.start + down * (1.5f * l - 0.5f * r), row.end + down * (1.5f * r - 0.5f * l), band};
}

// ---------------------------------------------------------------------------- model file

class ByteReader {
public:
  ByteReader(const uint8_t* data, size_t size) : _data(data), _left(size) {}

  bool copy(void* out, size_t n) {
    if (n > _left) return false;
    std::memcpy(out, _data, n);
    _data += n;
    _left -= n;
    return true;
  }
  size_t left() const { return _left; }

private:
  const uint8_t* _data;
  size_t _left;
};

} // namespace

std::unique_ptr<MrzReader> MrzReader::create(const uint8_t* model, size_t size) {
  if (model == nullptr) return nullptr;
  ByteReader in(model, size);
  char magic[4];
  uint32_t layerCount = 0;
  if (!in.copy(magic, 4) || std::memcmp(magic, "MRZ1", 4) != 0) return nullptr;
  if (!in.copy(&layerCount, 4) || layerCount == 0 || layerCount > 32) return nullptr;

  auto reader = std::make_unique<MrzReader>();
  size_t channels = 1, height = STRIP_H, width = STRIP_W;
  for (uint32_t i = 0; i < layerCount; ++i) {
    uint32_t h[9];
    if (!in.copy(h, sizeof(h))) return nullptr;
    Layer l{h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], h[8] != 0, {}, {}};
    const bool valid = l.inC == channels && l.outC >= 1 && l.outC <= 512 && l.kernelH >= 1 && l.kernelH <= 7 &&
                       l.kernelW >= 1 && l.kernelW <= 7 && l.padH < l.kernelH && l.padW < l.kernelW &&
                       l.poolH >= 1 && l.poolH <= 4 && l.poolW >= 1 && l.poolW <= 4 &&
                       height + 2 * l.padH >= l.kernelH && width + 2 * l.padW >= l.kernelW;
    if (!valid) return nullptr;
    const size_t inDim = l.kernelW * l.kernelH * l.inC;
    if (in.left() < l.outC * (8 + inDim)) return nullptr;
    std::vector<float> scale(l.outC), w(l.outC * inDim);
    std::vector<int8_t> q(l.outC * inDim);
    l.bias.resize(l.outC);
    if (!in.copy(scale.data(), l.outC * 4) || !in.copy(l.bias.data(), l.outC * 4) || !in.copy(q.data(), q.size())) {
      return nullptr;
    }
    for (size_t k = 0; k < w.size(); ++k) w[k] = static_cast<float>(q[k]) * scale[k / inDim];
    l.weights = packPanels(w, inDim, l.outC);
    l.bias.resize(roundUpToPanel(l.outC), 0.0f);
    channels = l.outC;
    height = (height + 2 * l.padH - l.kernelH + 1) / l.poolH;
    width = (width + 2 * l.padW - l.kernelW + 1) / l.poolW;
    if (height == 0 || width == 0) return nullptr;
    reader->_layers.push_back(std::move(l));
  }
  if (in.left() != 0 || channels != NUM_CLASSES || height != 1) return nullptr;
  return reader;
}

MrzReader::Row MrzReader::recognize(const std::vector<float>& strip) const {
  if (strip.size() != STRIP_W * STRIP_H) return {"", 0.0f};
  size_t height = STRIP_H, width = STRIP_W;
  std::vector<float> x(strip), columns, conv, next; // x: [height][width][channels]
  for (const Layer& l : _layers) {
    const size_t outH = height + 2 * l.padH - l.kernelH + 1, outW = width + 2 * l.padW - l.kernelW + 1;
    const size_t poolH = outH / l.poolH, poolW = outW / l.poolW;
    const size_t colDim = l.kernelH * l.inC, stride = roundUpToPanel(l.outC);
    columns.assign((width + 2 * l.padW) * colDim, 0.0f);
    conv.resize(outW * stride);
    next.assign(poolH * poolW * l.outC, l.poolH * l.poolW > 1 ? -1e30f : 0.0f);
    for (size_t y = 0; y < poolH * l.poolH; ++y) {
      // columns[t] holds the kernelH rows at position t, so every window is a contiguous overlapping slice.
      for (size_t k = 0; k < l.kernelH; ++k) {
        const size_t srcY = y + k; // in padded coordinates
        const bool inside = srcY >= l.padH && srcY - l.padH < height;
        for (size_t t = 0; t < width; ++t) {
          float* dst = columns.data() + (t + l.padW) * colDim + k * l.inC;
          if (inside) {
            std::memcpy(dst, x.data() + ((srcY - l.padH) * width + t) * l.inC, l.inC * sizeof(float));
          } else {
            std::memset(dst, 0, l.inC * sizeof(float));
          }
        }
      }
      linearPacked(columns.data(), colDim, outW, l.weights.data(), l.bias.data(), l.kernelW * colDim, l.outC, conv.data());
      float* outRow = next.data() + (y / l.poolH) * poolW * l.outC;
      for (size_t t = 0; t < poolW * l.poolW; ++t) {
        const float* src = conv.data() + t * stride;
        float* dst = outRow + (t / l.poolW) * l.outC;
        if (l.poolH * l.poolW > 1) {
          for (size_t c = 0; c < l.outC; ++c) dst[c] = std::max(dst[c], src[c]);
        } else {
          std::memcpy(dst, src, l.outC * sizeof(float));
        }
      }
    }
    if (l.relu) {
      for (float& v : next) v = std::max(v, 0.0f); // same result before or after max pooling
    }
    x.swap(next);
    height = poolH;
    width = poolW;
  }

  // Greedy CTC: collapse repeats, drop blanks. Confidence is the mean of each character's best probability.
  Row row{"", 0.0f};
  size_t previous = NUM_CLASSES;
  float peak = 0.0f, total = 0.0f;
  const auto closeChar = [&] {
    if (previous < CHARSET.size()) total += peak;
    peak = 0.0f;
  };
  for (size_t t = 0; t < width; ++t) {
    const float* logits = x.data() + t * NUM_CLASSES;
    const size_t best = static_cast<size_t>(std::max_element(logits, logits + NUM_CLASSES) - logits);
    float sum = 0.0f;
    for (size_t c = 0; c < NUM_CLASSES; ++c) sum += std::exp(logits[c] - logits[best]);
    if (best != previous) {
      closeChar();
      if (best < CHARSET.size()) row.text.push_back(CHARSET[best]);
      previous = best;
    }
    peak = std::max(peak, 1.0f / sum);
  }
  closeChar();
  if (!row.text.empty()) row.confidence = total / static_cast<float>(row.text.size());
  return row;
}

std::vector<MrzReader::Row> MrzReader::read(const GrayImage& image, const std::vector<OcrLine>& lines) const {
  std::vector<Row> out;
  if (image.data == nullptr || image.width < 32 || image.height < 32) return out;
  for (const TextRow& found : findRows(lines)) {
    const TextRow row = refineRow(image, found);
    std::vector<float> strip = warp(image, rowQuad(row, ROW_HEIGHT * row.height, ROW_MARGIN * row.height), STRIP_W, STRIP_H);
    normalizeContrast(strip);
    Row result = recognize(strip);
    if (result.text.size() >= MIN_ROW_CHARS && result.confidence >= MIN_CONFIDENCE) out.push_back(std::move(result));
  }
  return out;
}

} // namespace margelo::nitro::datacomvn_tinyaeroner

// ---------------------------------------------------------------------------- C entry points

using margelo::nitro::datacomvn_tinyaeroner::GrayImage;
using margelo::nitro::datacomvn_tinyaeroner::MrzReader;
using margelo::nitro::datacomvn_tinyaeroner::OcrLine;

struct TinyMrzReader {
  std::unique_ptr<MrzReader> impl;
};

TinyMrzReader* tiny_mrz_create(const uint8_t* model, size_t size) {
  try {
    auto impl = MrzReader::create(model, size);
    return impl ? new TinyMrzReader{std::move(impl)} : nullptr;
  } catch (...) {
    return nullptr;
  }
}

void tiny_mrz_destroy(TinyMrzReader* reader) { delete reader; }

char* tiny_mrz_read(const TinyMrzReader* reader, const uint8_t* gray, size_t width, size_t height, size_t stride,
                    const float* quads, size_t lineCount, const char* texts) {
  if (reader == nullptr || gray == nullptr || quads == nullptr || texts == nullptr || stride < width) return nullptr;
  try {
    std::vector<OcrLine> lines(lineCount);
    std::string_view rest(texts);
    for (size_t i = 0; i < lineCount; ++i) {
      for (size_t c = 0; c < 4; ++c) lines[i].quad[c] = {quads[i * 8 + c * 2], quads[i * 8 + c * 2 + 1]};
      const size_t end = std::min(rest.find('\n'), rest.size());
      lines[i].text = std::string(rest.substr(0, end));
      rest.remove_prefix(std::min(end + 1, rest.size()));
    }
    std::string joined;
    for (const auto& row : reader->impl->read({gray, width, height, stride}, lines)) {
      if (!joined.empty()) joined.push_back('\n');
      joined += row.text;
    }
    auto* out = static_cast<char*>(std::malloc(joined.size() + 1));
    if (out != nullptr) std::memcpy(out, joined.c_str(), joined.size() + 1);
    return out;
  } catch (...) {
    return nullptr;
  }
}

void tiny_mrz_free(char* text) { std::free(text); }
