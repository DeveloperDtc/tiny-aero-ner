"""Per-channel symmetric INT8 exporter for `HierSepCNN_CRF` -> `src/neural/weights.generated.ts`.

Binary format `PNR2`:
  - Packed tensor manifest JSON header + 4-byte aligned INT8 (weights) & FP32 (biases/norms/scales/CRF)
  - Tiny, deterministic, zero-dependency unpacking directly into `Float32Array` in pure TypeScript!
"""

from __future__ import annotations

import argparse
import base64
import json
import struct
from pathlib import Path

import numpy as np
import torch

from char_factors import NEURAL_BIO_LABELS, compute_pair_features
from dataset import NeuralNerDataset, collate_ner
from model import HierPassengerNER
from torch.utils.data import DataLoader


def quantize_state_dict(sd: dict[str, torch.Tensor], config: dict | None = None) -> tuple[bytes, dict]:
    manifest = []
    blobs: list[bytes] = []
    offset = 0

    for name, tensor in sd.items():
        if name.endswith("valid_mask") or name.endswith("start_valid"):
            continue
        arr = tensor.detach().cpu().float().numpy()
        # Keep 1D biases/LayerNorm/CRF/pair_w/none_vec in FP32 (tiny total size, preserves full precision!)
        if arr.ndim == 1 or "crf." in name or name in ("biaffine_U", "pair_w.weight"):
            raw = arr.astype(np.float32).tobytes()
            dtype = "f32"
            scales_off = -1
            scales_len = 0
        else:
            # Per-output-channel symmetric INT8 quantization along axis 0
            flat = arr.reshape(arr.shape[0], -1)
            max_abs = np.max(np.abs(flat), axis=1)
            scales = np.where(max_abs > 1e-8, max_abs / 127.0, 1.0).astype(np.float32)
            q = np.clip(np.round(flat / scales[:, None]), -127, 127).astype(np.int8)
            q_bytes = q.tobytes()
            s_bytes = scales.tobytes()
            scales_off = offset + len(q_bytes)
            # Align scales to 4 bytes
            pad = (4 - (scales_off % 4)) % 4
            scales_off += pad
            raw = q_bytes + (b"\x00" * pad) + s_bytes
            dtype = "i8"
            scales_len = int(scales.shape[0])

        pad_end = (4 - ((offset + len(raw)) % 4)) % 4
        manifest.append(
            {
                "name": name,
                "dtype": dtype,
                "shape": list(arr.shape),
                "offset": offset,
                "byteLength": int(arr.size if dtype == "i8" else arr.size * 4),
                "scalesOffset": scales_off,
                "scalesLength": scales_len,
            }
        )
        blobs.append(raw + (b"\x00" * pad_end))
        offset += len(raw) + pad_end

    meta_obj: dict = {"version": 2, "tensors": manifest}
    if config:
        meta_obj["config"] = config
    meta_json = json.dumps(meta_obj, separators=(",", ":")).encode("utf-8")
    pad_meta = (4 - ((8 + len(meta_json)) % 4)) % 4
    header = b"PNR2" + struct.pack("<I", len(meta_json)) + meta_json + (b"\x00" * pad_meta)
    return header + b"".join(blobs), {"tensors": manifest, "totalBytes": len(header) + offset}


