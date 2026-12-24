"""Track B AI-First Models (~98K params):
  - HierSepCNN_CRF (Consensus Winner candidate): Factored CharCNN -> 6-block DW-Sep Dilated CNN -> CRF + TitleAttr + Biaffine32
  - HierBiGRU_CRF (Mandatory ablation baseline): Factored CharCNN -> 2-layer BiGRU -> CRF + TitleAttr + Biaffine32
"""

from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F

from char_factors import (
    BASE_VOCAB_SIZE,
    CASE_VOCAB_SIZE,
    MOD_VOCAB_SIZE,
    NUM_BIO_LABELS,
    PAIR_FEAT_DIM,
    SCRIPT_VOCAB_SIZE,
    TOKEN_META_DIM,
    TONE_VOCAB_SIZE,
)


def build_bio_mask() -> torch.Tensor:
    """Valid transitions [prev, next] for 13-tag BIO (0=O, odd=B-X, even=I-X)."""
    m = torch.ones((NUM_BIO_LABELS, NUM_BIO_LABELS), dtype=torch.bool)
    for j in range(1, NUM_BIO_LABELS):
        if j % 2 == 0:  # I-X cannot follow O or a different type
            m[0, j] = False
            b_of_j = j - 1
            for i in range(1, NUM_BIO_LABELS):
                if i != b_of_j and i != j:
                    m[i, j] = False
    return m


