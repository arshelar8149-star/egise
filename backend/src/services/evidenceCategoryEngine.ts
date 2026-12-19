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
    // Drop inline SPL cross-reference labels that the XML text extractor can
    // flatten into the surrounding sentence as if they were clinical prose.
    .replace(/\b(?:Warnings?\s+and\s+Precautions|Drug\s+Interactions|Clinical\s+Pharmacology|Dosage\s+and\s+Administration)\s*\(\s*\d+(?:\.\d+)?\s*\)/gi, " ")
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
    .replace(/(?<=\b(?:daily|once daily|per day))\s+(?=(?:[A-Za-z][A-Za-z/-]*(?:\s+[A-Za-z][A-Za-z/-]*){0,3})\s+(?:Do not exceed|Avoid|Contraindicated|Reduce|Limit)\b)/gi, "\n")
    .replace(/(?<=\b(?:daily|once daily|per day)\s*\)\*?|\bgrapefruit juice\*?)\s+(?=[A-Z][a-z]+\s+[a-z])/g, "\n")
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

export const NEGATIVE_INTERACTION_PATTERN =
  /\b(?:no\s+(?:clinically\s+(?:meaningful|significant)\s+)?(?:drug\s+)?interaction\s+(?:was\s+)?(?:observed|noted|seen|found)|did\s+not\s+(?:significantly\s+)?(?:alter|affect|change|impact)|no\s+(?:significant\s+)?effect\s+on\s+(?:the\s+)?(?:pharmacokinetics|exposure|AUC|plasma|clearance)|no\s+dosage\s+adjustment\s+(?:is\s+)?(?:required|needed|recommended)|was\s+not\s+(?:significantly\s+)?affected\s+by)\b/i;

export const POSITIVE_INTERACTION_CUE_PATTERN =
  /\b(?:concomitant\s+use|coadministration|co-administration|interaction\s+between|increases?\s+(?:the\s+)?(?:risk|concentration|exposure|level)|decreases?\s+(?:the\s+)?(?:clearance|metabolism)|potentiates?|contraindicated|toxicity|adverse\s+reaction|monitor|avoid|reduce\s+dose|dose\s+reduction|inhibit|induce)\b/i;

const WARNING_SYMPTOM_CUE_PATTERN =
  /(?:(?<!\b(?:case|safety|postmarketing|adverse event|clinical|a|the|this|one|each|an)\s+)\breport\b(?!\s+(?:of|from|by|in)\b)|\b(?:seek medical|call (?:your )?(?:doctor|physician)|warning signs?|warning symptoms?|watch for)\b)/i;

