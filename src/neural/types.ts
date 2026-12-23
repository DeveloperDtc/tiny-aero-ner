/**
 * Shared constants for Track B AI-first Hierarchical SepCNN-CRF (`HierSepCNN_CRF`).
 * Zero TS enums (`erasableSyntaxOnly` safe for Node 24 & Hermes).
 */

export const NEURAL_BIO_LABELS = [
  'O',
  'B-NAME',
  'I-NAME',
  'B-CONTACT_NAME',
  'I-CONTACT_NAME',
  'B-TITLE',
  'I-TITLE',
  'B-DOB',
  'I-DOB',
  'B-DOC',
  'I-DOC',
  'B-DATE_OTHER',
  'I-DATE_OTHER',
] as const;

export type NeuralBioLabel = (typeof NEURAL_BIO_LABELS)[number];
export const NUM_BIO_LABELS = NEURAL_BIO_LABELS.length; // 13

export const TITLE_GENDER_LABELS = ['none', 'M', 'F'] as const;
export const TITLE_TYPE_LABELS = ['none', 'ADT', 'CHD', 'INF'] as const;

export const MAX_CHARS_PER_TOKEN = 16; // 12 leading + 4 trailing (preserves glued MR/MS suffixes!)
export const BASE_VOCAB_SIZE = 48; // PAD=0, a-z=1..26, 0-9=27..36, punct/ws/special=37..47
export const CASE_VOCAB_SIZE = 3; // none=0, lower=1, upper=2
export const MOD_VOCAB_SIZE = 5; // none=0, breve(ă)=1, circumflex(âêô)=2, horn(ơư)=3, stroke(đ)=4
export const TONE_VOCAB_SIZE = 6; // none=0, grave=1, acute=2, hook=3, tilde=4, dot=5
export const SCRIPT_VOCAB_SIZE = 3; // other/ascii=0, vn_latin=1, latin_ext=2
export const TOKEN_META_DIM = 16;
export const PAIR_FEAT_DIM = 10;

export const ATTR_KIND_ID = {
  TITLE: 0,
  DOB: 1,
  DOC: 2,
} as const;
export type LinkAttrKind = keyof typeof ATTR_KIND_ID;