@torch.no_grad()
def dequantize_into_model(model: HierPassengerNER, blob: bytes) -> None:
    magic = blob[:4]
    assert magic == b"PNR2"
    meta_len = struct.unpack("<I", blob[4:8])[0]
    meta = json.loads(blob[8:8 + meta_len].decode("utf-8"))
    pad_meta = (4 - ((8 + meta_len) % 4)) % 4
    data = blob[8 + meta_len + pad_meta:]

    new_sd = model.state_dict()
    for t in meta["tensors"]:
        shape = tuple(t["shape"])
        off = t["offset"]
        bl = t["byteLength"]
        if t["dtype"] == "f32":
            arr = np.frombuffer(data, dtype=np.float32, count=bl // 4, offset=off).reshape(shape).copy()
        else:
            q = np.frombuffer(data, dtype=np.int8, count=bl, offset=off).reshape(shape[0], -1)
            s = np.frombuffer(data, dtype=np.float32, count=t["scalesLength"], offset=t["scalesOffset"])
            arr = (q.astype(np.float32) * s[:, None]).reshape(shape)
        new_sd[t["name"]] = torch.from_numpy(arr)
    model.load_state_dict(new_sd)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--ckpt", type=str, required=True)
    parser.add_argument("--out-bin", type=str, default="artifacts/neural/sepcnn_weights.bin")
    parser.add_argument("--skip-ts", action="store_true")
    args = parser.parse_args()

    ckpt = torch.load(args.ckpt, map_location="cpu", weights_only=True)
    arch = ckpt["arch"]
    cfg = ckpt.get("config") or {
        "dim": 64,
        "blockHidden": 96,
        "numBlocks": 6,
        "dilations": [1, 2, 4, 1, 2, 4],
        "linkDim": 32,
        "charHidden": 24,
        "tokCharOut": 48,
        "hasDocTypeHead": False,
    }
    assert arch == "sepcnn", "Only sepcnn has a C++20/TS runtime exporter right now."

    model = HierPassengerNER(
        arch=arch,
        dim=cfg["dim"],
        block_hidden=cfg["blockHidden"],
        dilations=cfg["dilations"],
        link_dim=cfg["linkDim"],
        char_hidden=cfg["charHidden"],
        tok_char_out=cfg["tokCharOut"],
        has_doc_type_head=cfg.get("hasDocTypeHead", False),
        dropout=0.0,
    )
    model.load_state_dict(ckpt["state_dict"])
    model.eval()

    blob, info = quantize_state_dict(model.state_dict(), config=cfg)
    raw_bytes = len(blob)
    print(f"Packed PNR2 INT8 size: {raw_bytes:,} bytes ({raw_bytes / 1024:.1f} KB) | config={cfg}")

    out_bin = Path(args.out_bin)
    out_bin.parent.mkdir(parents=True, exist_ok=True)
    out_bin.write_bytes(blob)
    if args.skip_ts:
        print(f"Exported binary only to {out_bin}")
        return

    # Verify quantized degradation & generate live parity vectors!
    q_model = HierPassengerNER(
        arch=arch,
        dim=cfg["dim"],
        block_hidden=cfg["blockHidden"],
        dilations=cfg["dilations"],
        link_dim=cfg["linkDim"],
        char_hidden=cfg["charHidden"],
        tok_char_out=cfg["tokCharOut"],
        has_doc_type_head=cfg.get("hasDocTypeHead", False),
        dropout=0.0,
    )
    dequantize_into_model(q_model, blob)
    q_model.eval()

    ds = NeuralNerDataset("data/neural/test_lno_lto.jsonl")
    loader = DataLoader(ds, batch_size=32, shuffle=False, collate_fn=collate_ner)
    fp_tok = q_tok = match = 0
    parity_rows = []
    with torch.no_grad():
        for batch in loader:
            _, em_fp = model.encode(batch["base"], batch["caze"], batch["mod"], batch["tone"], batch["script"], batch["clen"], batch["meta"], batch["mask"])
            h_q, em_q = q_model.encode(batch["base"], batch["caze"], batch["mod"], batch["tone"], batch["script"], batch["clen"], batch["meta"], batch["mask"])
            p_fp = model.crf.decode(em_fp, batch["mask"])
            p_q = q_model.crf.decode(em_q, batch["mask"])
            for b, item in enumerate(batch["meta_items"]):
                t_len = len(p_fp[b])
                for i in range(t_len):
                    fp_tok += 1
                    q_tok += 1
                    if p_fp[b][i] == p_q[b][i]:
                        match += 1
                if len(parity_rows) < 60:
                    hb = h_q[b, :t_len]
                    # Compute exact BIO-masked forward-backward marginals for Head 1
                    trans_m, starts_m = q_model.crf._masked_trans()
                    end_m = q_model.crf.end_transitions
                    em_b = em_q[b, :t_len]
                    C = em_b.shape[1]
                    alpha = torch.empty((t_len, C), dtype=em_b.dtype)
                    beta = torch.empty((t_len, C), dtype=em_b.dtype)
                    alpha[0] = starts_m + em_b[0]
                    for t in range(1, t_len):
                        alpha[t] = torch.logsumexp(alpha[t - 1].unsqueeze(1) + trans_m, dim=0) + em_b[t]
                    log_z = torch.logsumexp(alpha[t_len - 1] + end_m, dim=0)
                    beta[t_len - 1] = end_m
                    for t in range(t_len - 2, -1, -1):
                        beta[t] = torch.logsumexp(trans_m + em_b[t + 1].unsqueeze(0) + beta[t + 1].unsqueeze(0), dim=1)
                    q_marg = [
                        round(float(torch.clamp(torch.exp(alpha[t, p_q[b][t]] + beta[t, p_q[b][t]] - log_z), 0.0, 1.0).item()), 6)
                        for t in range(t_len)
                    ]

                    # Extract predicted spans (matching TS runNeuralModel)
                    pred_spans = []
                    si = 0
                    while si < t_len:
                        lbl = NEURAL_BIO_LABELS[p_q[b][si]]
                        if lbl.startswith("B-"):
                            kind = lbl[2:]
                            sj = si + 1
                            while sj < t_len and NEURAL_BIO_LABELS[p_q[b][sj]] == f"I-{kind}":
                                sj += 1
                            pred_spans.append((kind, si, sj))
                            si = sj
                        else:
                            si += 1

                    # Head 2: predicted TITLE attrs
                    t_spans = [s for s in pred_spans if s[0] == "TITLE"]
                    q_title_attrs = []
                    for _, s0, s1 in t_spans:
                        pooled = hb[s0:s1].mean(dim=0)
                        gp = torch.softmax(q_model.title_gender_head(pooled), dim=-1)
                        tp = torch.softmax(q_model.title_type_head(pooled), dim=-1)
                        g_id = int(gp.argmax().item())
                        t_id = int(tp.argmax().item())
                        q_title_attrs.append({
                            "gender": g_id,
                            "genderConf": round(float(gp[g_id].item()), 6),
                            "type": t_id,
                            "typeConf": round(float(tp[t_id].item()), 6),
                        })

                    # Head 3: predicted Biaffine links
                    n_spans = [s for s in pred_spans if s[0] == "NAME"]
                    a_spans = [s for s in pred_spans if s[0] in ("TITLE", "DOB", "DOC")]
                    raw_toks = item["raw"]["tokens"]
                    if n_spans:
                        n_reps = torch.stack([q_model._span_repr(hb, s0, s1) for _, s0, s1 in n_spans], dim=0)
                        n_proj = torch.nn.functional.gelu(q_model.name_mlp(n_reps))
                        all_names = torch.cat([n_proj, q_model.none_vec.unsqueeze(0)], dim=0)
                    else:
                        all_names = q_model.none_vec.unsqueeze(0)
                    num_n = len(n_spans)
                    ord_c = {0: 0, 1: 0, 2: 0}
                    q_links = []
                    for kind, s0, s1 in a_spans:
                        ak = 0 if kind == "TITLE" else 1 if kind == "DOB" else 2
                        a_ord = ord_c[ak]
                        ord_c[ak] += 1
                        a_rep = q_model._span_repr(hb, s0, s1)
                        a_proj = torch.nn.functional.gelu(q_model.attr_mlp(a_rep))
                        sc = torch.matmul(torch.matmul(a_proj, q_model.biaffine_U), all_names.transpose(0, 1))
                        if num_n > 0:
                            at = raw_toks[s0]
                            pfs = []
                            for ni, (_, ns0, ns1) in enumerate(n_spans):
                                nt = raw_toks[ns0]
                                lo, hi = min(s0, ns0), max(s0, ns0)
                                has_bl = any(raw_toks[k]["kind"] == "blank_nl" for k in range(lo, hi))
                                pfs.append(compute_pair_features(
                                    at["lineIdx"], s0, at["tabColIdx"], a_ord, ak,
                                    nt["lineIdx"], ns0, nt["tabColIdx"], ni, has_bl,
                                ))
                            sc = sc.clone()
                            sc[:num_n] = sc[:num_n] + q_model.pair_w(torch.tensor(pfs, dtype=torch.float32)).squeeze(-1)
                        probs = torch.softmax(sc, dim=-1)
                        best = int(probs.argmax().item())
                        q_links.append({
                            "attrKind": ak,
                            "targetNameIdx": best if best < num_n else -1,
                            "conf": round(float(probs[best].item()), 6),
                        })

                    parity_rows.append(
                        {
                            "id": item["id"],
                            "text": item["raw"]["text"],
                            "qBio": p_q[b],
                            "qMarginals": q_marg,
                            "qTitleAttrs": q_title_attrs,
                            "qLinks": q_links,
                        }
                    )
    print(f"FP32 vs INT8 BIO agreement: {match/fp_tok*100:.3f}% ({match}/{fp_tok})")

    b64 = base64.b64encode(blob).decode("ascii")
    ts_out = Path("src/neural/weights.generated.ts")
    ts_out.write_text(
        f"""/**
 * Auto-generated by neural/quantize_export.py (Track B HierSepCNN_CRF INT8). DO NOT EDIT.
 * Raw size: {raw_bytes} bytes ({raw_bytes / 1024:.1f} KB)
 */
export const NEURAL_WEIGHTS_BASE64 = '{b64}';
export const NEURAL_MODEL_META = {{
  arch: 'sepcnn',
  version: 2,
  rawBytes: {raw_bytes},
}} as const;
""",
        encoding="utf-8",
    )
    parity_out = Path("test/fixtures/neural_parity.json")
    parity_out.parent.mkdir(parents=True, exist_ok=True)
    parity_out.write_text(json.dumps(parity_rows, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {ts_out} ({len(b64)} b64 chars) and {parity_out} ({len(parity_rows)} rows)")


if __name__ == "__main__":
    main()