const CATEGORY_PATTERNS: Record<Exclude<EvidenceCategory, "interaction" | "severity">, RegExp> = {
  main_effect: /\b(?:risk of|leads? to|causes?|results? in|potentiat\w*|contraindicat\w*|increas\w*\s+[\w-]+(?:\s+[\w-]+){0,8}\s+risk|decreas\w*\s+[\w-]+(?:\s+[\w-]+){0,8}\s+risk)\b/i,
  mechanism: /\b(?:inhibit\w*(?:\s+\w+){0,2}\s+(?:(?:of|by)\s+)?(?:the\s+)?(?:CYP\w*|cytochrome|P-glycoprotein|(?:drug\s+)?metabolizing enzyme|transporter\w*|OATP\w*|BCRP|OCT\w*|OAT\w*)|induc\w*(?:\s+\w+){0,2}\s+(?:(?:of|by)\s+)?(?:the\s+)?(?:CYP\w*|cytochrome|P-glycoprotein|(?:drug\s+)?metabolizing enzyme|transporter\w*|OATP\w*|BCRP|OCT\w*|OAT\w*)|(?:metabolized|cleared) by\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme)|substrate of\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme|transporter\w*|OATP\w*|BCRP)|via inhibition of\s+(?:CYP\w*|cytochrome|P-glycoprotein|an?\s+enzyme)|(?:decreased|reduced|impaired)\s+(?:hepatic\s+)?(?:clearance|metabolism)|(?:increases?|elevates?)\s+(?:the\s+)?(?:exposure|plasma concentrations?|serum concentrations?|AUC)\s+of|protein binding displacement|competitive inhibition)\b/i,
  symptoms_effects: /\b(?:symptom\w*|adverse reaction\w*|side effect\w*|bleeding|hemorrhag\w*|myalgia|myopathy|rhabdomyolysis|pain|weakness|dizziness|nausea|rash|arrhythmia|toxicity|renal failure|acute renal failure|kidney failure)\b/i,
  interaction_type: /\b(?:pharmacokinetic(?:\s+and\s+pharmacodynamic)?(?:\s+drug)?\s+interactions?|pharmacodynamic(?:\s+drug)?\s+interactions?|additive\s+(?:effects?|toxicity|toxicities)|synergistic\s+effects?|antagonistic\s+effects?|competitive\s+(?:interactions?|inhibition))\b/i,
  monitoring: /\b(?:monitor\w*|assess\w*|observ\w*|check\w*|measur\w*|follow[- ]?up|obtain\s+(?:an?\s+)?(?:INR|prothrombin time)|prothrombin time\s+should|determination\s+of\s+(?:prothrombin|INR)|laboratory\s+(?:testing|monitoring)|periodic\s+(?:determinations?|examinations?|monitoring))\b/i,
  recommended_action: /\b(?:avoid\w*|do not use|contraindicat\w*|do not exceed|should not exceed|reduce(?:\s+\w+){0,3}\s+dose|adjust(?:\s+\w+){0,3}\s+dose|limit(?:\s+\w+){0,3}\s+dose|discontinu\w*|withhold\w*|administer\w*|recommend\w*|dosage\s+reduction|dose\s+reduction|alternative\s+(?:therapy|agent|medication))\b/i,
  warning_symptoms: WARNING_SYMPTOM_CUE_PATTERN,
  patient_factors: /\b(?:patient factors?|predispos\w*|risk factors?|elderly|older adults?|(?:renal|hepatic|kidney|liver)\s+(?:impairment|insufficiency|disease|dysfunction|failure)|poor\s+metabolizers?|pregnan\w*|pediatric|children|age\s+(?:over|greater|above))\b/i,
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

/**
 * Strip common table/context prefixes and punctuation to compare core clinical claims.
 */
