import type { DDInterInteraction } from "../models/ddinterInteraction.js";
import {
  NOT_ESTABLISHED,
  type CategoryAnswer,
  type DailyMedRecord,
  type EvidenceCategory,
  type EvidenceRef,
  type EvidenceUnit,
} from "./evidenceCategoryTypes.js";

export function cleanClinicalText(value: string): string {
  return value
    // SPL section headers are sometimes repeated at the start of flattened text.
    .replace(/^\s*\d+(?:\.\d+)?\s+[A-Z][A-Z\s&/-]{2,}:\s*/i, "")
    .replace(/\[\s*see\b[^\]]*\]/gi, " ")
    .replace(/\[\s*see\s*,?\s*and\s*\]/gi, " ")
    .replace(/\[\s*\]/g, " ")
    .replace(/\[seeand\]/gi, " ")
    .replace(/\s*\[?\s*see\.?$/i, " ")
    // Some SPL inline XML nodes are adjacent without whitespace; restore the
    // most common clinical word boundaries before selecting a sentence.
    .replace(/\bPotentiates(?=anticoagulant)/gi, "Potentiates ")
    .replace(/\bCoadministration(?=(?:increas|decreas|potentiat))/gi, "Coadministration ")
    .replace(/\b(increas\w*|decreas\w*|elevat\w*|reduc\w*)(?=prothrombin|concentration|exposure|risk)/gi, "$1 ")
    .replace(/\bprothrombin(?=time)/gi, "prothrombin ")
    .replace(/\btime(?=by\s+\d)/gi, "time ")
    .replace(/\b(result|results|lead|leads|cause|causes)(?=in|to)/gi, "$1 ")
    .replace(/in(?=(?:serious|fatal))/gi, "in ")
    .replace(/\b(serious|fatal|increased|decreased|elevated|reduced)(?=[a-z]{4,})/gi, "$1 ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\bHMGCo A\b/gi, "HMG-CoA")
    .replace(/,([A-Za-z])/g, ", $1")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^\s*(?:\d+[.)]|[•·▪])\s*/, "")
    .trim();
}

/** Split flattened label text at sentence, paragraph, bullet, and table-row cues. */
export function segmentClinicalStatements(
  rawText: string,
  _sectionTitle: string,
): Array<{ text: string; context?: string }> {
  const protectedText = rawText
    .replace(/(\d+)\.(\d+)/g, "$1___DECIMAL___$2")
    .replace(/\b(e\.g\.)/gi, "eg___ABBR___")
    .replace(/\b(i\.e\.)/gi, "ie___ABBR___")
    .replace(/\b(vs\.)/gi, "vs___ABBR___")
    .replace(/\b(approx\.)/gi, "approx___ABBR___");

  const blocks = protectedText
    .replace(/\s+(?=(?:Clinical Impact:|Intervention:|Examples:|Table\s+\d+:))/gi, "\n")
    .replace(/\s+(?=(?:Patients taking|For patients taking|Concomitant use|Coadministration with)\b)/gi, "\n")
    .replace(/(?<=daily|once daily|per day)\s+(?=[A-Z][a-z]+\s+(?:Do not exceed|Avoid|Contraindicated|Reduce|Limit)\b)/gi, "\n")
    .split(/(?:[\r\n]+|\s*[•·▪]\s*)/);

  const statements: Array<{ text: string; context?: string }> = [];
  let context: string | undefined;
  for (const block of blocks) {
    const sentences = block.trim().split(/(?<=[.!?])\s*(?=[A-Z0-9])/);
    for (const rawSentence of sentences) {
      const restored = rawSentence
        .replace(/___DECIMAL___/g, ".")
        .replace(/___ABBR___/g, ".");
      const text = cleanClinicalText(restored);
      if (!text) continue;

      if (/^(?:Patients taking|For patients taking|Concomitant use|Coadministration with)\b/i.test(text) && text.length <= 180) {
        context = text;
      }

      // A context-only table heading is retained for the next recommendation row.
      if (text.length >= 10 && /[a-z]/i.test(text)) {
        statements.push({ text, context });
      }
    }
  }
  return statements;
}

