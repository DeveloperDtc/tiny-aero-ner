"""Fast trainer & evaluator for Track B (`HierSepCNN_CRF` & `HierBiGRU_CRF`)."""

from __future__ import annotations

import argparse
import json
import random
import time
from pathlib import Path

import numpy as np
import torch
from torch.utils.data import DataLoader

from char_factors import NEURAL_BIO_LABELS
from dataset import NeuralNerDataset, collate_ner
from model import HierPassengerNER


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def extract_spans(bio_ids: list[int]) -> set[tuple[str, int, int]]:
    spans: set[tuple[str, int, int]] = set()
    i = 0
    n = len(bio_ids)
    while i < n:
        lbl = NEURAL_BIO_LABELS[bio_ids[i]]
        if lbl.startswith("B-"):
            kind = lbl[2:]
            j = i + 1
            while j < n and NEURAL_BIO_LABELS[bio_ids[j]] == f"I-{kind}":
                j += 1
            spans.add((kind, i, j))
            i = j
        else:
            i += 1
    return spans


@torch.no_grad()
def evaluate_loader(model: HierPassengerNER, loader: DataLoader, device: torch.device) -> dict[str, float]:
    model.eval()
    tp_all = fp_all = fn_all = 0
    tp_name = fp_name = fn_name = 0
    tp_doc = fp_doc = fn_doc = 0
    tp_dob = fp_dob = fn_dob = 0
    t_gen_ok = t_type_ok = t_tot = 0
    d_type_ok = d_tot = 0
    lk_ok = lk_tot = 0

    for batch in loader:
        base = batch["base"].to(device)
        caze = batch["caze"].to(device)
        mod = batch["mod"].to(device)
        tone = batch["tone"].to(device)
        script = batch["script"].to(device)
        clen = batch["clen"].to(device)
        meta = batch["meta"].to(device)
        mask = batch["mask"].to(device)

        h, emissions = model.encode(base, caze, mod, tone, script, clen, meta, mask)
        paths = model.crf.decode(emissions, mask)

        for b, item in enumerate(batch["meta_items"]):
            gold_sp = extract_spans(item["bio"].tolist())
            pred_sp = extract_spans(paths[b])
            tp_all += len(gold_sp & pred_sp)
            fp_all += len(pred_sp - gold_sp)
            fn_all += len(gold_sp - pred_sp)

            g_n = {s for s in gold_sp if s[0] == "NAME"}
            p_n = {s for s in pred_sp if s[0] == "NAME"}
            tp_name += len(g_n & p_n)
            fp_name += len(p_n - g_n)
            fn_name += len(g_n - p_n)

            g_dc = {s for s in gold_sp if s[0] == "DOC"}
            p_dc = {s for s in pred_sp if s[0] == "DOC"}
            tp_doc += len(g_dc & p_dc)
            fp_doc += len(p_dc - g_dc)
            fn_doc += len(g_dc - p_dc)

            g_db = {s for s in gold_sp if s[0] == "DOB"}
            p_db = {s for s in pred_sp if s[0] == "DOB"}
            tp_dob += len(g_db & p_db)
            fp_dob += len(p_db - g_db)
            fn_dob += len(g_db - p_db)

            hb = h[b]
            for ta in item["titleAttrs"]:
                pooled = hb[ta["tStart"]:ta["tEnd"]].mean(dim=0)
                if int(model.title_gender_head(pooled).argmax().item()) == ta["gender"]:
                    t_gen_ok += 1
                if int(model.title_type_head(pooled).argmax().item()) == ta["type"]:
                    t_type_ok += 1
                t_tot += 1

            if model.has_doc_type_head:
                for da in item.get("docAttrs", []):
                    pooled = hb[da["tStart"]:da["tEnd"]].mean(dim=0)
                    if int(model.doc_type_head(pooled).argmax().item()) == da["docType"]:
                        d_type_ok += 1
                    d_tot += 1

            n_spans = item["nameSpans"]
            if item["links"]:
                if n_spans:
                    n_reps = torch.stack([model._span_repr(hb, ns["tStart"], ns["tEnd"]) for ns in n_spans], dim=0)
                    n_proj = torch.nn.functional.gelu(model.name_mlp(n_reps))
                    all_names = torch.cat([n_proj, model.none_vec.unsqueeze(0)], dim=0)
                else:
                    all_names = model.none_vec.unsqueeze(0)
                num_n = len(n_spans)
                for lk in item["links"]:
                    a_rep = model._span_repr(hb, lk["tStart"], lk["tEnd"])
                    a_proj = torch.nn.functional.gelu(model.attr_mlp(a_rep))
                    scores = torch.matmul(torch.matmul(a_proj, model.biaffine_U), all_names.transpose(0, 1))
                    if num_n > 0:
                        pf = torch.from_numpy(lk["pairFeats"]).to(device)
                        scores = scores.clone()
                        scores[:num_n] = scores[:num_n] + model.pair_w(pf).squeeze(-1)
                    target = lk["target"] if lk["target"] >= 0 else num_n
                    if int(scores.argmax().item()) == target:
                        lk_ok += 1
                    lk_tot += 1

    def f1(tp: int, fp: int, fn: int) -> float:
        return (2 * tp / (2 * tp + fp + fn) * 100.0) if (2 * tp + fp + fn) > 0 else 100.0

    return {
        "all_f1": f1(tp_all, fp_all, fn_all),
        "name_f1": f1(tp_name, fp_name, fn_name),
        "doc_f1": f1(tp_doc, fp_doc, fn_doc),
        "dob_f1": f1(tp_dob, fp_dob, fn_dob),
        "title_gender_acc": (t_gen_ok / t_tot * 100.0) if t_tot else 100.0,
        "title_type_acc": (t_type_ok / t_tot * 100.0) if t_tot else 100.0,
        "doc_type_acc": (d_type_ok / d_tot * 100.0) if d_tot else 100.0,
        "link_acc": (lk_ok / lk_tot * 100.0) if lk_tot else 100.0,
        "name_fp": fp_name,
        "name_fn": fn_name,
        "doc_fp": fp_doc,
        "doc_fn": fn_doc,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--arch", choices=["sepcnn", "bigru"], default="sepcnn")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--epochs", type=int, default=12)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--lr", type=float, default=3e-3)
    parser.add_argument("--dim", type=int, default=64)
    parser.add_argument("--block-hidden", type=int, default=96)
    parser.add_argument("--dilations", type=str, default="1,2,4,1,2,4")
    parser.add_argument("--link-dim", type=int, default=32)
    parser.add_argument("--char-hidden", type=int, default=24)
    parser.add_argument("--tok-char-out", type=int, default=48)
    parser.add_argument("--doc-type-head", action="store_true")
    parser.add_argument("--device", type=str, default="auto")
    parser.add_argument("--tag", type=str, default="")
    parser.add_argument("--init", type=str, default="", help="Optional checkpoint to fine-tune from")
    parser.add_argument("--save-last", action="store_true", help="Save final epoch instead of best dev score")
    args = parser.parse_args()

    set_seed(args.seed)
    if args.device == "auto":
        device = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
    else:
        device = torch.device(args.device)

    dilations = [int(x) for x in args.dilations.split(",") if x.strip()]
    data_dir = Path("data/neural")
    out_dir = Path("artifacts/neural")
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"Loading datasets... (arch={args.arch}, dim={args.dim}, dils={dilations}, docType={args.doc_type_head}, seed={args.seed}, device={device})")
    t0 = time.time()
    train_ds = NeuralNerDataset(data_dir / "train.jsonl")
    dev_ds = NeuralNerDataset(data_dir / "dev_lno_lto.jsonl")
    print(f"Loaded train={len(train_ds)}, dev={len(dev_ds)} in {time.time() - t0:.1f}s")

    train_loader = DataLoader(train_ds, batch_size=args.batch_size, shuffle=True, collate_fn=collate_ner)
    dev_loader = DataLoader(dev_ds, batch_size=args.batch_size, shuffle=False, collate_fn=collate_ner)

    model = HierPassengerNER(
        arch=args.arch,
        dim=args.dim,
        block_hidden=args.block_hidden,
        dilations=dilations,
        link_dim=args.link_dim,
        char_hidden=args.char_hidden,
        tok_char_out=args.tok_char_out,
        has_doc_type_head=args.doc_type_head,
        dropout=0.15,
    ).to(device)
    if args.init:
        init_ckpt = torch.load(args.init, map_location=device, weights_only=True)
        model.load_state_dict(init_ckpt["state_dict"])
        print(f"Initialized weights from {args.init}")
    n_params = sum(p.numel() for p in model.parameters())
    print(f"Model params: {n_params:,}")

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-2)
    total_steps = args.epochs * len(train_loader)
    warmup = max(1, int(0.05 * total_steps))

    def lr_lambda(step: int) -> float:
        if step < warmup:
            return (step + 1) / warmup
        prog = (step - warmup) / max(1, total_steps - warmup)
        return 0.05 + 0.95 * 0.5 * (1.0 + np.cos(np.pi * prog))

    sched = torch.optim.lr_scheduler.LambdaLR(opt, lr_lambda)
    best_score = -1.0
    stem = f"{args.arch}{('_' + args.tag) if args.tag else ''}_seed{args.seed}"
    best_path = out_dir / f"{stem}.pt"

    for ep in range(1, args.epochs + 1):
        model.train()
        ep_t0 = time.time()
        loss_sum = 0.0
        for batch in train_loader:
            base = batch["base"].to(device)
            caze = batch["caze"].to(device)
            mod = batch["mod"].to(device)
            tone = batch["tone"].to(device)
            script = batch["script"].to(device)
            clen = batch["clen"].to(device)
            meta = batch["meta"].to(device)
            bio = batch["bio"].to(device)
            mask = batch["mask"].to(device)

            opt.zero_grad(set_to_none=True)
            h, emissions = model.encode(base, caze, mod, tone, script, clen, meta, mask)
            l_crf = model.crf.neg_log_likelihood(emissions, bio, mask)
            l_attr, l_link = model.compute_aux_losses(h, batch["meta_items"])
            loss = l_crf + 0.3 * l_attr + 0.5 * l_link
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            loss_sum += float(loss.item())

        metrics = evaluate_loader(model, dev_loader, device)
        dt = time.time() - ep_t0
        score = (
            metrics["all_f1"] * 0.35
            + metrics["name_f1"] * 0.25
            + metrics["doc_f1"] * 0.20
            + metrics["dob_f1"] * 0.05
            + metrics["link_acc"] * 0.15
        )
        print(
            f"EP {ep:02d}/{args.epochs} ({dt:4.1f}s) | loss={loss_sum/len(train_loader):.3f} | "
            f"ALL_F1={metrics['all_f1']:.2f}% NAME_F1={metrics['name_f1']:.2f}% "
            f"DOC_F1={metrics['doc_f1']:.2f}% DOB_F1={metrics['dob_f1']:.2f}% | "
            f"T_GEN={metrics['title_gender_acc']:.1f}% T_TYP={metrics['title_type_acc']:.1f}% "
            f"D_TYP={metrics['doc_type_acc']:.1f}% LINK={metrics['link_acc']:.1f}%"
        )
        if args.save_last or score > best_score:
            best_score = score
            torch.save({"arch": args.arch, "config": model.get_config(), "state_dict": model.state_dict(), "dev_metrics": metrics}, best_path)

    # Final evaluation on all unseen splits using best checkpoint
    ckpt = torch.load(best_path, map_location=device, weights_only=True)
    model.load_state_dict(ckpt["state_dict"])
    results = {"arch": args.arch, "config": model.get_config(), "seed": args.seed, "params": n_params, "splits": {}}
    for split in ["test_lno", "test_lto", "test_lno_lto", "quarantine"]:
        ds = NeuralNerDataset(data_dir / f"{split}.jsonl")
        ld = DataLoader(ds, batch_size=args.batch_size, shuffle=False, collate_fn=collate_ner)
        m = evaluate_loader(model, ld, device)
        results["splits"][split] = m
        print(
            f"EVAL {split:12s} | ALL_F1={m['all_f1']:.2f}% | NAME_F1={m['name_f1']:.2f}% "
            f"(FP={m['name_fp']}, FN={m['name_fn']}) | T_GEN={m['title_gender_acc']:.1f}% "
            f"T_TYP={m['title_type_acc']:.1f}% D_TYP={m['doc_type_acc']:.1f}% LINK={m['link_acc']:.1f}%"
        )
    (out_dir / f"{stem}_metrics.json").write_text(json.dumps(results, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