export function normalizeCoreClinicalText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^[^:]{3,60}:\s*/, "")
    .replace(/[.,;:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Check if a candidate symptom/warning statement duplicates the main clinical effect (Q3),
 * taking into account punctuation, whitespace, and context prefixes,
 * while ensuring genuinely distinct clinical manifestations or warning instructions are NOT suppressed.
 */
export function isSubstantiallyDuplicateOfMainEffect(
  candidateText: string,
  mainEffectText: string,
): boolean {
  if (!candidateText || !mainEffectText || mainEffectText === NOT_ESTABLISHED) {
    return false;
  }

  const rawCandidate = candidateText.trim().toLowerCase();
  const rawMain = mainEffectText.trim().toLowerCase();

  // 1. Exact match with or without trailing punctuation
  if (
    rawCandidate === rawMain ||
    rawCandidate.replace(/[.!?]+$/, "") === rawMain.replace(/[.!?]+$/, "")
  ) {
    return true;
  }

  // 2. Normalized core text match (ignoring context prefixes like "Patients taking X: ")
  const normCandidate = normalizeCoreClinicalText(candidateText);
  const normMain = normalizeCoreClinicalText(mainEffectText);

  if (normCandidate === normMain) {
    return true;
  }

  // 3. Preserve distinct warning/reporting cues present in candidate that are NOT in mainEffect
  const hasDistinctWarningCue =
    (WARNING_SYMPTOM_CUE_PATTERN.test(candidateText) ||
      /\b(?:instruct patients?|contact (?:your )?healthcare)\b/i.test(candidateText)) &&
    !(WARNING_SYMPTOM_CUE_PATTERN.test(mainEffectText) ||
      /\b(?:instruct patients?|contact (?:your )?healthcare)\b/i.test(mainEffectText));

  // Preserve distinct patient-observable physical symptom descriptors present in candidate that are NOT in mainEffect
  const symptomDescriptors = [
    /\b(?:muscle )?pain\b/i,
    /\btenderness\b/i,
    /\bweakness\b/i,
    /\bcramps?\b/i,
    /\bdark urine\b/i,
    /\brash\b/i,
    /\bpruritus\b/i,
    /\bdizziness\b/i,
    /\blightheadedness\b/i,
    /\bnausea\b/i,
    /\bvomiting\b/i,
    /\bdiarrhea\b/i,
    /\bpalpitations?\b/i,
    /\bedema\b/i,
    /\bswelling\b/i,
    /\bjaundice\b/i,
    /\bfever\b/i,
    /\bchills\b/i,
    /\bbruising\b/i,
    /\bhematuria\b/i,
    /\bmelena\b/i,
    /\bheadache\b/i,
    /\bfatigue\b/i,
    /\bmalaise\b/i,
  ];

  const candidateHasDistinctSymptom = symptomDescriptors.some(
    (re) => re.test(candidateText) && !re.test(mainEffectText),
  );

  if (hasDistinctWarningCue || candidateHasDistinctSymptom) {
    return false;
  }

  // 4. Preserve distinct organ/clinical outcomes (e.g. acute renal failure vs myopathy)
  const outcomeDescriptors = [
    /\b(?:renal failure|kidney failure|acute renal failure)\b/i,
    /\b(?:myopathy|myalgia|rhabdomyolysis)\b/i,
    /\b(?:bleeding|hemorrhag\w*)\b/i,
    /\b(?:arrhythmia|prolonged qt|torsades)\b/i,
    /\b(?:hypotension|blood pressure)\b/i,
    /\b(?:toxicity)\b/i,
  ];

  for (const re of outcomeDescriptors) {
    const inCandidate = re.test(candidateText);
    const inMain = re.test(mainEffectText);
    if (inCandidate && !inMain) {
      return false;
    }
  }

  // A longer statement that merely repeats the same adverse outcome often
  // adds unrelated table rows or other interacting drugs. Keep Q5 focused on
  // a distinct symptom/warning when one exists; otherwise suppress the repeat.
  if (outcomeDescriptors.some((re) => re.test(candidateText) && re.test(mainEffectText))) {
    return true;
  }

  // 5. Containment check when neither statement introduces distinct symptoms/outcomes
  if (normCandidate.includes(normMain) || normMain.includes(normCandidate)) {
    return true;
  }

  // 6. Token-level overlap similarity for rephrased statements of the exact same outcome
  const stopWords = new Set([
    "a", "an", "the", "and", "or", "of", "to", "in", "with", "by", "for", "on", "at",
    "is", "are", "was", "were", "be", "been", "being", "may", "can", "will", "should",
    "use", "concomitant", "administration", "coadministration", "co-administration",
    "administered", "taking", "patients", "risk", "increased", "increases", "increasing",
    "elevated", "elevates", "resulting", "results", "leads", "leading", "causes", "causing",
  ]);

  const candidateWords = normCandidate
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));
  const mainWords = normMain
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));

  if (candidateWords.length > 0 && mainWords.length > 0) {
    const intersection = candidateWords.filter((w) => mainWords.includes(w));
    const similarity = intersection.length / Math.max(candidateWords.length, mainWords.length);
    if (similarity >= 0.8) {
      return true;
    }
  }

  return false;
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

  private answerFromDirect(
    category: Exclude<EvidenceCategory, "interaction" | "severity">,
    excludedAnswer?: string,
  ): CategoryAnswer {
    const pattern = CATEGORY_PATTERNS[category];
    const normalizedExclude = excludedAnswer ? excludedAnswer.trim().toLowerCase() : undefined;

    const best = this.directUnits
      .filter((unit) => {
        if (isTableDump(unit.text) || !pattern.test(unit.text)) return false;
        if (category === "main_effect" &&
          /\b(?:concentration|exposure|plasma|serum|AUC|Cmax|clearance)\b/i.test(unit.text) &&
          !/\b(?:risk|adverse|myopathy|bleeding|hemorrhag|toxicity|response)\b/i.test(unit.text)) return false;
        if (category === "main_effect" && /\bpatients?\s+(?:with|taking)\b.{0,120}\b(?:risk factor|renal|hepatic|pregnan|elderly|age)\b/i.test(unit.text)) return false;

        // For symptoms_effects: do not copy generic clinical effect statements as symptoms, nor monitoring instructions
        if (category === "symptoms_effects") {
          if (/^\s*(?:monitor|check|measure|assess|obtain)\b/i.test(unit.text)) {
            return false;
          }

          if (/\b(?:medicines?|drugs?)\s+used\s+to\s+treat\b/i.test(unit.text)) {
            return false;
          }

          // Exclude dosing-restriction rows and prescribing limits from Q5
          // unless they also describe specific patient-facing symptoms.
          const isDosingRestriction =
            /\b(?:do not exceed|should not exceed|maximum(?:\s+recommended)?\s+dose|avoid\s+(?:large\s+quantities|concomitant\s+use|grapefruit\s+juice))\b/i.test(
              unit.text,
            ) &&
            !/\b(?:pain|tenderness|weakness|cramps?|dark urine|rash|pruritus|dizziness|lightheadedness|nausea|vomiting|diarrhea|bleeding|bruising|jaundice|fever|chills|swelling|edema|palpitations?|headache|fatigue)\b/i.test(
              unit.text,
            );
          if (isDosingRestriction) {
            return false;
          }

          const isGenericRiskStatement =
            /\b(?:increas\w*|decreas\w*|elevat\w*|reduc\w*)\s+(?:the\s+)?risk\s+of\s+(?:severe\s+|increased\s+)?(?:toxicity|adverse reactions?|adverse events?|complications?)\b/i.test(unit.text) ||
            /\b(?:leads?\s+to|causes?|results?\s+in|may\s+cause)\s+(?:severe\s+)?(?:toxicity|adverse reactions?|adverse events?)\b/i.test(unit.text);
          const hasSpecificSymptomDescriptors =
            /\b(?:symptoms?|signs?|pain|tenderness|weakness|cramps?|dark urine|rash|pruritus|dizziness|lightheadedness|nausea|vomiting|diarrhea|arrhythmia|palpitations?|edema|swelling|jaundice|fever|chills|bruising|hematuria|melena|headache|fatigue|malaise|myopathy|myalgia|rhabdomyolysis|acute renal failure|renal failure|kidney failure)\b/i.test(unit.text);

          if (isGenericRiskStatement && !hasSpecificSymptomDescriptors) {
            return false;
          }
        }

        return true;
      })
      .map((unit) => {
        const namesBothInText = textMentionsDrug(unit.text, this.drugAName) && textMentionsDrug(unit.text, this.drugBName);
        const pairContext = unit.context &&
          (textMentionsDrug(unit.context, this.drugAName) || textMentionsDrug(unit.context, this.drugBName))
          ? unit.context
          : undefined;
        const answer = !namesBothInText && pairContext ? `${pairContext}: ${unit.text}` : unit.text;
        return { unit, answer };
      })
      .filter(({ answer }) => {
        const sentenceCount = answer.split(/(?<=[.!?])\s+/).filter(Boolean).length;
        if (answer.length > 600 || sentenceCount > 5) return false;
        if (excludedAnswer) {
          const normAns = ensurePeriod(answer).toLowerCase();
          if (
            normAns === normalizedExclude ||
            normalizedExclude?.includes(normAns) ||
            isSubstantiallyDuplicateOfMainEffect(answer, excludedAnswer)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => a.answer.length - b.answer.length)[0];

    if (!best) return { category, answer: NOT_ESTABLISHED, evidence: [], established: false };
    return { category, answer: ensurePeriod(best.answer), evidence: [refForUnit(best.unit)], established: true };
  }

  private evaluateInteraction(): CategoryAnswer {
    const refs: EvidenceRef[] = [];
    const statements: string[] = [];
    if (this.ddinter) {
      const section =
        this.ddinter.ddinterIdA && this.ddinter.ddinterIdB
          ? `Interaction record ${this.ddinter.ddinterIdA} / ${this.ddinter.ddinterIdB}`
          : "Interaction record";
      statements.push(`Yes, there is an interaction between ${this.drugAName} and ${this.drugBName}.`);
      refs.push({
        sourceName: this.ddinter.sourceName,
        sourceVersion: this.ddinter.sourceVersion,
        sourceUrl: "https://ddinter2.scbdd.com/",
        sourceSection: section,
      });
      return { category: "interaction", answer: statements.join(" "), evidence: uniqueRefs(refs), established: true };
    }

    // When DDInter is absent, evaluate DailyMed direct units
    const nonTableUnits = this.directUnits.filter((candidate) => !isTableDump(candidate.text));

    // 1. Check for supported positive interaction evidence
    const positiveUnit = nonTableUnits.find(
      (candidate) =>
        !NEGATIVE_INTERACTION_PATTERN.test(candidate.text) &&
        (POSITIVE_INTERACTION_CUE_PATTERN.test(candidate.text) ||
          Object.values(CATEGORY_PATTERNS).some((re) => re.test(candidate.text))),
    );

    if (positiveUnit) {
      statements.push(`Yes, there is an interaction between ${this.drugAName} and ${this.drugBName}.`);
      refs.push(refForUnit(positiveUnit));
      return { category: "interaction", answer: statements.join(" "), evidence: uniqueRefs(refs), established: true };
    }

    // 2. Check if available evidence explicitly reports NO clinically significant interaction
    const negativeUnit = nonTableUnits.find((candidate) => NEGATIVE_INTERACTION_PATTERN.test(candidate.text));
    if (negativeUnit) {
      return {
        category: "interaction",
        answer: `Available DailyMed evidence indicates that no clinically significant interaction was observed between ${this.drugAName} and ${this.drugBName}.`,
        evidence: [refForUnit(negativeUnit)],
        established: true,
      };
    }

    return { category: "interaction", answer: NOT_ESTABLISHED, evidence: [], established: false };
  }

  private evaluateSeverity(): CategoryAnswer {
    if (this.ddinter && this.ddinter.level !== "Unknown") {
      const section =
        this.ddinter.ddinterIdA && this.ddinter.ddinterIdB
          ? `Interaction record ${this.ddinter.ddinterIdA} / ${this.ddinter.ddinterIdB}`
          : "Interaction record";
      return {
        category: "severity",
        answer: this.ddinter.level,
        evidence: [
          {
            sourceName: this.ddinter.sourceName,
            sourceVersion: this.ddinter.sourceVersion,
            sourceUrl: "https://ddinter2.scbdd.com/",
            sourceSection: section,
          },
        ],
        established: true,
      };
    }
    return { category: "severity", answer: NOT_ESTABLISHED, evidence: [], established: false };
  }

  public evaluateAll(): Record<EvidenceCategory, CategoryAnswer> {
    const mainEffect = this.answerFromDirect("main_effect");
    const mainEffectAnswer = mainEffect.established ? mainEffect.answer : undefined;
    return {
      interaction: this.evaluateInteraction(),
      severity: this.evaluateSeverity(),
      main_effect: mainEffect,
      mechanism: this.answerFromDirect("mechanism"),
      symptoms_effects: this.answerFromDirect("symptoms_effects", mainEffectAnswer),
      warning_symptoms: this.answerFromDirect("warning_symptoms", mainEffectAnswer),
      interaction_type: this.answerFromDirect("interaction_type"),
      monitoring: this.answerFromDirect("monitoring"),
      recommended_action: this.answerFromDirect("recommended_action"),
      patient_factors: this.answerFromDirect("patient_factors"),
    };
  }
}
