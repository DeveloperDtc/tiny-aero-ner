/**
 * PassengerNER public types & LBA-compatible constants.
 * Uses `as const` (no TS `enum`) for Node 24 native type stripping (`erasableSyntaxOnly`).
 */

export const FieldStatus = {
  accepted: 'accepted',
  review: 'review',
  missing: 'missing',
} as const;
export type Status = (typeof FieldStatus)[keyof typeof FieldStatus];

export const PassengerGender = {
  M: 'M',
  F: 'F',
} as const;
export type GenderCode = (typeof PassengerGender)[keyof typeof PassengerGender];

export const PassengerTypeCode = {
  ADT: 'ADT',
  CHD: 'CHD',
  INF: 'INF',
} as const;
export type PaxTypeCode = (typeof PassengerTypeCode)[keyof typeof PassengerTypeCode];

export const DocumentTypeCode = {
  CCCD: 'CCCD',
  PASSPORT: 'PASSPORT',
} as const;
export type DocTypeCode = (typeof DocumentTypeCode)[keyof typeof DocumentTypeCode];

/** Compact 9-tag BIO label set agreed in Round 2 consensus. */
export const BIO_LABELS = [
  'O',
  'B-NAME',
  'I-NAME',
  'B-DOB',
  'I-DOB',
  'B-DOC',
  'I-DOC',
  'B-TITLE',
  'I-TITLE',
] as const;
export type BioLabel = (typeof BIO_LABELS)[number];

export type FieldSource = 'rule' | 'crf' | 'cccd' | 'derived';

export type ReasonCode =
  | 'ASSIGNMENT_AMBIGUOUS'
  | 'COLUMN_PASTE_REVIEW'
  | 'BARE_P_PASSPORT_AMBIGUOUS'
  | 'AMBIGUOUS_DATE_ORDER'
  | 'TWO_DIGIT_YEAR'
  | 'INCOMPLETE_DOB_YEAR_ONLY'
  | 'INVALID_DOB'
  | 'CCCD_DOB_MISMATCH'
  | 'CCCD_GENDER_MISMATCH'
  | 'CCCD_INFERRED_GENDER'
  | 'CCCD_UNKNOWN_PROVINCE'
  | 'CCCD_LEADING_ZERO_LOST'
  | 'CMND_UNCUED_REVIEW'
  | 'CMND_NO_LONGER_VALID'
  | 'UNCUED_PASSPORT_SHORT'
  | 'PHONE_REJECTED_AS_DOC'
  | 'FLIGHT_NO_REJECTED'
  | 'PAX_TYPE_AGE_MISMATCH'
  | 'CHD_OR_INF_AMBIGUOUS'
  | 'SINGLE_WORD_NAME'
  | 'NAME_ORDER_UNCERTAIN'
  | 'GLUED_TITLE'
  | 'LOW_CONFIDENCE'
  | 'UNASSIGNED_TOKENS_DROPPED'
  | 'DOB_OUT_OF_RANGE'
  | 'DOC_EXPIRED_OR_EXPIRY_CUE'
  | 'DUPLICATE_PASSENGER_HINT';

export type Span = readonly [number, number];

export interface FieldResult<T> {
  readonly status: Status;
  readonly value?: T;
  readonly alternatives?: readonly T[];
  readonly span?: Span;
  readonly source?: FieldSource;
  readonly confidence?: number;
  readonly reasons: readonly ReasonCode[];
}

export interface PassengerData {
  fullName?: string;
  surname?: string;
  givenName?: string;
  gender?: GenderCode;
  type?: PaxTypeCode;
  birthday?: string; // Civil date 'YYYY-MM-DD'
  documentType?: DocTypeCode;
  documentCode?: string;
}