function normalizeDrugName(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\b(?:hydrochloride|sodium|potassium|calcium|fumarate|maleate|succinate|tartrate|mesylate|hcl)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function textMentionsDrug(text: string, drugName: string): boolean {
  const name = normalizeDrugName(drugName);
  if (!text || !name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "i").test(normalizeDrugName(text));
}

export function isTableDump(text: string): boolean {
  return /\b(?:Interacting Agents Prescribing Recommendations|Geometric Mean Ratio|No Effect\s*=\s*1|Coadministered Drug or Grapefruit Juice)\b/i.test(text) ||
    (text.length > 900 && (text.match(/\b(?:Clinical Impact|Intervention|Examples):/gi) ?? []).length > 1);
}

export function extractEvidenceUnits(
  dailyEvidence: DailyMedRecord[],
  drugAName: string,
  drugBName: string,
): { directUnits: EvidenceUnit[]; allUnits: EvidenceUnit[] } {
  const allUnits: EvidenceUnit[] = [];
  const directUnits: EvidenceUnit[] = [];

  for (const record of dailyEvidence) {
    const ownIsA = textMentionsDrug(record.ingredientName, drugAName);
    const ownIsB = textMentionsDrug(record.ingredientName, drugBName);
    if (!ownIsA && !ownIsB) continue;
    const ownDrug = ownIsA ? drugAName : drugBName;
    const otherDrug = ownIsA ? drugBName : drugAName;
    const sourceName = record.source?.sourceName ?? "DailyMed";
    const sourceVersion = record.publishedDate ? `SPL ${record.publishedDate}` : record.labelTitle;
    const sourceUrl = record.source?.sourceUrl ?? `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${record.setId}`;

    for (const section of record.sections) {
      const sectionNamesOther = textMentionsDrug(section.title, otherDrug);
      for (const statement of segmentClinicalStatements(section.text, section.title)) {
        const namesOther = textMentionsDrug(statement.text, otherDrug) ||
          Boolean(statement.context && textMentionsDrug(statement.context, otherDrug)) ||
          sectionNamesOther;
        const unit: EvidenceUnit = {
          sourceName,
          sourceVersion,
          sourceUrl,
          sourceSection: section.title,
          text: statement.text,
          context: statement.context,
          mentionsOtherDrug: namesOther,
          mentionsOwnDrug: textMentionsDrug(statement.text, ownDrug) || sectionNamesOther,
        };
        allUnits.push(unit);
        if (namesOther) directUnits.push(unit);
      }
    }
  }

  return { directUnits, allUnits };
}

const CATEGORY_PATTERNS: Record<Exclude<EvidenceCategory, "interaction" | "severity">, RegExp> = {
  main_effect: /\b(?:risk of|leads? to|causes?|results? in|potentiat\w*|contraindicat\w*|increas\w*\s+[\w-]+(?:\s+[\w-]+){0,8}\s+risk|decreas\w*\s+[\w-]+(?:\s+[\w-]+){0,8}\s+risk)\b/i,
  mechanism: /\b(?:inhibit\w*\s+(?:the\s+)?(?:CYP\w*|cytochrome|P-glycoprotein|(?:drug )?metabolizing enzyme)|induc\w*\s+(?:the\s+)?(?:CYP\w*|cytochrome|P-glycoprotein|(?:drug )?metabolizing enzyme)|(?:metabolized|cleared) by\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme)|substrate of\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme)|via inhibition of\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme))\b/i,
  symptoms_effects: /\b(?:symptom\w*|adverse reaction\w*|side effect\w*|bleeding|hemorrhag\w*|myalgia|myopathy|rhabdomyolysis|pain|weakness|dizziness|nausea|rash|arrhythmia|toxicity)\b/i,
  onset: /\b(?:(?:within|after|by)\s+\d+(?:\s*(?:-|to)\s*\d+)?\s*(?:hours?|days?|weeks?|months?)|onset\s+(?:occurs?\s+)?(?:within|after)\s+\d+(?:\s*(?:-|to)\s*\d+)?\s*(?:hours?|days?|weeks?|months?))\b/i,
  interaction_type: /\b(?:pharmacokinetic interaction|pharmacodynamic interaction|additive effect|synergistic effect|antagonistic effect|competitive interaction)\b/i,
  drug_level_effect: /\b(?:(?:increase|increas\w*|decreas\w*|elevat\w*|reduc\w*|rais\w*|lower\w*|alter\w*|chang\w*|potentiat\w*)\b.{0,100}\b(?:concentration|plasma level|serum level|exposure|AUC|Cmax|clearance|bioavailability|INR|prothrombin time)|\b(?:concentration|plasma level|serum level|exposure|AUC|Cmax|clearance|bioavailability)\b)/i,
  monitoring: /\b(?:monitor\w*|assess\w*|observ\w*|check\w*|measur\w*|follow[- ]?up|obtain\s+(?:an?\s+)?(?:INR|prothrombin time)|prothrombin time\s+should)\b/i,
  recommended_action: /\b(?:avoid\w*|do not use|contraindicat\w*|do not exceed|should not exceed|reduce(?:\s+\w+){0,3}\s+dose|adjust(?:\s+\w+){0,3}\s+dose|limit(?:\s+\w+){0,3}\s+dose|discontinu\w*|withhold\w*|administer\w*|recommend\w*)\b/i,
  warning_symptoms: /\b(?:report\w*|seek medical|call (?:your )?(?:doctor|physician)|warning signs?|symptoms? of|signs? of|bleeding|hemorrhag\w*|pain|weakness|rash|dizziness)\b/i,
  patient_factors: /\b(?:patient factors?|predispos\w*|risk factors?|elderly|older adults?|renal impairment|hepatic impairment|pregnan\w*|pediatric|children|age\s+(?:over|greater|above)|patients? with)\b/i,
};

