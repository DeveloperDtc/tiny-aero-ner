"""Dataset loader & batch collator for Track B neural PassengerNER."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import torch
from torch.utils.data import Dataset

from char_factors import (
    MAX_CHARS_PER_TOKEN,
    TOKEN_META_DIM,
    compute_pair_features,
    encode_token_chars,
    encode_token_meta,
)


def _has_blank_between(tokens: list[dict], start_a: int, start_b: int) -> bool:
    lo = min(start_a, start_b)
    hi = max(start_a, start_b)
    for k in range(lo, hi):
        if tokens[k]["kind"] == "blank_nl":
            return True
    return False


class NeuralNerDataset(Dataset):
    def __init__(self, jsonl_path: str | Path, max_tokens: int = 256) -> None:
        self.samples: list[dict[str, Any]] = []
        with open(jsonl_path, "r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                row = json.loads(line)
                toks = row["tokens"]
                if not toks or len(toks) > max_tokens:
                    continue
                t_len = len(toks)
                base = np.zeros((t_len, MAX_CHARS_PER_TOKEN), dtype=np.int64)
                caze = np.zeros((t_len, MAX_CHARS_PER_TOKEN), dtype=np.int64)
                mod = np.zeros((t_len, MAX_CHARS_PER_TOKEN), dtype=np.int64)
                tone = np.zeros((t_len, MAX_CHARS_PER_TOKEN), dtype=np.int64)
                script = np.zeros((t_len, MAX_CHARS_PER_TOKEN), dtype=np.int64)
                clen = np.zeros((t_len,), dtype=np.int64)
                meta = np.zeros((t_len, TOKEN_META_DIM), dtype=np.float32)
                for i, tk in enumerate(toks):
                    b, c, m, tn, sc, l = encode_token_chars(tk["clean"])
                    base[i] = b
                    caze[i] = c
                    mod[i] = m
                    tone[i] = tn
                    script[i] = sc
                    clen[i] = max(1, l)
                    meta[i] = encode_token_meta(tk)

                # Precompute pairwise geometry for gold links
                name_spans = row["nameSpans"]
                links_with_geom = []
                ord_counter = {0: 0, 1: 0, 2: 0}
                for lk in row["links"]:
                    ak = lk["attrKind"]
                    a_ord = ord_counter[ak]
                    ord_counter[ak] += 1
                    a_tok = toks[lk["tStart"]]
                    p_feats = []
                    for n_idx, ns in enumerate(name_spans):
                        n_tok = toks[ns["tStart"]]
                        p_feats.append(
                            compute_pair_features(
                                a_tok["lineIdx"],
                                lk["tStart"],
                                a_tok["tabColIdx"],
                                a_ord,
                                ak,
                                n_tok["lineIdx"],
                                ns["tStart"],
                                n_tok["tabColIdx"],
                                n_idx,
                                _has_blank_between(toks, lk["tStart"], ns["tStart"]),
                            )
                        )
                    links_with_geom.append(
                        {
                            "tStart": lk["tStart"],
                            "tEnd": lk["tEnd"],
                            "target": lk["targetNameIdx"],  # -1 -> NONE index = len(name_spans)
                            "pairFeats": np.array(p_feats, dtype=np.float32) if p_feats else np.zeros((0, 10), dtype=np.float32),
                        }
                    )

                self.samples.append(
                    {
                        "id": row["id"],
                        "len": t_len,
                        "base": base,
                        "caze": caze,
                        "mod": mod,
                        "tone": tone,
                        "script": script,
                        "clen": clen,
                        "meta": meta,
                        "bio": np.array(row["bio"], dtype=np.int64),
                        "nameSpans": name_spans,
                        "titleAttrs": row["titleAttrs"],
                        "docAttrs": row.get("docAttrs", []),
                        "links": links_with_geom,
                        "raw": row,
                    }
                )

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, idx: int) -> dict[str, Any]:
        return self.samples[idx]


def collate_ner(batch: list[dict[str, Any]]) -> dict[str, Any]:
    bsz = len(batch)
    max_t = max(x["len"] for x in batch)
    base = np.zeros((bsz, max_t, MAX_CHARS_PER_TOKEN), dtype=np.int64)
    caze = np.zeros((bsz, max_t, MAX_CHARS_PER_TOKEN), dtype=np.int64)
    mod = np.zeros((bsz, max_t, MAX_CHARS_PER_TOKEN), dtype=np.int64)
    tone = np.zeros((bsz, max_t, MAX_CHARS_PER_TOKEN), dtype=np.int64)
    script = np.zeros((bsz, max_t, MAX_CHARS_PER_TOKEN), dtype=np.int64)
    clen = np.ones((bsz, max_t), dtype=np.int64)
    meta = np.zeros((bsz, max_t, TOKEN_META_DIM), dtype=np.float32)
    bio = np.zeros((bsz, max_t), dtype=np.int64)
    mask = np.zeros((bsz, max_t), dtype=np.bool_)

    for i, x in enumerate(batch):
        t = x["len"]
        base[i, :t] = x["base"]
        caze[i, :t] = x["caze"]
        mod[i, :t] = x["mod"]
        tone[i, :t] = x["tone"]
        script[i, :t] = x["script"]
        clen[i, :t] = x["clen"]
        meta[i, :t] = x["meta"]
        bio[i, :t] = x["bio"]
        mask[i, :t] = True

    return {
        "base": torch.from_numpy(base),
        "caze": torch.from_numpy(caze),
        "mod": torch.from_numpy(mod),
        "tone": torch.from_numpy(tone),
        "script": torch.from_numpy(script),
        "clen": torch.from_numpy(clen),
        "meta": torch.from_numpy(meta),
        "bio": torch.from_numpy(bio),
        "mask": torch.from_numpy(mask),
        "meta_items": batch,
    }
