#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <vector>

namespace margelo::nitro::datacomvn_tinyaeroner {

// ----------------------------------------------------------------------------
// Packed linear kernels shared by Pnr2Engine (Text NER) and MrzReader (MRZ line reader).
//
// Weights are stored in panels of PANEL_WIDTH outputs so that each input value is broadcast over one
// contiguous strip of weights. 128-bit vector extensions (Clang/GCC) map to NEON on arm and SSE on
// x86, so there are no per-architecture intrinsics and no runtime dispatch.
// Output widths are rounded up to whole panels (zero weights, zero bias), so no tail loop is needed.
// ----------------------------------------------------------------------------

inline constexpr size_t PANEL_WIDTH = 16;

constexpr size_t roundUpToPanel(size_t n) noexcept {
  return (n + PANEL_WIDTH - 1) / PANEL_WIDTH * PANEL_WIDTH;
}

using F32x4 = float __attribute__((vector_size(16)));
using I32x4 = int32_t __attribute__((vector_size(16)));

inline F32x4 loadF32x4(const float* p) noexcept {
  F32x4 v;
  std::memcpy(&v, p, sizeof(v));
  return v;
}

inline void storeF32x4(float* p, F32x4 v) noexcept { std::memcpy(p, &v, sizeof(v)); }

inline F32x4 splatF32x4(float x) noexcept { return F32x4{x, x, x, x}; }

/** Repack a row-major [outDim, inDim] matrix into [panel][inDim][PANEL_WIDTH]. */
inline std::vector<float> packPanels(const std::vector<float>& w, size_t inDim, size_t outDim) {
  std::vector<float> packed(inDim * roundUpToPanel(outDim), 0.0f);
  for (size_t o = 0; o < outDim; ++o) {
    float* panel = packed.data() + (o / PANEL_WIDTH) * inDim * PANEL_WIDTH;
    for (size_t i = 0; i < inDim; ++i) panel[i * PANEL_WIDTH + o % PANEL_WIDTH] = w[o * inDim + i];
  }
  return packed;
}

/** PANEL_WIDTH outputs held in four registers. Written out by hand so that -Os/-O2 keep them there. */
struct PanelAcc {
  F32x4 v0, v1, v2, v3;

  explicit PanelAcc(const float* b) noexcept
      : v0(loadF32x4(b)), v1(loadF32x4(b + 4)), v2(loadF32x4(b + 8)), v3(loadF32x4(b + 12)) {}

  void store(float* out) const noexcept {
    storeF32x4(out, v0);
    storeF32x4(out + 4, v1);
    storeF32x4(out + 8, v2);
    storeF32x4(out + 12, v3);
  }
};

inline void linearPanel1(const float* __restrict x,
                         const float* __restrict panel,
                         const float* __restrict b,
                         size_t inDim,
                         float* __restrict out) noexcept {
  PanelAcc acc(b);
  for (size_t i = 0; i < inDim; ++i, panel += PANEL_WIDTH) {
    const F32x4 xv = splatF32x4(x[i]);
    acc.v0 += xv * loadF32x4(panel);
    acc.v1 += xv * loadF32x4(panel + 4);
    acc.v2 += xv * loadF32x4(panel + 8);
    acc.v3 += xv * loadF32x4(panel + 12);
  }
  acc.store(out);
}

/** Two input rows per pass, so each weight is loaded once for both. */
inline void linearPanel2(const float* __restrict xA,
                         const float* __restrict xB,
                         const float* __restrict panel,
                         const float* __restrict b,
                         size_t inDim,
                         float* __restrict outA,
                         float* __restrict outB) noexcept {
  PanelAcc accA(b);
  PanelAcc accB(b);
  for (size_t i = 0; i < inDim; ++i, panel += PANEL_WIDTH) {
    const F32x4 w0 = loadF32x4(panel), w1 = loadF32x4(panel + 4);
    const F32x4 w2 = loadF32x4(panel + 8), w3 = loadF32x4(panel + 12);
    const F32x4 a = splatF32x4(xA[i]);
    const F32x4 c = splatF32x4(xB[i]);
    accA.v0 += a * w0; accA.v1 += a * w1; accA.v2 += a * w2; accA.v3 += a * w3;
    accB.v0 += c * w0; accB.v1 += c * w1; accB.v2 += c * w2; accB.v3 += c * w3;
  }
  accA.store(outA);
  accB.store(outB);
}

#if defined(__aarch64__)
/**
 * Four input rows per pass (24 of the 32 vector registers). Two rows leave half of the multiply-add units
 * of a wide arm64 core idle. 32-bit arm and x86 only have 16 registers, so they stay on linearPanel2.
 */
inline void linearPanel4(const float* __restrict x,
                         size_t xStride,
                         const float* __restrict panel,
                         const float* __restrict b,
                         size_t inDim,
                         float* __restrict out,
                         size_t outStride) noexcept {
  const float* __restrict x1 = x + xStride;
  const float* __restrict x2 = x1 + xStride;
  const float* __restrict x3 = x2 + xStride;
  PanelAcc acc0(b), acc1(b), acc2(b), acc3(b);
  for (size_t i = 0; i < inDim; ++i, panel += PANEL_WIDTH) {
    const F32x4 w0 = loadF32x4(panel), w1 = loadF32x4(panel + 4);
    const F32x4 w2 = loadF32x4(panel + 8), w3 = loadF32x4(panel + 12);
    const F32x4 a = splatF32x4(x[i]), c = splatF32x4(x1[i]);
    const F32x4 d = splatF32x4(x2[i]), e = splatF32x4(x3[i]);
    acc0.v0 += a * w0; acc0.v1 += a * w1; acc0.v2 += a * w2; acc0.v3 += a * w3;
    acc1.v0 += c * w0; acc1.v1 += c * w1; acc1.v2 += c * w2; acc1.v3 += c * w3;
    acc2.v0 += d * w0; acc2.v1 += d * w1; acc2.v2 += d * w2; acc2.v3 += d * w3;
    acc3.v0 += e * w0; acc3.v1 += e * w1; acc3.v2 += e * w2; acc3.v3 += e * w3;
  }
  acc0.store(out);
  acc1.store(out + outStride);
  acc2.store(out + 2 * outStride);
  acc3.store(out + 3 * outStride);
}
#endif

/**
 * out[r] = W * x[r] + b for `rows` rows. `packed` comes from packPanels(); `b` and every output row
 * hold roundUpToPanel(outDim) floats.
 */
inline void linearPacked(const float* __restrict x,
                         size_t xStride,
                         size_t rows,
                         const float* __restrict packed,
                         const float* __restrict b,
                         size_t inDim,
                         size_t outDim,
                         float* __restrict out) noexcept {
  const size_t outStride = roundUpToPanel(outDim);
  for (size_t o = 0; o < outStride; o += PANEL_WIDTH) {
    const float* panel = packed + o * inDim;
    size_t r = 0;
#if defined(__aarch64__)
    for (; r + 4 <= rows; r += 4) {
      linearPanel4(x + r * xStride, xStride, panel, b + o, inDim, out + r * outStride + o, outStride);
    }
#endif
    for (; r + 2 <= rows; r += 2) {
      const float* xRow = x + r * xStride;
      float* outRow = out + r * outStride + o;
      linearPanel2(xRow, xRow + xStride, panel, b + o, inDim, outRow, outRow + outStride);
    }
    if (r < rows) linearPanel1(x + r * xStride, panel, b + o, inDim, out + r * outStride + o);
  }
}

} // namespace margelo::nitro::datacomvn_tinyaeroner
