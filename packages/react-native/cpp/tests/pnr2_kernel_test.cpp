// Checks the packed pointwise kernels against the scalar reference kernels, including widths that are
// not a multiple of the panel size. Includes the .cpp because the kernels have internal linkage.
//
// Build with the same flags as the other tests plus -Wno-unused-function, and without linking
// Pnr2Engine.cpp a second time.
#include "../Pnr2Engine.cpp"

#include <algorithm>
#include <cmath>
#include <iostream>
#include <random>
#include <vector>

#define CHECK(cond, msg)                                                  \
  do {                                                                    \
    if (!(cond)) {                                                        \
      std::cerr << "[FAIL] " << (msg) << " (line " << __LINE__ << ")\n"; \
      return 1;                                                           \
    }                                                                     \
  } while (0)

namespace margelo::nitro::datacomvn_tinyaeroner {

int runKernelTests() {
  std::mt19937 rng(7);
  std::uniform_real_distribution<float> dist(-1.0f, 1.0f);
  auto randomVec = [&](size_t n) {
    std::vector<float> v(n);
    for (float& f : v) f = dist(rng);
    return v;
  };

  // 1. linearPacked == linearRowDyn for whole and partial panels, odd and even row counts
  size_t shapes = 0;
  for (const size_t inDim : {size_t(1), size_t(7), size_t(64), size_t(130)}) {
    for (const size_t outDim : {size_t(1), size_t(15), size_t(16), size_t(17), size_t(100), size_t(192)}) {
      for (const size_t rows : {size_t(1), size_t(2), size_t(5), POINTWISE_BATCH}) {
        const std::vector<float> w = randomVec(outDim * inDim);
        const std::vector<float> x = randomVec(rows * inDim);
        const std::vector<float> b = randomVec(outDim);
        const std::vector<float> packed = packPanels(w, inDim, outDim);
        std::vector<float> bPadded = b;
        bPadded.resize(roundUpToPanel(outDim), 0.0f);
        const size_t stride = roundUpToPanel(outDim);
        std::vector<float> got(rows * stride);
        linearPacked(x.data(), inDim, rows, packed.data(), bPadded.data(), inDim, outDim, got.data());

        std::vector<float> want(outDim);
        for (size_t r = 0; r < rows; ++r) {
          linearRowDyn(x.data() + r * inDim, w.data(), b.data(), inDim, outDim, want.data());
          for (size_t o = 0; o < outDim; ++o) {
            CHECK(std::fabs(got[r * stride + o] - want[o]) < 2e-5f, "linearPacked mismatch");
          }
          for (size_t o = outDim; o < stride; ++o) {
            CHECK(got[r * stride + o] == 0.0f, "padding outputs must stay zero");
          }
        }
        ++shapes;
      }
    }
  }

  // 2. transposeConv1dWeight + linearPacked over sliding windows == plain 1-D convolution with zero padding
  for (const size_t k : {size_t(3), size_t(5)}) {
    const size_t inC = 26, outC = 24, len = 16, pad = (k - 1) / 2;
    const std::vector<float> w = randomVec(outC * inC * k); // [outC, inC, k]
    const std::vector<float> packed = packPanels(transposeConv1dWeight(w, outC, inC, k), k * inC, outC);
    std::vector<float> b = randomVec(outC);
    b.resize(roundUpToPanel(outC), 0.0f);
    std::vector<float> x((len + 2 * pad) * inC, 0.0f);
    for (size_t i = pad * inC; i < (pad + len) * inC; ++i) x[i] = dist(rng);
    std::vector<float> got(len * roundUpToPanel(outC));
    linearPacked(x.data(), inC, len, packed.data(), b.data(), k * inC, outC, got.data());
    for (size_t t = 0; t < len; ++t) {
      for (size_t o = 0; o < outC; ++o) {
        float want = b[o];
        for (size_t c = 0; c < inC; ++c) {
          for (size_t j = 0; j < k; ++j) want += w[(o * inC + c) * k + j] * x[(t + j) * inC + c];
        }
        CHECK(std::fabs(got[t * roundUpToPanel(outC) + o] - want) < 2e-5f, "packed convolution mismatch");
      }
    }
  }

  // 3. geluInplace == gelu over the useful range, plus far tails
  std::vector<float> xs;
  for (float v = -12.0f; v <= 12.0f; v += 0.001f) xs.push_back(v);
  for (const float v : {-1e6f, -100.0f, -0.0f, 0.0f, 100.0f, 1e6f}) xs.push_back(v);
  while (xs.size() % 4 != 0) xs.push_back(0.0f);
  std::vector<float> ys = xs;
  geluInplace(ys.data(), ys.size());
  for (size_t i = 0; i < xs.size(); ++i) {
    const float want = gelu(xs[i]);
    CHECK(std::fabs(ys[i] - want) <= 1e-6f * std::max(1.0f, std::fabs(want)), "geluInplace mismatch");
  }

  std::cout << "[PASS] pnr2_kernel_test (" << shapes << " shapes, " << xs.size() << " gelu points)\n";
  return 0;
}

} // namespace margelo::nitro::datacomvn_tinyaeroner

int main() { return margelo::nitro::datacomvn_tinyaeroner::runKernelTests(); }
