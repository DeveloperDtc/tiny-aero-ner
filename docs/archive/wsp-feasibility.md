> [!NOTE]
> **Tài liệu lưu trữ lịch sử (Round 2 Memo).** Các phân tích và kết luận trong ghi chú này đã được chuẩn hóa và mở rộng tại [01-problem-formulation-and-related-work.md](../research/01-problem-formulation-and-related-work.md) và [05-decision-log-and-escalation-criteria.md](../research/05-decision-log-and-escalation-criteria.md).

# Weight-Space Programming & Tiny Model Feasibility Memo

**Consensus verdict (`claude-opus-5-6` & `gemini-4-neon`, Round 2):** **Do NOT use Weight-Space Programming (WSP), activation steering, ONNX Runtime Mobile, or Tiny Transformers for offline production PassengerNER.**

## 1. Why Weight Steering / Weight Editing Fails the ≤ 1 MB Constraint
- **Neeze (`gemma-3-270m-it-vi-steer`):** The 640 modified values represent a low-rank steering vector applied to layer 16 of a **268M-parameter Gemma host model** (~135–270 MB+ even quantized). Without the host model, the delta cannot execute. Moreover, steering shifts response style/habit (~63% → ~70% on 300 questions), not closed-schema entity extraction.
- **MIT Qwen3.5-0.8B MATH-500 editing:** Modifying 0.016% of weights (~131K values) reduced repetitive looping; follow-up analysis (`arxiv:2612.05890`) noted that inference-configuration changes alone recovered ~82% of the reported gap on the unedited model.
- **Direct rule-to-weight compilation:** Encoding passenger extraction rules manually as weights in a tiny network produces an unreadable, harder-to-test equivalent of TypeScript rules (`src/detect/*.ts`).

## 2. Chotu-TTS v0.3 Lesson (What Actually Transfers)
- Chotu-TTS (~792K params, < 1 MB INT8) proves that **narrow-domain, trained models** can be tiny and fast.
- However, TTS is a continuous waveform generation task; passenger extraction is a **closed-schema extractive tagging task** requiring **zero character hallucination** (a single altered digit in a CCCD or passport number causes boarding denial or reissue penalties).

## 3. Binary Overhead Reality on React Native 0.88.1
- LBA ships with `@revopush/react-native-code-push 2.6.3` (OTA updates).
- **ONNX Runtime Mobile** adds ~10–25 MB of native `.so`/xcframework bloat (even reduced builds add several MB compressed) and breaks pure-JS OTA updates.
- **Empirical Hermes-proxy benchmark (`node --jitless` on Apple M2, 60 tokens, p50, Round 1 by Opus 5.6):**
  - Sparse linear-chain CRF (13 labels): **2.2 ms**
  - BiLSTM `h=32` in plain JS: **49.5 ms** (not viable without native C++/JSI)
  - BiLSTM `h=64` in plain JS: **163 ms**
- Therefore, **pure TypeScript + optional packed binary int8 CRF (≤ 150 KB, 0 KB native delta)** is the optimal production architecture.

## 4. When to Revisit Neural or WSP
- **Neural escalation gate:** Only if ≥ 1,000 consented anonymized real passenger pastes exist, ≥ 3 pp of remaining errors are genuinely contextual (beyond rules + ±2 CRF window), and a native C++/JSI CharCNN-BiGRU-CRF prototype beats Hybrid/CRF by ≥ 2 pp on *real* data (never JS neural, never ONNX Runtime).
- **Optional WSP research experiment (non-blocking):** Have an LLM directly author sparse CRF feature weights without L-BFGS training, and compare against `training/train.py` on the exact same dev/unseen splits.