function uniqueRefs(refs: EvidenceRef[]): EvidenceRef[] {
  return [...new Map(refs.map((ref) => [`${ref.sourceName}|${ref.sourceVersion}|${ref.sourceUrl}|${ref.sourceSection}`, ref])).values()];
}

function refForUnit(unit: EvidenceUnit): EvidenceRef {
  return { sourceName: unit.sourceName, sourceVersion: unit.sourceVersion, sourceUrl: unit.sourceUrl, sourceSection: unit.sourceSection };
}

function ensurePeriod(text: string): string {
  const value = text.trim();
  return /[.!?]$/.test(value) ? value : `${value}.`;
}

export class EvidenceCategoryEngine {
  private readonly directUnits: EvidenceUnit[];
  private readonly drugAName: string;
  private readonly drugBName: string;

  constructor(
    drugAName: string,
    drugBName: string,
    private readonly ddinter: DDInterInteraction | undefined,
    dailyEvidence: DailyMedRecord[],
  ) {
    this.drugAName = drugAName;
    this.drugBName = drugBName;
    this.directUnits = extractEvidenceUnits(dailyEvidence, drugAName, drugBName).directUnits;
  }

  private answerFromDirect(category: Exclude<EvidenceCategory, "interaction" | "severity">): CategoryAnswer {
    const pattern = CATEGORY_PATTERNS[category];
    const best = this.directUnits
      .filter((unit) => {
        if (isTableDump(unit.text) || !pattern.test(unit.text)) return false;
        if (category === "drug_level_effect" && /\b(?:monitor|check|measure|reduce.{0,30}dose|adjust.{0,30}dose|avoid)\b/i.test(unit.text)) return false;
        if (category === "main_effect" &&
          /\b(?:concentration|exposure|plasma|serum|AUC|Cmax|clearance)\b/i.test(unit.text) &&
          !/\b(?:risk|adverse|myopathy|bleeding|hemorrhag|toxicity|response)\b/i.test(unit.text)) return false;
        if (category === "main_effect" && /\bpatients?\s+(?:with|taking)\b.{0,120}\b(?:risk factor|renal|hepatic|pregnan|elderly|age)\b/i.test(unit.text)) return false;
        return true;
      })
      .map((unit) => {
        const namesBothInText = textMentionsDrug(unit.text, this.drugAName) && textMentionsDrug(unit.text, this.drugBName);
        const pairContext = unit.context &&
          (textMentionsDrug(unit.context, this.drugAName) || textMentionsDrug(unit.context, this.drugBName))
          ? unit.context
          : undefined;
        let answer = !namesBothInText && pairContext ? `${pairContext}: ${unit.text}` : unit.text;
        if (category === "drug_level_effect") {
          const tableEffect = unit.text.match(/\b(?:increased|decreased|elevated|reduced|raises?|lowers?)\s+(?:(?:plasma|serum)\s+)?(?:concentration|level|exposure|AUC|Cmax|clearance|bioavailability)\b[^.!?]*/i)?.[0];
          const namedPairDrug = [this.drugAName, this.drugBName].find((name) => textMentionsDrug(unit.text, name));
          if (tableEffect && namedPairDrug) answer = `${namedPairDrug}: ${tableEffect}`;
        }
        return { unit, answer };
      })
      .filter(({ answer }) => answer.length <= 320)
      .sort((a, b) => a.answer.length - b.answer.length)[0];

    if (!best) return { category, answer: NOT_ESTABLISHED, evidence: [], established: false };
    return { category, answer: ensurePeriod(best.answer), evidence: [refForUnit(best.unit)], established: true };
  }

