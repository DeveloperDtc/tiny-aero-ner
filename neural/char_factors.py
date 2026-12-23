"""Exact Python mirror of `src/neural/char-factors.ts` (O(1) static lookup table)."""

from __future__ import annotations

import math

MAX_CHARS_PER_TOKEN = 16
BASE_VOCAB_SIZE = 48
CASE_VOCAB_SIZE = 3
MOD_VOCAB_SIZE = 5
TONE_VOCAB_SIZE = 6
SCRIPT_VOCAB_SIZE = 3
TOKEN_META_DIM = 16
PAIR_FEAT_DIM = 10
NUM_BIO_LABELS = 13

NEURAL_BIO_LABELS = [
    "O",
    "B-NAME",
    "I-NAME",
    "B-CONTACT_NAME",
    "I-CONTACT_NAME",
    "B-TITLE",
    "I-TITLE",
    "B-DOB",
    "I-DOB",
    "B-DOC",
    "I-DOC",
    "B-DATE_OTHER",
    "I-DATE_OTHER",
]

_CHAR_TABLE: dict[int, tuple[int, int, int, int, int]] = {}


def _reg(ch: str, base: int, caze: int, mod: int, tone: int, script: int) -> None:
    _CHAR_TABLE[ord(ch)] = (base, caze, mod, tone, script)


for _i in range(26):
    _reg(chr(97 + _i), 1 + _i, 1, 0, 0, 0)
    _reg(chr(65 + _i), 1 + _i, 2, 0, 0, 0)

for _i in range(10):
    _reg(chr(48 + _i), 27 + _i, 0, 0, 0, 0)

for _ch, _id in [
    ("/", 37), ("-", 38), ("'", 39), ("’", 39), (":", 40), (",", 41),
    (".", 42), ("|", 43), ("\t", 44), ("\n", 45), ("(", 46), (")", 46),
    ("@", 47),
]:
    _reg(_ch, _id, 0, 0, 0, 0)

for _chars, _base, _mod in [
    ("aàáảãạ", 1, 0), ("ăằắẳẵặ", 1, 1), ("âầấẩẫậ", 1, 2),
    ("eèéẻẽẹ", 5, 0), ("êềếểễệ", 5, 2),
    ("iìíỉĩị", 9, 0),
    ("oòóỏõọ", 15, 0), ("ôồốổỗộ", 15, 2), ("ơờớởỡợ", 15, 3),
    ("uùúủũụ", 21, 0), ("ưừứửữự", 21, 3),
    ("yỳýỷỹỵ", 25, 0),
]:
    for _tone, _lo in enumerate(_chars):
        if _mod == 0 and _tone == 0:
            continue
        _reg(_lo, _base, 1, _mod, _tone, 1)
        _reg(_lo.upper(), _base, 2, _mod, _tone, 1)

_reg("đ", 4, 1, 4, 0, 1)
_reg("Đ", 4, 2, 4, 0, 1)

for _lo, _base in [
    ("ä", 1), ("ë", 5), ("ï", 9), ("ö", 15), ("ü", 21),
    ("å", 1), ("æ", 1), ("ç", 3), ("ñ", 14), ("ø", 15),
    ("ł", 12), ("ß", 19), ("š", 19), ("ž", 26), ("č", 3),
]:
    _reg(_lo, _base, 1, 0, 0, 2)
    _hi = _lo.upper()
    if len(_hi) == 1:
        _reg(_hi, _base, 2, 0, 0, 2)

_UNKNOWN = (47, 0, 0, 0, 0)

_KIND_IDX = {"word": 0, "digits": 1, "alnum": 2, "punct": 3, "tab": 4, "nl": 5, "blank_nl": 6}
_CASE_IDX = {"none": 0, "lower": 1, "upper": 2, "title": 3, "mixed": 4}


def encode_token_chars(clean: str) -> tuple[list[int], list[int], list[int], list[int], list[int], int]:
    base = [0] * MAX_CHARS_PER_TOKEN
    caze = [0] * MAX_CHARS_PER_TOKEN
    mod = [0] * MAX_CHARS_PER_TOKEN
    tone = [0] * MAX_CHARS_PER_TOKEN
    script = [0] * MAX_CHARS_PER_TOKEN
    n = len(clean)
    if n <= MAX_CHARS_PER_TOKEN:
        length = n
        for i, ch in enumerate(clean):
            b, c, m, t, s = _CHAR_TABLE.get(ord(ch), _UNKNOWN)
            base[i], caze[i], mod[i], tone[i], script[i] = b, c, m, t, s
    else:
        length = MAX_CHARS_PER_TOKEN
        for i in range(12):
            b, c, m, t, s = _CHAR_TABLE.get(ord(clean[i]), _UNKNOWN)
            base[i], caze[i], mod[i], tone[i], script[i] = b, c, m, t, s
        for i in range(4):
            b, c, m, t, s = _CHAR_TABLE.get(ord(clean[n - 4 + i]), _UNKNOWN)
            idx = 12 + i
            base[idx], caze[idx], mod[idx], tone[idx], script[idx] = b, c, m, t, s
    return base, caze, mod, tone, script, length


def encode_token_meta(tok: dict) -> list[float]:
    out = [0.0] * TOKEN_META_DIM
    out[_KIND_IDX[tok["kind"]]] = 1.0
    out[7 + _CASE_IDX[tok["casing"]]] = 1.0
    clean = tok["clean"]
    n = len(clean)
    out[12] = min(1.5, math.log1p(n) / 3.0)
    digits = sum(1 for ch in clean if "0" <= ch <= "9")
    out[13] = (digits / n) if n > 0 else 0.0
    out[14] = 1.0 if tok["spaceBefore"] else 0.0
    out[15] = 1.0 if tok["spaceAfter"] else 0.0
    return out


def compute_pair_features(
    attr_line: int,
    attr_tok_start: int,
    attr_tab_col: int,
    attr_ordinal: int,
    attr_kind: int,
    name_line: int,
    name_tok_start: int,
    name_tab_col: int,
    name_ordinal: int,
    has_blank_between: bool,
) -> list[float]:
    d_line = attr_line - name_line
    d_tok = attr_tok_start - name_tok_start
    return [
        1.0 if d_line == 0 else 0.0,
        max(-1.0, min(1.0, d_line / 8.0)),
        max(-1.0, min(1.0, d_tok / 16.0)),
        1.0 if attr_tab_col == name_tab_col else 0.0,
        1.0 if attr_ordinal == name_ordinal else 0.0,
        1.0 if d_tok < 0 else 0.0,
        1.0 if attr_kind == 0 else 0.0,
        1.0 if attr_kind == 1 else 0.0,
        1.0 if attr_kind == 2 else 0.0,
        1.0 if has_blank_between else 0.0,
    ]
