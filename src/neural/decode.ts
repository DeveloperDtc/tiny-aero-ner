/**
 * Track B AI-First Entry Point (`parsePassengersNeural`).
 * Zero surname/stopword/title dictionaries, zero `name.ts`/`title.ts`/`table.ts` rules!
 * Runs `HierSepCNN_CRF` (pure-TS INT8 unpacked once) + deterministic date/CCCD/age validators.
 */

import { tokenize } from '../tokenize.ts';
import type {
  DocTypeCode,
  FieldResult,
  GenderCode,
  ParseOptions,
  ParseResult,
  PassengerData,
  PassengerFields,
  PassengerResult,
  PaxTypeCode,
  ReasonCode,
  Span,
  UnassignedSpan,
} from '../types.ts';
import { inferPaxTypeFromDob } from '../validate.ts';
import { loadNeuralModel, runNeuralModel } from './model.ts';
import type { LoadedNeuralModel } from './model.ts';
import { parseNeuralDateSpan, parseNeuralDocSpan, parseNeuralNameSpan } from './parse-fields.ts';
import { TITLE_GENDER_LABELS, TITLE_TYPE_LABELS } from './types.ts';
import { NEURAL_WEIGHTS_BASE64 } from './weights.generated.ts';

let cachedNeural: LoadedNeuralModel | null = null;
function getNeuralModel(): LoadedNeuralModel {
  if (!cachedNeural) cachedNeural = loadNeuralModel(NEURAL_WEIGHTS_BASE64);
  return cachedNeural;
}

const TAU_BIO_ACCEPT = 0.72;
const TAU_TITLE_ATTR = 0.80; // Consensus safety clamp: never hallucinate gender for Bé/INF
const TAU_LINK_ACCEPT = 0.60;

function missingField<T>(): FieldResult<T> {
  return { status: 'missing', reasons: [] };
}

function getDefaultTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function parsePassengersNeural(rawInput: string, opts: ParseOptions = {}): ParseResult {
  const todayIso = opts.today ?? getDefaultTodayIso();
  const flightDateIso = opts.flightDate ?? todayIso;
  if (!rawInput || !rawInput.trim()) {
    return { passengers: [], unassigned: [], warnings: [], engine: 'hybrid' };
  }

  const doc = tokenize(rawInput);
  const { tokens, norm } = doc;
  const model = getNeuralModel();
  const pred = runNeuralModel(model, tokens);

  const nameSpans = pred.spans.filter(s => s.label === 'NAME');
  const titleSpans = pred.spans.filter(s => s.label === 'TITLE');
  const unassigned: UnassignedSpan[] = [];
  const warnings = new Set<ReasonCode>();

  for (const sp of pred.spans) {
    if (sp.label === 'DATE_OTHER') {
      const rSpan: Span = [tokens[sp.tStart].start, tokens[sp.tEnd - 1].end];
      unassigned.push({ text: norm.raw.slice(rSpan[0], rSpan[1]), span: rSpan, kind: 'date_non_dob' });
    } else if (sp.label === 'CONTACT_NAME') {
      const rSpan: Span = [tokens[sp.tStart].start, tokens[sp.tEnd - 1].end];
      unassigned.push({ text: norm.raw.slice(rSpan[0], rSpan[1]), span: rSpan, kind: 'noise' });
    }
  }

  // Detect stacked column paste geometrically (all NAME lines strictly separated from DOB/DOC lines)
  const dobSpans = pred.spans.filter(s => s.label === 'DOB');
  const docSpans = pred.spans.filter(s => s.label === 'DOC');
  let isColumnPaste = false;
  if (nameSpans.length >= 2 && new Set(nameSpans.map(n => tokens[n.tStart].lineIdx)).size === nameSpans.length) {
    const nMin = Math.min(...nameSpans.map(n => tokens[n.tStart].lineIdx));
    const nMax = Math.max(...nameSpans.map(n => tokens[n.tStart].lineIdx));
    const checkBlk = (arr: typeof dobSpans) =>
      arr.length >= 2 &&
      new Set(arr.map(x => tokens[x.tStart].lineIdx)).size === arr.length &&
      (Math.max(...arr.map(x => tokens[x.tStart].lineIdx)) < nMin || Math.min(...arr.map(x => tokens[x.tStart].lineIdx)) > nMax);
    if (checkBlk(dobSpans) || checkBlk(docSpans)) {
      isColumnPaste = true;
      warnings.add('COLUMN_PASTE_REVIEW');
    }
  }

  // Resolve 1-to-1 best attribute links per passenger
  const paxDrafts = nameSpans.map(ns => ({
    nameSpan: ns,
    titles: [] as Array<{ span: typeof ns; conf: number; attrIdx: number; linkConf: number }>,
    dob: null as null | { span: typeof ns; linkConf: number },
    doc: null as null | { span: typeof ns; linkConf: number },
  }));

  for (const lk of pred.links) {
    if (lk.targetNameIdx < 0 || lk.targetNameIdx >= paxDrafts.length) continue;
    const d = paxDrafts[lk.targetNameIdx];
    if (lk.attrKind === 0) {
      const attrIdx = titleSpans.findIndex(ts => ts.tStart === lk.attrSpan.tStart);
      if (attrIdx >= 0) d.titles.push({ span: lk.attrSpan, conf: lk.attrSpan.confidence, attrIdx, linkConf: lk.conf });
    } else if (lk.attrKind === 1) {
      if (!d.dob || lk.conf > d.dob.linkConf) d.dob = { span: lk.attrSpan, linkConf: lk.conf };
    } else if (lk.attrKind === 2) {
      if (!d.doc || lk.conf > d.doc.linkConf) d.doc = { span: lk.attrSpan, linkConf: lk.conf };
    }
  }

  const passengers: PassengerResult[] = paxDrafts.map(d => {
    const fields: PassengerFields = {
      fullName: missingField<string>(),
      surname: missingField<string>(),
      givenName: missingField<string>(),
      gender: missingField<GenderCode>(),
      type: missingField<PaxTypeCode>(),
      birthday: missingField<string>(),
      documentType: missingField<DocTypeCode>(),
      documentCode: missingField<string>(),
    };

    const rawSpan = (sp: { tStart: number; tEnd: number }): Span => [
      tokens[sp.tStart].start,
      tokens[sp.tEnd - 1].end,
    ];
    let minO = rawSpan(d.nameSpan)[0];
    let maxO = rawSpan(d.nameSpan)[1];
    const expand = (sp: Span) => {
      if (sp[0] < minO) minO = sp[0];
      if (sp[1] > maxO) maxO = sp[1];
    };

    // 1. Name
    const nsRaw = rawSpan(d.nameSpan);
    const parsedName = parseNeuralNameSpan(norm.raw.slice(nsRaw[0], nsRaw[1]));
    const nReasons: ReasonCode[] = [...parsedName.reasons];
    if (d.nameSpan.confidence < TAU_BIO_ACCEPT) nReasons.push('LOW_CONFIDENCE');
    if (isColumnPaste) nReasons.push('COLUMN_PASTE_REVIEW');
    const nStatus = nReasons.length > 0 ? 'review' : 'accepted';
    if (parsedName.fullName) {
      fields.fullName = { status: nStatus, value: parsedName.fullName, source: 'crf', confidence: d.nameSpan.confidence, span: nsRaw, reasons: nReasons };
      if (parsedName.surname) fields.surname = { status: nStatus, value: parsedName.surname, source: 'crf', confidence: d.nameSpan.confidence, span: nsRaw, reasons: nReasons };
      if (parsedName.givenName) fields.givenName = { status: nStatus, value: parsedName.givenName, source: 'crf', confidence: d.nameSpan.confidence, span: nsRaw, reasons: nReasons };
    }

    // 2. DOB
    let resolvedDob: string | undefined;
    if (d.dob) {
      const dsRaw = rawSpan(d.dob.span);
      expand(dsRaw);
      const pd = parseNeuralDateSpan(norm.raw.slice(dsRaw[0], dsRaw[1]), todayIso);
      const dReasons: ReasonCode[] = [...pd.reasons];
      if (d.dob.span.confidence < TAU_BIO_ACCEPT || d.dob.linkConf < TAU_LINK_ACCEPT) dReasons.push('LOW_CONFIDENCE');
      if (isColumnPaste) dReasons.push('COLUMN_PASTE_REVIEW');
      if (pd.iso) {
        resolvedDob = pd.iso;
        fields.birthday = {
          status: dReasons.length > 0 ? 'review' : 'accepted',
          value: pd.iso,
          source: 'crf',
          confidence: Math.min(d.dob.span.confidence, d.dob.linkConf),
          span: dsRaw,
          reasons: dReasons,
        };
      } else {
        fields.birthday = { status: 'missing', reasons: dReasons };
      }
    }

    // 3. TITLE attrs (Head 2 with TAU_TITLE_ATTR safety clamp)
    let titleGender: GenderCode | undefined;
    let titleGenderConf = 0;
    let titleGenderSpan: Span | undefined;
    let titleType: PaxTypeCode | undefined;
    let titleTypeConf = 0;
    let titleTypeSpan: Span | undefined;
    for (const ts of d.titles) {
      const tsRaw = rawSpan(ts.span);
      expand(tsRaw);
      const attr = pred.titleAttrs[ts.attrIdx];
      if (attr.gender > 0 && attr.genderConf >= TAU_TITLE_ATTR && !titleGender) {
        titleGender = TITLE_GENDER_LABELS[attr.gender] as GenderCode;
        titleGenderConf = Math.min(attr.genderConf, ts.linkConf);
        titleGenderSpan = tsRaw;
      }
      if (attr.type > 0 && attr.typeConf >= TAU_TITLE_ATTR && !titleType) {
        titleType = TITLE_TYPE_LABELS[attr.type] as PaxTypeCode;
        titleTypeConf = Math.min(attr.typeConf, ts.linkConf);
        titleTypeSpan = tsRaw;
      }
    }

    // 4. Document + CCCD cross-checks
    let cccdGender: GenderCode | undefined;
    let cccdYear: number | undefined;
    let docRawSpan: Span | undefined;
    if (d.doc) {
      const dr = rawSpan(d.doc.span);
      docRawSpan = dr;
      expand(dr);
      const pdoc = parseNeuralDocSpan(norm.raw.slice(dr[0], dr[1]));
      if (pdoc.docType && pdoc.docCode) {
        cccdGender = pdoc.cccdGender;
        cccdYear = pdoc.cccdBirthYear;
        const docReasons: ReasonCode[] = [...pdoc.reasons];
        if (d.doc.span.confidence < TAU_BIO_ACCEPT || d.doc.linkConf < TAU_LINK_ACCEPT) docReasons.push('LOW_CONFIDENCE');
        if (isColumnPaste) docReasons.push('COLUMN_PASTE_REVIEW');
        if (pdoc.docType === 'CCCD' && cccdYear && resolvedDob && Number(resolvedDob.slice(0, 4)) !== cccdYear) {
          docReasons.push('CCCD_DOB_MISMATCH');
          if (fields.birthday.status !== 'missing') {
            fields.birthday = {
              ...fields.birthday,
              status: 'review',
              reasons: [...new Set([...fields.birthday.reasons, 'CCCD_DOB_MISMATCH' as ReasonCode])],
            };
          }
        }
        if (pdoc.docType === 'CCCD' && cccdGender && titleGender && titleGender !== cccdGender) {
          docReasons.push('CCCD_GENDER_MISMATCH');
        }
        const docSt = docReasons.length > 0 ? 'review' : 'accepted';
        const conf = Math.min(d.doc.span.confidence, d.doc.linkConf);
        fields.documentType = { status: docSt, value: pdoc.docType, source: 'crf', confidence: conf, span: dr, reasons: docReasons };
        fields.documentCode = {
          status: docSt,
          value: pdoc.docCode,
          ...(pdoc.alternatives ? { alternatives: pdoc.alternatives } : {}),
          source: 'crf',
          confidence: conf,
          span: dr,
          reasons: docReasons,
        };
      }
    }

    if (titleGender) {
      const gReasons: ReasonCode[] = [];
      if (isColumnPaste) gReasons.push('COLUMN_PASTE_REVIEW');
      if (titleGenderConf < TAU_LINK_ACCEPT) gReasons.push('LOW_CONFIDENCE');
      if (cccdGender && cccdGender !== titleGender) gReasons.push('CCCD_GENDER_MISMATCH');
      fields.gender = {
        status: gReasons.length > 0 ? 'review' : 'accepted',
        value: titleGender,
        source: 'crf',
        confidence: titleGenderConf,
        span: titleGenderSpan,
        reasons: gReasons,
      };
    } else if (cccdGender) {
      fields.gender = { status: 'review', value: cccdGender, source: 'cccd', confidence: 0.7, span: docRawSpan, reasons: ['CCCD_INFERRED_GENDER'] };
    }

    // Hard LBA age bounds (DOB always overrides title type)
    const ageType = resolvedDob ? inferPaxTypeFromDob(resolvedDob, flightDateIso, todayIso) : null;
    if (ageType === 'OUT_OF_RANGE') {
      if (fields.birthday.status !== 'missing') {
        fields.birthday = { ...fields.birthday, status: 'review', reasons: [...new Set([...fields.birthday.reasons, 'DOB_OUT_OF_RANGE' as ReasonCode])] };
      }
      if (titleType) fields.type = { status: 'review', value: titleType, source: 'crf', confidence: 0.55, span: titleTypeSpan, reasons: ['DOB_OUT_OF_RANGE'] };
    } else if (ageType) {
      const tReasons: ReasonCode[] = [];
      if (isColumnPaste) tReasons.push('COLUMN_PASTE_REVIEW');
      if (fields.birthday.status === 'review') tReasons.push(...fields.birthday.reasons);
      fields.type = {
        status: tReasons.length > 0 ? 'review' : 'accepted',
        value: ageType,
        source: 'derived',
        confidence: tReasons.length > 0 ? 0.65 : 0.98,
        span: titleTypeSpan ?? fields.birthday.span,
        reasons: [...new Set(tReasons)],
      };
    } else if (titleType) {
      const tReasons: ReasonCode[] = [];
      if (isColumnPaste) tReasons.push('COLUMN_PASTE_REVIEW');
      if (titleTypeConf < TAU_LINK_ACCEPT) tReasons.push('LOW_CONFIDENCE');
      fields.type = { status: tReasons.length > 0 ? 'review' : 'accepted', value: titleType, source: 'crf', confidence: titleTypeConf, span: titleTypeSpan, reasons: tReasons };
    }

    const data: PassengerData = {};
    const paxWarnings = new Set<ReasonCode>();
    let needsReview = false;
    for (const k of Object.keys(fields) as (keyof PassengerFields)[]) {
      const f = fields[k];
      for (const r of f.reasons) { paxWarnings.add(r); warnings.add(r); }
      if (f.status === 'review') needsReview = true;
      else if (f.status === 'accepted' && f.value !== undefined) {
        (data as Record<string, unknown>)[k] = f.value;
      }
    }
    return {
      fields,
      data,
      needsReview,
      sourceSpan: [minO, maxO],
      warnings: [...paxWarnings],
    };
  });

  return {
    passengers,
    unassigned,
    warnings: [...warnings],
    engine: 'hybrid+crf',
  };
}