  private evaluateInteraction(): CategoryAnswer {
    const refs: EvidenceRef[] = [];
    const statements: string[] = [];
    if (this.ddinter) {
      statements.push(`DDInter records an interaction between ${this.ddinter.drugA} and ${this.ddinter.drugB}.`);
      refs.push({ sourceName: this.ddinter.sourceName, sourceVersion: this.ddinter.sourceVersion, sourceUrl: "https://ddinter2.scbdd.com/", sourceSection: `Interaction record ${this.ddinter.ddinterIdA} / ${this.ddinter.ddinterIdB}` });
    } else {
      const unit = this.directUnits.find((candidate) => !isTableDump(candidate.text));
      if (unit) {
        statements.push(`DailyMed labeling explicitly discusses ${this.drugAName} with ${this.drugBName}.`);
        refs.push(refForUnit(unit));
      }
    }
    return statements.length
      ? { category: "interaction", answer: statements.join(" "), evidence: uniqueRefs(refs), established: true }
      : { category: "interaction", answer: NOT_ESTABLISHED, evidence: [], established: false };
  }

  private evaluateSeverity(): CategoryAnswer {
    if (this.ddinter && this.ddinter.level !== "Unknown") {
      return {
        category: "severity",
        answer: this.ddinter.level,
        evidence: [{ sourceName: this.ddinter.sourceName, sourceVersion: this.ddinter.sourceVersion, sourceUrl: "https://ddinter2.scbdd.com/", sourceSection: `Interaction record ${this.ddinter.ddinterIdA} / ${this.ddinter.ddinterIdB}` }],
        established: true,
      };
    }
    return { category: "severity", answer: NOT_ESTABLISHED, evidence: [], established: false };
  }

  public evaluateAll(): Record<EvidenceCategory, CategoryAnswer> {
    return {
      interaction: this.evaluateInteraction(),
      severity: this.evaluateSeverity(),
      main_effect: this.answerFromDirect("main_effect"),
      mechanism: this.answerFromDirect("mechanism"),
      symptoms_effects: this.answerFromDirect("symptoms_effects"),
      onset: this.answerFromDirect("onset"),
      interaction_type: this.answerFromDirect("interaction_type"),
      drug_level_effect: this.answerFromDirect("drug_level_effect"),
      monitoring: this.answerFromDirect("monitoring"),
      recommended_action: this.answerFromDirect("recommended_action"),
      warning_symptoms: this.answerFromDirect("warning_symptoms"),
      patient_factors: this.answerFromDirect("patient_factors"),
    };
  }
}