export interface PassengerFields {
  fullName: FieldResult<string>;
  surname: FieldResult<string>;
  givenName: FieldResult<string>;
  gender: FieldResult<GenderCode>;
  type: FieldResult<PaxTypeCode>;
  birthday: FieldResult<string>;
  documentType: FieldResult<DocTypeCode>;
  documentCode: FieldResult<string>;
}

export interface PassengerResult {
  readonly fields: PassengerFields;
  /** Contains ONLY `accepted` fields (never unreviewed candidates). */
  readonly data: PassengerData;
  readonly needsReview: boolean;
  readonly sourceSpan: Span;
  readonly warnings: readonly ReasonCode[];
}

export interface UnassignedSpan {
  readonly text: string;
  readonly span: Span;
  readonly kind: 'phone' | 'flight' | 'pnr' | 'date_non_dob' | 'noise';
}

export interface ParseResult {
  readonly passengers: readonly PassengerResult[];
  readonly unassigned: readonly UnassignedSpan[];
  readonly warnings: readonly ReasonCode[];
  readonly engine: 'hybrid' | 'hybrid+crf' | 'neural';
}

export interface ParseOptions {
  /** Flight departure date (civil 'YYYY-MM-DD'). Used for ADT/CHD/INF age bounds. */
  readonly flightDate?: string;
  /** Current reference date (civil 'YYYY-MM-DD'). Used for INF upper bound (today - 7d). */
  readonly today?: string;
  /** Enable optional int8 linear-chain CRF tagger. Defaults to false until sealed gate passes. */
  readonly useCrf?: boolean;
  /** Internal: disable name lexicons for unseen-name ablation. */
  readonly disableNameLexicon?: boolean;
}

/** LBA App compatible output shape (mirrored without importing app repo). */
export const LBA_Gender = {
  FEMALE: 0,
  MALE: 1,
} as const;
export type LbaGender = (typeof LBA_Gender)[keyof typeof LBA_Gender];

export const LBA_Identify = {
  I: 'I',
  P: 'P',
} as const;
export type LbaIdentify = (typeof LBA_Identify)[keyof typeof LBA_Identify];

export const LBA_PassengerType = {
  ADT: 'ADT',
  CHD: 'CHD',
  INF: 'INF',
} as const;
export type LbaPassengerType = (typeof LBA_PassengerType)[keyof typeof LBA_PassengerType];

export interface QuickInputPassengerInfo {
  fullName?: string;
  surname?: string;
  givenName?: string;
  birthday?: string; // ISO local-noon string in legacy adapter
  gender?: LbaGender;
  type?: LbaPassengerType;
  documentCode?: string;
  documentType?: LbaIdentify;
}

/** Dataset JSONL record schema shared by dev, sealed, synthetic, and ood_llm sets. */
export interface EvalPassengerGold {
  fullName?: string;
  surname?: string;
  givenName?: string;
  gender?: GenderCode;
  type?: PaxTypeCode;
  birthday?: string; // 'YYYY-MM-DD'
  documentType?: DocTypeCode;
  documentCode?: string;
  /** Fields where the ground-truth expects `review` rather than silent `accepted`. */
  reviewFields?: readonly (keyof PassengerData)[];
}

export interface DatasetRecord {
  id: string;
  text: string;
  source: 'real' | 'human' | 'agent' | 'synthetic';
  slice:
    | 'legacy'
    | 'bug_regression'
    | 'punctuation_reorder'
    | 'multiline_single'
    | 'multiline_multi'
    | 'zalo_prose'
    | 'family_age'
    | 'foreign_name'
    | 'typo_partial'
    | 'adversarial'
    | 'gds_excel'
    | 'column_paste';
  templateFamily?: string;
  nameGroup?: string;
  flightDate?: string;
  today?: string;
  passengers: EvalPassengerGold[];
  /** Optional entity spans for CRF training/evaluation. */
  entities?: Array<{
    start: number;
    end: number;
    label: 'NAME' | 'DOB' | 'DOC' | 'TITLE';
    passenger: number;
  }>;
}
