#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace margelo::nitro::datacomvn_tinyaeroner {

/**
 * Pure C++20 inference engine for `HierSepCNN_CRF` (`PNR2` INT8 format).
 *
 * Zero third-party dependencies. Supports dynamic model config from manifest JSON
 * (`dim`, `blockHidden`, `dilations`, `linkDim`, `charHidden`, `tokCharOut`, optional Head 4 `doc_type_head`),
 * running both v1 (`133 KB`, 107K params) and v2 (`517 KB`, 473K params) binaries.
 *
 * Not internally synchronized; callers must guard concurrent access (e.g., via `std::mutex`).
 */
class Pnr2Engine final {
public:
  static constexpr const char* KERNEL_VERSION = "hiersepcnn-crf-pnr2-v2";
  static constexpr size_t MAX_SEQ_TOKENS = 512;
  static constexpr size_t NUM_BIO_LABELS = 13;
  static constexpr size_t DIM = 64;
  static constexpr size_t CHAR_DIM = 26;
  static constexpr size_t CHAR_H = 24;
  static constexpr size_t MAX_CHARS_PER_TOKEN = 16;
  static constexpr size_t TOK_CHAR_OUT = 48;
  static constexpr size_t TOKEN_META_DIM = 16;
  static constexpr size_t BLOCK_H = 96;
  static constexpr size_t LINK_D = 32;
  static constexpr size_t PAIR_FEAT_DIM = 10;
  static constexpr size_t NUM_BLOCKS = 6;
  static constexpr size_t EXPECTED_PARAMS = 107423;

  enum class TokenKind : uint8_t {
    Word = 0,
    Digits = 1,
    Alnum = 2,
    Punct = 3,
    Tab = 4,
    Nl = 5,
    BlankNl = 6,
  };

  enum class TokenCasing : uint8_t {
    None = 0,
    Lower = 1,
    Upper = 2,
    Title = 3,
    Mixed = 4,
  };

  struct TokenInput {
    std::string clean;
    TokenKind kind = TokenKind::Word;
    TokenCasing casing = TokenCasing::None;
    int32_t lineIdx = 0;
    int32_t tabColIdx = 0;
    bool spaceBefore = false;
    bool spaceAfter = false;
    int32_t start = 0;
    int32_t end = 0;
  };

  struct NeuralSpan {
    uint8_t labelId = 0; // 0=NAME, 1=CONTACT_NAME, 2=TITLE, 3=DOB, 4=DOC, 5=DATE_OTHER
    int32_t tStart = 0;
    int32_t tEnd = 0;
    float confidence = 0.0f;
  };

  struct TitleAttrPrediction {
    uint8_t gender = 0;
    float genderConf = 0.0f;
    uint8_t type = 0;
    float typeConf = 0.0f;
  };

  struct LinkPrediction {
    NeuralSpan attrSpan;
    uint8_t attrKind = 0; // 0=TITLE, 1=DOB, 2=DOC
    int32_t targetNameIdx = -1;
    float conf = 0.0f;
    std::vector<float> probs;
  };

  struct DocAttrPrediction {
    uint8_t docType = 0; // 0=UNKNOWN, 1=CCCD, 2=PASSPORT
    float docTypeConf = 0.0f;
  };

  struct Prediction {
    std::vector<uint8_t> bioIds;
    std::vector<float> marginals;
    std::vector<NeuralSpan> spans;
    std::vector<TitleAttrPrediction> titleAttrs;
    std::vector<DocAttrPrediction> docAttrs; // aligned with DOC spans when hasDocTypeHead=true
    std::vector<LinkPrediction> links;
    double inferenceMs = 0.0;
  };

  struct ModelConfig {
    size_t dim = DIM;
    size_t blockHidden = BLOCK_H;
    size_t numBlocks = NUM_BLOCKS;
    std::vector<int> dilations = {1, 2, 4, 1, 2, 4};
    size_t linkDim = LINK_D;
    size_t charHidden = CHAR_H;
    size_t tokCharOut = TOK_CHAR_OUT;
    bool hasDocTypeHead = false;
  };

  Pnr2Engine();
  ~Pnr2Engine() = default;

  Pnr2Engine(const Pnr2Engine&) = delete;
  Pnr2Engine& operator=(const Pnr2Engine&) = delete;

  /**
   * Strictly validates and unpacks a `PNR2` INT8 binary buffer into float32
   * tensors once at load time. Atomic: on failure, previous model state is preserved.
   */
  bool loadModel(const uint8_t* data, size_t size);

  bool isModelLoaded() const noexcept { return modelLoaded_; }
  size_t rawBytes() const noexcept { return rawBytes_; }
  size_t paramCount() const noexcept { return paramCount_; }
  double lastInferenceMs() const noexcept { return lastInferenceMs_; }
  const ModelConfig& config() const noexcept { return weights_.cfg; }

