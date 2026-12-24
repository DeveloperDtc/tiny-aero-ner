export type IdDocStatus = 'accepted' | 'review' | 'rejected';

export type IdDocSource = 'qr' | 'mrz-td1' | 'mrz-td3' | 'ocr-text';

export type IdDocType = 'CCCD' | 'PASSPORT';

export type IdDocGender = 'M' | 'F';

export type IdDocPassengerType = 'ADT' | 'CHD' | 'INF';

export type IdDocFieldStatus = 'accepted' | 'review' | 'missing';

export type IdDocReasonCode =
  | 'CMND_NO_LONGER_VALID'
  | 'NO_QR_OR_MRZ_FOUND'
  | 'PRINTED_TEXT_FALLBACK'
  | 'QR_FORMAT_UNKNOWN'
  | 'QR_EXTRA_FIELDS_IGNORED'
  | 'CCCD_UNKNOWN_PROVINCE'
  | 'CCCD_GENDER_MISMATCH'
  | 'CCCD_DOB_MISMATCH'
  | 'MRZ_CHECK_DIGIT_FAILED'
  | 'MRZ_OCR_REPAIRED'
  | 'MRZ_DOC_NUMBER_UNVERIFIED'
  | 'MRZ_NAME_UNVERIFIED_WITH_OCR'
  | 'MRZ_NAME_MISMATCH_OCR'
  | 'MRZ_NAME_MALFORMED'
  | 'MRZ_NAME_TRUNCATED'
  | 'MRZ_SEX_UNVERIFIED'
  | 'MRZ_EXPIRY_INVALID'
  | 'MRZ_INDEFINITE_EXPIRY_UNVERIFIED'
  | 'MRZ_EXPIRED'
  | 'QR_MRZ_MISMATCH'
  | 'MULTIPLE_DOCUMENTS'
  | 'UNSUPPORTED_DOCUMENT_TYPE'
  | 'INVALID_FLIGHT_DATE'
  | 'DOB_INVALID'
  | 'DOB_OUT_OF_RANGE'
  | 'MODEL_NOT_READY'
  | 'PLAY_SERVICES_UNAVAILABLE'
  | 'OCR_READ_FAILED';

export interface IdDocField<T> {
  readonly status: IdDocFieldStatus;
  readonly value?: T;
  readonly reasons: readonly IdDocReasonCode[];
}

export interface IdDocPassengerFields {
  readonly fullName: IdDocField<string>;
  readonly surname: IdDocField<string>;
  readonly givenName: IdDocField<string>;
  readonly gender: IdDocField<IdDocGender>;
  readonly passengerType: IdDocField<IdDocPassengerType>;
  readonly birthday: IdDocField<string>;
  readonly documentType: IdDocField<IdDocType>;
  readonly documentCode: IdDocField<string>;
  readonly nationality: IdDocField<string>;
  readonly issueDate: IdDocField<string>;
  readonly issuePlace: IdDocField<string>;
  readonly expiryDate: IdDocField<string>;
  readonly placeOfOrigin: IdDocField<string>;
}

export interface IdDocPassenger {
  readonly fullName?: string;
  readonly surname?: string;
  readonly givenName?: string;
  /** Original accented name from QR payload when available (display only). */
  readonly originalFullName?: string;
  readonly gender?: IdDocGender;
  readonly passengerType?: IdDocPassengerType;
  /** Timezone-free civil date (`YYYY-MM-DD`). */
  readonly birthday?: string;
  readonly documentType?: IdDocType;
  readonly documentCode?: string;
  /** ISO 3166-1 alpha-3 nationality code (e.g. `'VNM'`). */
  readonly nationality?: string;
  /** ISO 3166-1 alpha-3 issuing country code when read from MRZ. */
  readonly issuingCountry?: string;
  /** Timezone-free civil date (`YYYY-MM-DD`) when read from QR `[6]` or printed card text. */
  readonly issueDate?: string;
  /** Issuing authority (`Nơi cấp`) when read from printed back-side card text. */
  readonly issuePlace?: string;
  /** Timezone-free civil date (`YYYY-MM-DD`) when read from MRZ or printed front card text. */
  readonly expiryDate?: string;
  /** Place of origin (`Quê quán`) when read from printed card text (not stored in QR). */
  readonly placeOfOrigin?: string;
  readonly fields: IdDocPassengerFields;
}

export interface DocumentScanInput {
  readonly qrPayloads?: readonly string[];
  readonly textLines?: readonly string[];
}

export interface ParseIdDocumentOptions {
  /** Flight departure date (`YYYY-MM-DD`) for exact `ADT`/`CHD`/`INF` age bounds. */
  readonly flightDate?: string;
  /** Reference today date (`YYYY-MM-DD`); defaults to UTC today. */
  readonly today?: string;
}

export interface DocumentResult {
  readonly status: IdDocStatus;
  readonly source?: IdDocSource;
  readonly passenger?: IdDocPassenger;
  readonly reasons: readonly IdDocReasonCode[];
  /** Original 0-based input indices preserved by `scanDocuments` and `dedupeIdDocumentResults`. */
  readonly sourceIndices?: readonly number[];
}