class LinearChainCRF(nn.Module):
    def __init__(self, num_tags: int = NUM_BIO_LABELS) -> None:
        super().__init__()
        self.num_tags = num_tags
        self.transitions = nn.Parameter(torch.empty(num_tags, num_tags))
        self.start_transitions = nn.Parameter(torch.empty(num_tags))
        self.end_transitions = nn.Parameter(torch.empty(num_tags))
        self.register_buffer("valid_mask", build_bio_mask())
        start_valid = torch.ones(num_tags, dtype=torch.bool)
        for j in range(2, num_tags, 2):
            start_valid[j] = False
        self.register_buffer("start_valid", start_valid)
        nn.init.uniform_(self.transitions, -0.1, 0.1)
        nn.init.uniform_(self.start_transitions, -0.1, 0.1)
        nn.init.uniform_(self.end_transitions, -0.1, 0.1)

    def _masked_trans(self) -> tuple[torch.Tensor, torch.Tensor]:
        neg = -1e4
        trans = torch.where(self.valid_mask, self.transitions, torch.full_like(self.transitions, neg))
        starts = torch.where(self.start_valid, self.start_transitions, torch.full_like(self.start_transitions, neg))
        return trans, starts

    def neg_log_likelihood(self, emissions: torch.Tensor, tags: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
        # emissions: [B, T, C], tags: [B, T], mask: [B, T]
        trans, starts = self._masked_trans()
        bsz, seq_len, _ = emissions.shape

        # Partition function (forward algorithm)
        alpha = starts.unsqueeze(0) + emissions[:, 0]  # [B, C]
        for t in range(1, seq_len):
            emit_t = emissions[:, t].unsqueeze(1)  # [B, 1, C]
            scores = alpha.unsqueeze(2) + trans.unsqueeze(0) + emit_t  # [B, C, C]
            next_alpha = torch.logsumexp(scores, dim=1)
            m_t = mask[:, t].unsqueeze(1)
            alpha = torch.where(m_t, next_alpha, alpha)
        log_z = torch.logsumexp(alpha + self.end_transitions.unsqueeze(0), dim=1)

        # Gold score
        gold = starts[tags[:, 0]] + emissions[torch.arange(bsz, device=emissions.device), 0, tags[:, 0]]
        for t in range(1, seq_len):
            m_t = mask[:, t].float()
            step = trans[tags[:, t - 1], tags[:, t]] + emissions[torch.arange(bsz, device=emissions.device), t, tags[:, t]]
            gold = gold + step * m_t
        last_idx = mask.long().sum(dim=1) - 1
        gold = gold + self.end_transitions[tags[torch.arange(bsz, device=emissions.device), last_idx]]

        return (log_z - gold).mean()

    @torch.no_grad()
    def decode(self, emissions: torch.Tensor, mask: torch.Tensor) -> list[list[int]]:
        trans, starts = self._masked_trans()
        bsz, seq_len, _ = emissions.shape
        scores = starts.unsqueeze(0) + emissions[:, 0]
        history: list[torch.Tensor] = []
        for t in range(1, seq_len):
            cand = scores.unsqueeze(2) + trans.unsqueeze(0)  # [B, C, C]
            best_score, best_prev = cand.max(dim=1)
            next_scores = best_score + emissions[:, t]
            m_t = mask[:, t].unsqueeze(1)
            scores = torch.where(m_t, next_scores, scores)
            history.append(best_prev)
        scores = scores + self.end_transitions.unsqueeze(0)
        lengths = mask.long().sum(dim=1).tolist()
        paths: list[list[int]] = []
        for b in range(bsz):
            L = lengths[b]
            best_last = int(scores[b].argmax().item())
            seq = [best_last]
            for t in range(L - 2, -1, -1):
                best_last = int(history[t][b, best_last].item())
                seq.append(best_last)
            seq.reverse()
            paths.append(seq)
        return paths


class FactoredCharTokenEncoder(nn.Module):
    def __init__(self, char_hidden: int = 24, tok_out: int = 48) -> None:
        super().__init__()
        self.emb_base = nn.Embedding(BASE_VOCAB_SIZE, 12, padding_idx=0)
        self.emb_case = nn.Embedding(CASE_VOCAB_SIZE, 4)
        self.emb_mod = nn.Embedding(MOD_VOCAB_SIZE, 4)
        self.emb_tone = nn.Embedding(TONE_VOCAB_SIZE, 4)
        self.emb_script = nn.Embedding(SCRIPT_VOCAB_SIZE, 2)
        c_dim = 12 + 4 + 4 + 4 + 2  # 26
        self.conv3 = nn.Conv1d(c_dim, char_hidden, kernel_size=3, padding=1)
        self.conv5 = nn.Conv1d(c_dim, char_hidden, kernel_size=5, padding=2)
        self.proj = nn.Linear(char_hidden * 4, tok_out)  # (max + mean) * 2 convs = 96 -> 48

    def forward(
        self,
        base: torch.Tensor,
        caze: torch.Tensor,
        mod: torch.Tensor,
        tone: torch.Tensor,
        script: torch.Tensor,
        clen: torch.Tensor,
    ) -> torch.Tensor:
        bsz, seq_t, L = base.shape
        x = torch.cat(
            [self.emb_base(base), self.emb_case(caze), self.emb_mod(mod), self.emb_tone(tone), self.emb_script(script)],
            dim=-1,
        )  # [B, T, L, 26]
        x = x.view(bsz * seq_t, L, -1).transpose(1, 2)  # [B*T, 26, L]
        char_mask = (torch.arange(L, device=base.device).unsqueeze(0) < clen.view(-1, 1)).unsqueeze(1)  # [B*T, 1, L]

        c3 = F.gelu(self.conv3(x))
        c5 = F.gelu(self.conv5(x))

        c3_m = c3.masked_fill(~char_mask, -1e4).max(dim=2).values
        c5_m = c5.masked_fill(~char_mask, -1e4).max(dim=2).values
        denom = char_mask.float().sum(dim=2).clamp(min=1.0)
        c3_avg = (c3 * char_mask.float()).sum(dim=2) / denom
        c5_avg = (c5 * char_mask.float()).sum(dim=2) / denom

        pooled = torch.cat([c3_m, c3_avg, c5_m, c5_avg], dim=-1)  # [B*T, 96]
        return self.proj(pooled).view(bsz, seq_t, -1)


class SepDilatedBlock(nn.Module):
    def __init__(self, dim: int = 64, hidden: int = 96, kernel: int = 5, dilation: int = 1, dropout: float = 0.15) -> None:
        super().__init__()
        self.norm = nn.LayerNorm(dim)
        pad = ((kernel - 1) // 2) * dilation
        self.dw = nn.Conv1d(dim, dim, kernel_size=kernel, padding=pad, dilation=dilation, groups=dim)
        self.pw1 = nn.Linear(dim, hidden)
        self.drop = nn.Dropout(dropout)
        self.pw2 = nn.Linear(hidden, dim)

    def forward(self, x: torch.Tensor, mask: torch.Tensor) -> torch.Tensor:
        # x: [B, T, D]
        h = self.norm(x)
        h = h * mask.unsqueeze(-1).float()
        h = self.dw(h.transpose(1, 2)).transpose(1, 2)
        h = self.drop(F.gelu(self.pw1(h)))
        h = self.pw2(h)
        return x + h


class HierPassengerNER(nn.Module):
    def __init__(
        self,
        arch: str = "sepcnn",
        dim: int = 64,
        block_hidden: int = 96,
        dilations: list[int] | None = None,
        link_dim: int = 32,
        char_hidden: int = 24,
        tok_char_out: int = 48,
        has_doc_type_head: bool = False,
        dropout: float = 0.15,
    ) -> None:
        super().__init__()
        self.arch = arch
        self.dim = dim
        self.block_hidden = block_hidden
        self.dilations = list(dilations) if dilations is not None else [1, 2, 4, 1, 2, 4]
        self.link_dim = link_dim
        self.char_hidden = char_hidden
        self.tok_char_out = tok_char_out
        self.has_doc_type_head = has_doc_type_head

        self.char_enc = FactoredCharTokenEncoder(char_hidden=char_hidden, tok_out=tok_char_out)
        self.in_proj = nn.Linear(tok_char_out + TOKEN_META_DIM, dim)
        self.in_norm = nn.LayerNorm(dim)

        if arch == "sepcnn":
            self.blocks = nn.ModuleList(
                [SepDilatedBlock(dim=dim, hidden=block_hidden, kernel=5, dilation=d, dropout=dropout) for d in self.dilations]
            )
            self.out_norm = nn.LayerNorm(dim)
        elif arch == "bigru":
            self.gru = nn.GRU(dim, 48, num_layers=2, batch_first=True, bidirectional=True, dropout=dropout)
            self.gru_proj = nn.Linear(96, dim)
            self.out_norm = nn.LayerNorm(dim)
        else:
            raise ValueError(f"Unknown arch: {arch}")

        # Head 1: 13-tag BIO + Linear-Chain CRF
        self.bio_head = nn.Linear(dim, NUM_BIO_LABELS)
        self.crf = LinearChainCRF(NUM_BIO_LABELS)

        # Head 2: TITLE span attributes (`gender`: 3, `type`: 4)
        self.title_gender_head = nn.Linear(dim, 3)
        self.title_type_head = nn.Linear(dim, 4)

        # Optional Head 4: DOC span type (`0=UNKNOWN, 1=CCCD, 2=PASSPORT`) — eliminates passport cue regex!
        if has_doc_type_head:
            self.doc_type_head = nn.Linear(dim, 3)

        # Head 3: Biaffine link_dim + 10d pairwise geometry (`attr -> name | NONE`)
        self.attr_mlp = nn.Linear(dim * 3, link_dim)
        self.name_mlp = nn.Linear(dim * 3, link_dim)
        self.biaffine_U = nn.Parameter(torch.empty(link_dim, link_dim))
        self.none_vec = nn.Parameter(torch.empty(link_dim))
        self.pair_w = nn.Linear(PAIR_FEAT_DIM, 1, bias=False)
        nn.init.xavier_uniform_(self.biaffine_U)
        nn.init.uniform_(self.none_vec, -0.1, 0.1)

    def get_config(self) -> dict:
        return {
            "dim": self.dim,
            "blockHidden": self.block_hidden,
            "numBlocks": len(self.dilations),
            "dilations": self.dilations,
            "linkDim": self.link_dim,
            "charHidden": self.char_hidden,
            "tokCharOut": self.tok_char_out,
            "hasDocTypeHead": self.has_doc_type_head,
        }

    def encode(
        self,
        base: torch.Tensor,
        caze: torch.Tensor,
        mod: torch.Tensor,
        tone: torch.Tensor,
        script: torch.Tensor,
        clen: torch.Tensor,
        meta: torch.Tensor,
        mask: torch.Tensor,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        ce = self.char_enc(base, caze, mod, tone, script, clen)
        x = self.in_norm(self.in_proj(torch.cat([ce, meta], dim=-1)))
        if self.arch == "sepcnn":
            for blk in self.blocks:
                x = blk(x, mask)
            h = self.out_norm(x)
        else:
            out, _ = self.gru(x)
            h = self.out_norm(self.gru_proj(out))
        emissions = self.bio_head(h)
        return h, emissions

    def _span_repr(self, h_b: torch.Tensor, s: int, e: int) -> torch.Tensor:
        sl = h_b[s:e]
        return torch.cat([sl[0], sl[-1], sl.mean(dim=0)], dim=-1)

    def compute_aux_losses(
        self, h: torch.Tensor, meta_items: list[dict]
    ) -> tuple[torch.Tensor, torch.Tensor]:
        device = h.device
        attr_loss = torch.tensor(0.0, device=device)
        attr_n = 0
        link_loss = torch.tensor(0.0, device=device)
        link_n = 0

        for b, item in enumerate(meta_items):
            hb = h[b]
            # Head 2: TITLE attributes
            for ta in item["titleAttrs"]:
                pooled = hb[ta["tStart"]:ta["tEnd"]].mean(dim=0)
                lg = self.title_gender_head(pooled).unsqueeze(0)
                lt = self.title_type_head(pooled).unsqueeze(0)
                tg = torch.tensor([ta["gender"]], dtype=torch.long, device=device)
                tt = torch.tensor([ta["type"]], dtype=torch.long, device=device)
                attr_loss = attr_loss + F.cross_entropy(lg, tg) + F.cross_entropy(lt, tt)
                attr_n += 1

            # Head 4: DOC type attributes (`1=CCCD, 2=PASSPORT`)
            if self.has_doc_type_head:
                for da in item.get("docAttrs", []):
                    pooled = hb[da["tStart"]:da["tEnd"]].mean(dim=0)
                    ld = self.doc_type_head(pooled).unsqueeze(0)
                    td = torch.tensor([da["docType"]], dtype=torch.long, device=device)
                    attr_loss = attr_loss + F.cross_entropy(ld, td)
                    attr_n += 1

            # Head 3: Biaffine link (`attr -> name_idx | NONE`)
            n_spans = item["nameSpans"]
            if item["links"]:
                if n_spans:
                    n_reps = torch.stack([self._span_repr(hb, ns["tStart"], ns["tEnd"]) for ns in n_spans], dim=0)
                    n_proj = F.gelu(self.name_mlp(n_reps))  # [N, 32]
                    all_names = torch.cat([n_proj, self.none_vec.unsqueeze(0)], dim=0)  # [N+1, 32]
                else:
                    all_names = self.none_vec.unsqueeze(0)  # [1, 32]

                num_n = len(n_spans)
                for lk in item["links"]:
                    a_rep = self._span_repr(hb, lk["tStart"], lk["tEnd"])
                    a_proj = F.gelu(self.attr_mlp(a_rep))  # [32]
                    # Score against each candidate name + NONE
                    scores = torch.matmul(torch.matmul(a_proj, self.biaffine_U), all_names.transpose(0, 1))  # [N+1]
                    if num_n > 0:
                        pf = torch.from_numpy(lk["pairFeats"]).to(device)  # [N, 10]
                        scores = scores.clone()
                        scores[:num_n] = scores[:num_n] + self.pair_w(pf).squeeze(-1)
                    target = lk["target"] if lk["target"] >= 0 else num_n
                    link_loss = link_loss + F.cross_entropy(scores.unsqueeze(0), torch.tensor([target], dtype=torch.long, device=device))
                    link_n += 1

        if attr_n > 0:
            attr_loss = attr_loss / attr_n
        if link_n > 0:
            link_loss = link_loss / link_n
        return attr_loss, link_loss