  /**
   * Direct C++ inference entrypoint on pre-parsed tokens.
   * Returns false and populates `errorOut` on invalid state or length > MAX_SEQ_TOKENS.
   */
  bool inferTokens(const std::vector<TokenInput>& tokens,
                   Prediction& out,
                   std::string& errorOut);

  /**
   * JSON inference entrypoint (`{"tokens":[...]}` -> `NeuralPrediction` JSON + `inferenceMs`).
   * Never throws; returns `{"error":"..."}` on any parse/state/limit error.
   */
  std::string inferJson(const std::string& inputJson);

  /** Utility exposed for tests: parse JSON string into token array. */
  static bool parseTokensJson(const std::string& inputJson,
                              std::vector<TokenInput>& outTokens,
                              std::string& errorOut);

  /** Utility exposed for tests: lookup packed char factor for a Unicode code point. */
  static uint16_t lookupCharFactor(uint32_t codePoint) noexcept;

  /** Utility exposed for tests: serialize an error object `{"error":"..."}`. */
  static std::string makeErrorJson(const std::string& message);

private:
  struct SepBlockWeights {
    std::vector<float> normW;
    std::vector<float> normB;
    std::vector<float> dwW; // transposed at load time to [k=5, DIM=64] for contiguous SIMD
    std::vector<float> dwB;
    std::vector<float> pw1W; // packed at load time into 16-output panels (see packPanels)
    std::vector<float> pw1B; // zero-padded to whole panels
    std::vector<float> pw2W; // packed like pw1W
    std::vector<float> pw2B; // zero-padded to whole panels
    int dilation = 1;
  };

  struct ModelWeights {
    ModelConfig cfg;
    std::vector<float> embBase;
    std::vector<float> embCase;
    std::vector<float> embMod;
    std::vector<float> embTone;
    std::vector<float> embScript;
    std::vector<float> c3W;
    std::vector<float> c3B;
    std::vector<float> c5W;
    std::vector<float> c5B;
    std::vector<float> cProjW;
    std::vector<float> cProjB;
    std::vector<float> inProjW;
    std::vector<float> inProjB;
    std::vector<float> inNormW;
    std::vector<float> inNormB;
    std::vector<SepBlockWeights> blocks;
    std::vector<float> outNormW;
    std::vector<float> outNormB;
    std::vector<float> bioW;
    std::vector<float> bioB;
    std::vector<float> crfTrans;
    std::vector<float> crfStart;
    std::vector<float> crfEnd;
    std::vector<float> tGenW;
    std::vector<float> tGenB;
    std::vector<float> tTypeW;
    std::vector<float> tTypeB;
    std::vector<float> dTypeW; // optional Head 4: [3, dim]
    std::vector<float> dTypeB; // optional Head 4: [3]
    std::vector<float> attrMlpW;
    std::vector<float> attrMlpB;
    std::vector<float> nameMlpW;
    std::vector<float> nameMlpB;
    std::vector<float> biaffineU;
    std::vector<float> noneVec;
    std::vector<float> pairW;
    size_t rawBytes = 0;
    size_t paramCount = 0;
  };

  // Reusable scratch workspace (dynamic dims — supports 133 KB v1 and ~0.5–2 MB v2!)
  struct Workspace {
    std::vector<uint32_t> cpScratch;
    std::vector<float> x;
    std::vector<float> normed;
    std::vector<float> dwOut;
    std::vector<float> h;
    std::vector<float> emit;
    std::vector<float> dp;
    std::vector<int8_t> back;
    std::vector<float> alpha;
    std::vector<float> beta;
    std::vector<int32_t> blankPrefix;
    std::vector<float> nameProj;
    std::vector<float> c3Out;
    std::vector<float> c5Out;
    std::vector<float> pooled;
    std::vector<float> inCat;
    std::vector<float> xPre;
    std::vector<float> pw1Out;
    std::vector<float> pw2Out;
    std::vector<float> pooledTmp;
    std::vector<float> repBuf;
    std::vector<float> aProj;
    std::vector<float> aU;
    std::vector<size_t> nameSpanIndices;
    std::vector<size_t> titleSpanIndices;
    std::vector<size_t> docSpanIndices;
    std::vector<size_t> attrSpanIndices;

    void ensureSeqCapacity(size_t seqLen, const ModelConfig& cfg);
  };

  static std::string serializePredictionJson(const Prediction& pred);

  ModelWeights weights_;
  Workspace scratch_;
  uint8_t validMask_[NUM_BIO_LABELS * NUM_BIO_LABELS];
  uint8_t startValid_[NUM_BIO_LABELS];
  bool modelLoaded_ = false;
  size_t rawBytes_ = 0;
  size_t paramCount_ = 0;
  double lastInferenceMs_ = 0.0;
};

} // namespace margelo::nitro::datacomvn_tinyaeroner
