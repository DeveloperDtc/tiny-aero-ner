"""
Train an L1/L2 regularized linear-chain CRF (v0.2) strictly on features exported by TypeScript.
Key v0.2 fixes:
 - `feature.possible_transitions = True`
 - Sweeps gentler regularization `c1 in {0.0, 0.01, 0.05}`, `c2 in {0.1, 0.3, 1.0}`, `minfreq=2`
 - Selects hyperparameters strictly via 3-fold LEAVE-TEMPLATE-FAMILY-OUT CV on entity Name F1
   (NEVER touches `test_unseen` or `sealed*` for model selection!).
"""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
import pycrfsuite

ROOT = Path(__file__).resolve().parent.parent
GEN = ROOT / "data" / "generated"
OUT = ROOT / "artifacts"


def load_rows(path: Path) -> list[dict]:
    rows: list[dict] = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def extract_spans(labels: list[str], prefix: str) -> set[tuple[int, int]]:
    b_tag = f"B-{prefix}"
    i_tag = f"I-{prefix}"
    spans: set[tuple[int, int]] = set()
    start = -1
    for i, lbl in enumerate(labels):
        if lbl == b_tag:
            if start != -1:
                spans.add((start, i))
            start = i
        elif lbl == i_tag and start != -1:
            continue
        else:
            if start != -1:
                spans.add((start, i))
                start = -1
    if start != -1:
        spans.add((start, len(labels)))
    return spans


def name_span_f1(y_true: list[list[str]], y_pred: list[list[str]]) -> float:
    tp = fp = fn = 0
    for yt, yp in zip(y_true, y_pred):
        gt = extract_spans(yt, "NAME")
        pr = extract_spans(yp, "NAME")
        tp += len(gt & pr)
        fp += len(pr - gt)
        fn += len(gt - pr)
    prec = tp / (tp + fp) if (tp + fp) else 0.0
    rec = tp / (tp + fn) if (tp + fn) else 0.0
    return (2 * prec * rec / (prec + rec) * 100.0) if (prec + rec) else 0.0


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    train_rows = load_rows(GEN / "train.features.jsonl")
    neon_path = GEN / "train_neon.features.jsonl"
    neon_rows = load_rows(neon_path) if neon_path.exists() else []
    dev_rows = load_rows(GEN / "dev_syn.features.jsonl")
    unseen_rows = load_rows(GEN / "test_unseen.features.jsonl")

    # Mix realistic Zalo/Messenger examples (upsampled 20x -> ~4,000 seqs alongside 19,200 synthetic)
    combined_train = list(train_rows) + (neon_rows * 20)
    print(f"Loaded syn_train={len(train_rows)}, neon_train={len(neon_rows)} (x20={len(neon_rows)*20}), total={len(combined_train)}")

    # Attach templateFamily from train.jsonl for leave-template-family-out CV
    raw_train = load_rows(GEN / "train.jsonl")
    fam_by_id = {r["id"]: r.get("templateFamily", "unknown") for r in raw_train}
    families = sorted(set(fam_by_id.values()))
    folds: dict[str, int] = {fam: i % 3 for i, fam in enumerate(families)}

    # Subsample CV rows for fast honest template-holdout selection (up to 6,000 rows)
    cv_rows = train_rows[:6000]
    fold_buckets: list[list[dict]] = [[], [], []]
    for r in cv_rows:
        fidx = folds.get(fam_by_id.get(r["id"], "unknown"), 0)
        fold_buckets[fidx].append(r)

    print(f"Loaded train={len(train_rows)}, dev_syn={len(dev_rows)}, unseen_report_only={len(unseen_rows)}")
    print(f"CV families ({len(families)}): {families}")

    grid = [
        (0.0, 1.0, 3),
        (0.0, 0.3, 3),
        (0.01, 0.3, 2),
        (0.05, 0.1, 2),
    ]

    best_cfg = grid[0]
    best_cv = -1.0
    for c1, c2, minfreq in grid:
        fold_f1s: list[float] = []
        for val_idx in range(3):
            tr_f = [r for k in range(3) if k != val_idx for r in fold_buckets[k]]
            va_f = fold_buckets[val_idx]
            trainer = pycrfsuite.Trainer(verbose=False)
            for r in tr_f:
                trainer.append(r["features"], r["labels"])
            trainer.set_params(
                {
                    "c1": c1,
                    "c2": c2,
                    "max_iterations": 80,
                    "feature.possible_transitions": True,
                    "feature.minfreq": minfreq,
                }
            )
            tmp_path = OUT / "_cv_tmp.crfsuite"
            trainer.train(str(tmp_path))
            tagger = pycrfsuite.Tagger()
            tagger.open(str(tmp_path))
            preds = [tagger.tag(r["features"]) for r in va_f]
            f1 = name_span_f1([r["labels"] for r in va_f], preds)
            fold_f1s.append(f1)
            tagger.close()
        avg_cv = sum(fold_f1s) / len(fold_f1s)
        print(f"CV c1={c1} c2={c2} minfreq={minfreq} | LTF-CV Name F1={avg_cv:.2f}% (folds={[round(x,1) for x in fold_f1s]})")
        if avg_cv > best_cv:
            best_cv = avg_cv
            best_cfg = (c1, c2, minfreq)

    c1, c2, minfreq = best_cfg
    print(f"Training final model on combined train ({len(combined_train)}) with c1={c1} c2={c2} minfreq={minfreq}")
    trainer = pycrfsuite.Trainer(verbose=False)
    for r in combined_train:
        trainer.append(r["features"], r["labels"])
    trainer.set_params(
        {
            "c1": c1,
            "c2": c2,
            "max_iterations": 100,
            "feature.possible_transitions": True,
            "feature.minfreq": minfreq,
        }
    )
    target = OUT / "model.crfsuite"
    trainer.train(str(target))

    tagger = pycrfsuite.Tagger()
    tagger.open(str(target))
    info = tagger.info()
    dev_f1 = name_span_f1([r["labels"] for r in dev_rows], [tagger.tag(r["features"]) for r in dev_rows])
    uns_f1 = name_span_f1([r["labels"] for r in unseen_rows], [tagger.tag(r["features"]) for r in unseen_rows])
    print(
        f"FINAL | state_features={len(info.state_features)} | dev_syn Name F1={dev_f1:.2f}% | "
        f"test_unseen Name F1 (report only)={uns_f1:.2f}%"
    )

    parity_rows = []
    for i in range(min(100, len(unseen_rows))):
        parity_rows.append(
            {
                "features": unseen_rows[i]["features"],
                "pyLabels": tagger.tag(unseen_rows[i]["features"]),
            }
        )
    (OUT / "parity_vectors.json").write_text(json.dumps(parity_rows, ensure_ascii=False), encoding="utf-8")
    tagger.close()
    print(f"Wrote {len(parity_rows)} parity vectors -> {OUT / 'parity_vectors.json'}")
    _ = defaultdict


if __name__ == "__main__":
    main()
