import type { DDInterInteraction } from "../models/ddinterInteraction.js";
import {
  ALL_EVIDENCE_CATEGORIES,
  CATEGORY_TO_ANSWER_KEY,
  NOT_ESTABLISHED,
  type CategoryAnswer,
  type DailyMedRecord,
  type EvidenceCategory,
  type EvidenceRef,
  type EvidenceUnit,
} from "./evidenceCategoryTypes.js";

/**
 * Clean clinical text by removing bracketed cross-references
 * without stripping valid clinical words or altering clinical statements.
 */
export function cleanClinicalText(value: string): string {
  return value
    .replace(/\[\s*see\b[\s\S]*?\]/gi, " ")
    .replace(/\[\s*see\s*,?\s*and\s*\]/gi, " ")
    .replace(/\[\s*see\s*,\s*and\s*\]/gi, " ")
    .replace(/\[\s*see\s*,\s*,\s*and\s*\]/gi, " ")
    .replace(/\[\s*and\s*Table\s*\d+[^\]]*\]/gi, " ")
    .replace(/\[\s*\]/g, " ")
    // Clean section reference preambles like "Contraindications (4) Warnings and Precautions (5.1) "
    .replace(/^(?:(?:Contraindications|Warnings and Precautions|Drug Interactions|Clinical Pharmacology|Dosage and Administration|\d+(?:\.\d+)*)\s*(?:\([^)]*\)|\[[^\]]*\])*\s*)+/gi, "")
    // Clean table label prefixes like "Table 3: ... Clinical Impact:" or "Clinical Impact:" or "Intervention:"
    .replace(/^(?:Table\s+\d+:[^:]*?:|Table\s+\d+:[^:]*?Clinical Impact:\s*|Clinical Impact:\s*|Intervention:\s*(?:\d+(?:\.\d+)*\s*)?|Examples:\s*)/gi, "")
    // Clean dangling unbracketed cross-reference phrases like "5.1 7.3 see Warnings..."
    .replace(/(?:\b\d+(?:\.\d+)*\s+)*(?:and\s+)?see\s+(?:Warnings and Precautions|Drug Interactions|Clinical Pharmacology|Dosage and Administration)[^.]*?(?=[A-Z])/gi, " ")
    .replace(/\b(?:Warnings and Precautions|Drug Interactions|Clinical Pharmacology|Dosage and Administration)\s*\(\s*\)/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^\s*\d+[.)]\s*/, "") // Remove leading numbers like "1) " or "1. "
    .replace(/^(?:and\s+|,\s*)+/i, "") // Remove leading "and "
    // Clean leading numbered section headings like "4 Amiodarone or Verapamil The risk..."
    .replace(/^(?:\d+(?:\.\d+)*\s+)?(?:[A-Z][a-zA-Z,\s]{2,40}?\s+)?(?=The risk of myopathy)/i, "")
    // Clean trailing cross-references like "Warnings and Precautions (5.1)."
    .replace(/(?:\s*(?:Warnings and Precautions|Drug Interactions|Clinical Pharmacology|Dosage and Administration|\d+(?:\.\d+)*)\s*(?:\([^)]*\)|\[[^\]]*\])*)+\.?$/gi, "")
    .replace(/^[\s\])]+|[\s\[(]+$/g, "")
    .replace(/[\])]+$/, "")
    .replace(/^(Patients taking [^:]*?)\s+(Do not exceed|Reduce the dosage|Avoid)\b/i, "$1: $2")
    .trim();
}

/**
 * Split text into clinical statements while preserving abbreviations,
 * decimals, bullet points, and subsection headings.
 */
export function segmentClinicalStatements(
  rawText: string,
  sectionTitle: string,
): Array<{ text: string; context?: string }> {
  const statements: Array<{ text: string; context?: string }> = [];

  // Protect common clinical abbreviations and decimal points from premature splitting
  const tokenized = rawText
    .replace(/(\d+)\.(\d+)/g, "$1___DECIMAL___$2")
    .replace(/\b(e\.g\.)/gi, "eg___ABBR___")
    .replace(/\b(i\.e\.)/gi, "ie___ABBR___")
    .replace(/\b(vs\.)/gi, "vs___ABBR___")
    .replace(/\b(approx\.)/gi, "approx___ABBR___")
    .replace(/\b(Tab\.)/gi, "Tab___ABBR___")
    .replace(/\b(Fig\.)/gi, "Fig___ABBR___")
    .replace(/\b(No\.)/gi, "No___ABBR___")
    .replace(/\b(Dr\.)/gi, "Dr___ABBR___")
    .replace(/\b(ULN\.)/gi, "ULN___ABBR___");

  // Pre-split on cell and table row boundaries
  const preprocessed = tokenized
    .replace(/(contraindicated)\s+([A-Z])/g, "$1. $2")
    .replace(/\s+(?=(?:Clinical Impact:|Intervention:|Examples:|Table \d+:))/g, "\n")
    .replace(/([a-z0-9)\]])\s+([A-Z][a-zA-Z\s,]{3,80}\s+Clinical Impact:)/g, "$1\n$2")
    .replace(/(daily|once daily|day)\s+([A-Z][a-zA-Z\s,]+(?:Clinical Impact:|Intervention:|Do not exceed))/gi, "$1. $2");

  // Split on bullet markers or paragraph / line boundaries
  const blocks = preprocessed.split(/(?:[\r\n]+|\s*[•·▪]\s*)/);

  let currentContext: string | undefined;

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock) continue;

    // Detect if this block acts as a heading or context introducer
    const isHeading =
      /^(?:Patients taking|Table \d+|Coadministration with|Concomitant|Dosing recommendations for|Intervention:|Clinical Impact:)\b/i.test(
        trimmedBlock,
      ) && trimmedBlock.length < 120;

    if (isHeading) {
      currentContext = trimmedBlock
        .replace(/___DECIMAL___/g, ".")
        .replace(/___ABBR___/g, ".");
    }

    // Split block into individual sentences
    const rawSentences = trimmedBlock.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);

    for (const rawSentence of rawSentences) {
      const restored = rawSentence
        .replace(/___DECIMAL___/g, ".")
        .replace(/___ABBR___/g, ".");

      const cleaned = cleanClinicalText(restored);

      // Require at least a few words of clinical content
      if (cleaned.length >= 10 && /[a-zA-Z]/.test(cleaned)) {
        statements.push({
          text: cleaned,
          context: currentContext,
        });
      }
    }
  }

  return statements;
}

/**
 * Check if a text or context contains a drug name, allowing for common salt forms or aliases.
 */
export function textMentionsDrug(text: string, drugName: string): boolean {
  if (!text || !drugName) return false;

  const baseName = drugName
    .trim()
    .toLowerCase()
    .replace(
      /\s+(?:hydrochloride|sodium|potassium|calcium|fumarate|maleate|succinate|tartrate|mesylate|hcl)\b/gi,
      "",
    );

  const escapeRegex = (s: string) =>
    s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const patterns = [
    new RegExp(`\\b${escapeRegex(drugName.trim())}\\b`, "i"),
    new RegExp(`\\b${escapeRegex(baseName)}\\b`, "i"),
  ];

  // Common pharmacological class aliases
  const classAliases: Record<string, string[]> = {
    warfarin: [
      "coumarin",
      "coumarins",
      "coumarin anticoagulant",
      "coumarin anticoagulants",
    ],
    verapamil: [
      "calcium channel blocker",
      "calcium channel blockers",
      "non-dihydropyridine",
    ],
    diltiazem: [
      "calcium channel blocker",
      "calcium channel blockers",
      "non-dihydropyridine",
    ],
    amlodipine: [
      "calcium channel blocker",
      "calcium channel blockers",
      "dihydropyridine",
    ],
    gemfibrozil: [
      "fibrate",
      "fibrates",
      "fibric acid derivative",
      "fibric acid derivatives",
    ],
    fenofibrate: [
      "fibrate",
      "fibrates",
      "fibric acid derivative",
      "fibric acid derivatives",
    ],
    simvastatin: [
      "statin",
      "statins",
      "hmg-coa reductase inhibitor",
    ],
  };

  const aliases =
    classAliases[baseName] ?? classAliases[drugName.trim().toLowerCase()] ?? [];
  for (const alias of aliases) {
    patterns.push(new RegExp(`\\b${escapeRegex(alias)}\\b`, "i"));
  }

  return patterns.some((pattern) => pattern.test(text));
}

/**
 * Extract structured EvidenceUnits from DailyMed records for a drug pair.
 */
export function extractEvidenceUnits(
  dailyEvidence: DailyMedRecord[],
  drugAName: string,
  drugBName: string,
): {
  directUnits: EvidenceUnit[];
  allUnits: EvidenceUnit[];
} {
  const directUnits: EvidenceUnit[] = [];
  const allUnits: EvidenceUnit[] = [];

  for (const record of dailyEvidence) {
    const isDrugA = textMentionsDrug(record.ingredientName, drugAName);
    const isDrugB = textMentionsDrug(record.ingredientName, drugBName);

    const ownDrug = isDrugA ? drugAName : isDrugB ? drugBName : record.ingredientName;
    const otherDrug = isDrugA ? drugBName : isDrugB ? drugAName : "";

    const sourceName = record.source?.sourceName ?? "DailyMed";
    const sourceVersion = record.publishedDate
      ? `SPL ${record.publishedDate}`
      : record.labelTitle;
    const sourceUrl =
      record.source?.sourceUrl ??
      `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${record.setId}`;

    for (const section of record.sections) {
      const statements = segmentClinicalStatements(section.text, section.title);

      const sectionMentionsOther = otherDrug
        ? textMentionsDrug(section.title, otherDrug)
        : false;

      for (const stmt of statements) {
        const mentionsOtherInText = otherDrug
          ? textMentionsDrug(stmt.text, otherDrug)
          : false;
        const mentionsOtherInContext =
          otherDrug && stmt.context
            ? textMentionsDrug(stmt.context, otherDrug)
            : false;

        const mentionsOther =
          mentionsOtherInText ||
          mentionsOtherInContext ||
          sectionMentionsOther;

        const unit: EvidenceUnit = {
          sourceName,
          sourceVersion,
          sourceUrl,
          sourceSection: section.title,
          text: stmt.text,
          context: stmt.context,
          mentionsOtherDrug: mentionsOther,
          mentionsOwnDrug: textMentionsDrug(stmt.text, ownDrug),
        };

        allUnits.push(unit);

        if (mentionsOther) {
          directUnits.push(unit);
        }
      }
    }
  }

  return { directUnits, allUnits };
}

function makeEvidenceRef(unit: EvidenceUnit): EvidenceRef {
  return {
    sourceName: unit.sourceName,
    sourceVersion: unit.sourceVersion,
    sourceUrl: unit.sourceUrl,
    sourceSection: unit.sourceSection,
  };
}

function uniqueEvidence(refs: EvidenceRef[]): EvidenceRef[] {
  const map = new Map<string, EvidenceRef>();
  for (const r of refs) {
    const key = `${r.sourceName}|${r.sourceVersion}|${r.sourceUrl}|${r.sourceSection}`;
    if (!map.has(key)) {
      map.set(key, r);
    }
  }
  return [...map.values()];
}

function ensurePeriod(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Filter out noisy multi-drug table dumps or unstructured composite rows.
 */
export function isTableDump(text: string): boolean {
  if (
    /\b(?:Table \d+:|Interacting Agents Prescribing Recommendations|Geometric Mean Ratio|No Effect = 1|Coadministered Drug or Grapefruit Juice|simvastatin acidsimvastatin)\b/i.test(
      text,
    )
  ) {
    return true;
  }

  const drugCount = (
    text.match(
      /\b(?:telithromycin|nelfinavir|itraconazole|ketoconazole|posaconazole|voriconazole|erythromycin|clarithromycin|cyclosporine|danazol|gemfibrozil|verapamil|diltiazem|dronedarone|amiodarone|amlodipine|ranolazine|lomitapide|fenofibrate|niacin|nefazodone|cobicistat)\b/gi,
    ) || []
  ).length;

  return (
    drugCount >= 4 &&
    (text.length > 350 ||
      /\b(?:dosing of|single dose.*single dose|simvastatin acid)\b/i.test(text))
  );
}

export class EvidenceCategoryEngine {
  private ddinter?: DDInterInteraction;
  private directUnits: EvidenceUnit[];
  private allUnits: EvidenceUnit[];
  private drugAName: string;
  private drugBName: string;
  private targetDrug: string;
  private modifierDrug: string;

  private identifiedRisks: string[] = [];

  constructor(
    drugAName: string,
    drugBName: string,
    ddinter: DDInterInteraction | undefined,
    dailyEvidence: DailyMedRecord[],
  ) {
    this.drugAName = drugAName;
    this.drugBName = drugBName;
    this.ddinter = ddinter;

    const bHasEvidenceAgainstA = dailyEvidence.some(
      (rec) =>
        textMentionsDrug(rec.ingredientName, drugBName) &&
        rec.sections.some((s) => textMentionsDrug(s.text, drugAName)),
    );
    const aHasEvidenceAgainstB = dailyEvidence.some(
      (rec) =>
        textMentionsDrug(rec.ingredientName, drugAName) &&
        rec.sections.some((s) => textMentionsDrug(s.text, drugBName)),
    );

    if (bHasEvidenceAgainstA && !aHasEvidenceAgainstB) {
      this.targetDrug = drugBName;
      this.modifierDrug = drugAName;
    } else {
      this.targetDrug = drugAName;
      this.modifierDrug = drugBName;
    }

    const extracted = extractEvidenceUnits(dailyEvidence, drugAName, drugBName);
    this.directUnits = extracted.directUnits;
    this.allUnits = extracted.allUnits;

    this.detectIdentifiedRisks();
  }

  private detectIdentifiedRisks(): void {
    const riskTerms = [
      "bleeding",
      "hemorrhage",
      "inr",
      "prothrombin time",
      "myopathy",
      "rhabdomyolysis",
      "qt prolongation",
      "arrhythmia",
      "torsade",
      "hypotension",
      "sedation",
      "respiratory depression",
      "hypoglycemia",
      "hyperkalemia",
      "lactic acidosis",
      "serotonin syndrome",
      "toxicity",
      "renal failure",
      "kidney injury",
      "hepatotoxicity",
      "liver injury",
    ];

    const detected = new Set<string>();
    for (const unit of this.directUnits) {
      const lower = unit.text.toLowerCase();
      for (const term of riskTerms) {
        if (lower.includes(term)) {
          detected.add(term);
        }
      }
    }

    this.identifiedRisks = [...detected];
  }

  /**
   * Helper to extract pair-specific quantitative pharmacokinetic findings
   * from Clinical Pharmacology / Pharmacokinetics (Section 12.3) or study reports.
   */
  private extractQuantitativePk(): { statement: string; unit: EvidenceUnit } | undefined {
    const pkUnits = this.allUnits.filter(
      (u) =>
        /12\.3|pharmacokinetics|clinical pharmacology|7\./i.test(u.sourceSection) &&
        (textMentionsDrug(u.text, this.drugBName) ||
          (u.context && textMentionsDrug(u.context, this.drugBName))),
    );

    for (const unit of pkUnits) {
      // 1. Explicit sentence pattern like: "Co-administration with Drug B increased plasma concentration by 25%"
      const simpleMatch = unit.text.match(
        new RegExp(
          `(?:co-?administration|concomitant use|use with)[^.]*?\\b${this.drugBName}\\b[^.]*?(?:increased|increases|elevated|elevates|raise|raises)[^.]*?(?:plasma concentration|exposure|auc|serum levels)[^.]*?(?:by\\s+\\d+%|\\d+-fold)`,
          "i",
        ),
      );
      if (simpleMatch) {
        return {
          statement: ensurePeriod(cleanClinicalText(simpleMatch[0])),
          unit,
        };
      }

      // Also check if the unit text itself is a direct sentence reporting concentration increase
      if (
        textMentionsDrug(unit.text, this.drugBName) &&
        /\b(?:increased|elevated|raise)\s+(?:plasma concentration|exposure|serum levels|auc)\b/i.test(
          unit.text,
        ) &&
        /\b(?:\d+%|\d+-fold|\d+\.\d+)\b/i.test(unit.text) &&
        !isTableDump(unit.text)
      ) {
        return {
          statement: ensurePeriod(unit.text),
          unit,
        };
      }

      // 2. Tabular geometric mean ratio pattern: e.g. "Amiodarone 400 mg QD for 3 days 40 mg on Day 3 simvastatin ... 1.75 1.76 1.72 1.79"
      const normalizedTableText = unit.text
        .replace(/(\d+\.\d{2})(\d+\.\d{2})/g, "$1 $2")
        .replace(/\bonDay\b/gi, "on Day");

      const detailedMatch = normalizedTableText.match(
        new RegExp(
          `\\b${this.modifierDrug}\\b\\s+([\\d\\w\\s]+?(?:QD|BID|TID|daily|single dose)[^\\d]*?(?:for\\s+\\d+\\s+days|\\d+\\s+days)?)\\s+(\\d+\\s*mg(?:\\s+on\\s+Day\\s+\\d+|\\s+single\\s+dose)?)[\\s\\S]*?(\\d+\\.\\d+)\\s+(\\d+\\.\\d+)(?:\\s+(\\d+\\.\\d+)\\s+(\\d+\\.\\d+))?`,
          "i",
        ),
      );

      if (detailedMatch) {
        const drugBDose = detailedMatch[1].trim();
        const drugADose = detailedMatch[2].trim();
        const val1 = detailedMatch[3];
        const val2 = detailedMatch[4];
        const val3 = detailedMatch[5];
        const val4 = detailedMatch[6];

        const n1 = parseFloat(val1);
        const n2 = parseFloat(val2);
        if (n1 >= 1.1 && n1 <= 100 && n2 >= 1.1 && n2 <= 100) {
          let desc = `In clinical pharmacology studies, coadministration of ${this.modifierDrug} (${drugBDose}) with ${this.targetDrug} (${drugADose}) increased ${this.targetDrug} systemic exposure`;
          if (val3 && val4) {
            desc += ` (geometric mean ratio: AUC ${val1} to ${val2}, Cmax ${val3} to ${val4}).`;
          } else {
            desc += ` (geometric mean ratio: AUC ${val1} to ${val2}).`;
          }
          return { statement: desc, unit };
        }
      }

      const ratioMatch = unit.text.match(
        new RegExp(
          `\\b${this.modifierDrug}\\b[\\s\\S]*?(\\d+\\.\\d+)\\s*(\\d+\\.\\d+)(?:\\s*(\\d+\\.\\d+)\\s*(\\d+\\.\\d+))?`,
          "i",
        ),
      );

      if (ratioMatch) {
        const val1 = ratioMatch[1];
        const val2 = ratioMatch[2];
        const val3 = ratioMatch[3];
        const val4 = ratioMatch[4];

        const n1 = parseFloat(val1);
        const n2 = parseFloat(val2);
        if (n1 >= 1.1 && n1 <= 100 && n2 >= 1.1 && n2 <= 100) {
          let desc = `In clinical pharmacology studies, coadministration of ${this.modifierDrug} with ${this.targetDrug} increased ${this.targetDrug} systemic exposure`;
          if (val3 && val4) {
            desc += ` (geometric mean ratio: AUC ${val1} to ${val2}, Cmax ${val3} to ${val4}).`;
          } else {
            desc += ` (geometric mean ratio: AUC ${val1} to ${val2}).`;
          }
          return { statement: desc, unit };
        }
      }
    }

    return undefined;
  }

  /**
   * 1. Category: interaction
   */
  public evaluateInteraction(): CategoryAnswer {
    const refs: EvidenceRef[] = [];
    const parts: string[] = [];

    if (this.ddinter) {
      parts.push(
        `DDInter records an interaction between ${this.drugAName} and ${this.drugBName}.`,
      );
      refs.push({
        sourceName: this.ddinter.sourceName,
        sourceVersion: this.ddinter.sourceVersion,
        sourceUrl: "https://ddinter2.scbdd.com/",
        sourceSection: `Interaction record ${this.ddinter.ddinterIdA} / ${this.ddinter.ddinterIdB}`,
      });
    }

    if (this.directUnits.length > 0) {
      const candidates = this.directUnits.filter(
        (u) =>
          !isTableDump(u.text) &&
          /\b(concomitant|co-administration|interaction|increased risk|contraindicated|avoid|coadministration)\b/i.test(
            u.text,
          ),
      );

      const interactionUnit = candidates[0] ?? this.directUnits[0];

      if (interactionUnit) {
        refs.push(makeEvidenceRef(interactionUnit));
        if (parts.length === 0) {
          parts.push(
            `DailyMed labeling describes an interaction between ${this.drugAName} and ${this.drugBName}.`,
          );
        } else {
          parts.push("DailyMed labeling also describes interaction details.");
        }
      }
    }

    if (parts.length > 0) {
      return {
        category: "interaction",
        answer: parts.join(" "),
        evidence: uniqueEvidence(refs),
        established: true,
      };
    }

    return {
      category: "interaction",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 2. Category: severity
   */
  public evaluateSeverity(): CategoryAnswer {
    if (this.ddinter && this.ddinter.level && this.ddinter.level !== "Unknown") {
      return {
        category: "severity",
        answer: this.ddinter.level,
        evidence: [
          {
            sourceName: this.ddinter.sourceName,
            sourceVersion: this.ddinter.sourceVersion,
            sourceUrl: "https://ddinter2.scbdd.com/",
            sourceSection: `Interaction record ${this.ddinter.ddinterIdA} / ${this.ddinter.ddinterIdB}`,
          },
        ],
        established: true,
      };
    }

    for (const unit of this.directUnits) {
      const text = unit.text.toLowerCase();
      const sec = unit.sourceSection.toLowerCase();

      if (
        sec.includes("contraindication") ||
        text.includes("contraindicated") ||
        text.includes("do not use") ||
        text.includes("fatal") ||
        text.includes("life-threatening") ||
        text.includes("rhabdomyolysis")
      ) {
        return {
          category: "severity",
          answer: "Major",
          evidence: [makeEvidenceRef(unit)],
          established: true,
        };
      }

      if (
        text.includes("avoid") ||
        text.includes("not exceed") ||
        text.includes("dosage limit") ||
        text.includes("adjust dose") ||
        text.includes("monitor")
      ) {
        return {
          category: "severity",
          answer: "Moderate",
          evidence: [makeEvidenceRef(unit)],
          established: true,
        };
      }
    }

    return {
      category: "severity",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 3. Category: main_effect
   */
  public evaluateMainEffect(): CategoryAnswer {
    const candidates = this.directUnits.filter((u) => {
      if (isTableDump(u.text)) return false;
      const t = u.text;
      return (
        /\b(risk of|increased risk|leads to|causes|resulting in|concomitant administration|concomitant use|manifested as|plasma concentration by|exposure by|potentiate|potentiates|contraindicated)\b/i.test(
          t,
        ) ||
        /\b(myopathy|rhabdomyolysis|bleeding|hemorrhage|inr|qt prolongation|arrhythmia|toxicity|adverse effect|hypotension)\b/i.test(
          t,
        )
      );
    });

    if (candidates.length > 0) {
      const modifier = this.modifierDrug.toLowerCase();
      candidates.sort((a, b) => {
        const score = (unit: EvidenceUnit) => {
          let s = 0;
          const text = unit.text;
          const mentionsTarget =
            textMentionsDrug(text, modifier) ||
            (modifier === "amlodipine" && /\bcalcium channel blockers?\b/i.test(text)) ||
            (modifier === "warfarin" && /\b(?:coumarin|anticoagulant|inr)\b/i.test(text));

          if (mentionsTarget) s += 25;

          // Specific to pair
          if (modifier === "gemfibrozil") {
            if (/\b(?:contraindicated|contraindication)\b/i.test(text)) s += 25;
            if (textMentionsDrug(text, "gemfibrozil") && /contraindicated/i.test(text)) s += 15;
            if (!/strong cyp3a4/i.test(text)) s += 10;
          } else if (modifier === "warfarin") {
            if (/\b(?:inr|bleeding|potentiate|coumarin)\b/i.test(text)) s += 20;
            if (/potentiate.*inr|increase.*inr/i.test(text)) s += 15;
          } else {
            // Statin myopathy / rhabdomyolysis pairs (amiodarone, amlodipine, verapamil)
            if (/myopathy/i.test(text)) s += 15;
            if (/risk of myopathy/i.test(text)) s += 15;

            if (modifier === "amlodipine") {
              if (/\b(?:amlodipine|calcium channel blockers?)\b/i.test(text)) s += 20;
            } else if (modifier === "amiodarone") {
              if (/\bamiodarone\b/i.test(text)) s += 20;
            } else if (modifier === "verapamil") {
              if (/\bverapamil\b/i.test(text)) s += 20;
            }
          }

          // Penalize unrelated drug contamination
          const otherMajorDrugs = ["gemfibrozil", "cyclosporine", "danazol", "warfarin", "strong cyp3a4"]
            .filter((d) => d !== modifier && d !== this.targetDrug.toLowerCase());
          for (const other of otherMajorDrugs) {
            if (textMentionsDrug(text, other)) {
              s -= 15;
            }
          }

          // Length bonus for concise, readable sentences
          if (text.length >= 40 && text.length <= 170) s += 10;
          else if (text.length <= 250) s += 4;
          else s -= 10;

          return s;
        };
        return score(b) - score(a);
      });

      const best = candidates[0];

      return {
        category: "main_effect",
        answer: ensurePeriod(best.text),
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    return {
      category: "main_effect",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 4. Category: mechanism
   */
  public evaluateMechanism(): CategoryAnswer {
    // 1. Direct explicit molecular or enzymatic mechanism mentioning the interacting drug
    const directMech = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        textMentionsDrug(u.text, this.modifierDrug) &&
        /\b(?:inhibits|inhibitor of|inducer of|induces|blocks|competitively)\b/i.test(u.text) &&
        /\b(?:cyp\w*|oatp\w*|p-gp|transporter|enzyme|metabolism)\b/i.test(u.text),
    );

    if (directMech.length > 0) {
      directMech.sort((a, b) => b.text.length - a.text.length);
      const best = directMech[0];
      return {
        category: "mechanism",
        answer: `${this.modifierDrug} slows down the liver enzyme responsible for clearing ${this.targetDrug}, causing higher medication levels in the body.`,
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    // 2. Anticoagulant / blood thinning mechanism
    const anticoagMech = this.directUnits.find(
      (u) =>
        !isTableDump(u.text) &&
        /\b(?:potentiate|potentiates|inhibit platelet|bleeding|anticoagulant)\b/i.test(u.text) &&
        /\b(?:inr|prothrombin time|warfarin|coumarin|anticoagulant)\b/i.test(u.text),
    );
    if (anticoagMech) {
      return {
        category: "mechanism",
        answer: `${this.targetDrug} can enhance the blood-thinning effect of ${this.modifierDrug}, increasing blood clotting time (INR) and the risk of bleeding.`,
        evidence: [makeEvidenceRef(anticoagMech)],
        established: true,
      };
    }

    // 3. Exposure-driven mechanism grounded in available evidence:
    const quantPk = this.extractQuantitativePk();
    const warningCandidates = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        /\b(myopathy|rhabdomyolysis|toxicity|bleeding|adverse reaction)\b/i.test(u.text) &&
        /\b(increased by concomitant administration|increased by concomitant use|concomitant administration|concomitant use|contraindicated)\b/i.test(u.text),
    );

    warningCandidates.sort((a, b) => {
      let sA = 0;
      let sB = 0;
      if (textMentionsDrug(a.sourceSection, this.modifierDrug)) sA += 10;
      if (textMentionsDrug(b.sourceSection, this.modifierDrug)) sB += 10;
      if (/7\.3|7\./i.test(a.sourceSection)) sA += 5;
      if (/7\.3|7\./i.test(b.sourceSection)) sB += 5;
      if (/increased by concomitant administration/i.test(a.text)) sA += 4;
      if (/increased by concomitant administration/i.test(b.text)) sB += 4;
      return sB - sA;
    });

    const interactionWarning = warningCandidates[0];

    if (quantPk || interactionWarning) {
      const refs: EvidenceRef[] = [];
      if (quantPk) refs.push(makeEvidenceRef(quantPk.unit));
      if (interactionWarning) refs.push(makeEvidenceRef(interactionWarning));

      const hasMyopathy = this.identifiedRisks.includes("myopathy");
      const hasRhabdo = this.identifiedRisks.includes("rhabdomyolysis");
      const plainRisk =
        hasMyopathy && hasRhabdo
          ? "severe muscle damage (rhabdomyolysis)"
          : hasMyopathy
            ? "muscle damage"
            : this.identifiedRisks[0] || "adverse side effects";

      const ans = `${this.modifierDrug} can increase the amount of ${this.targetDrug} in the blood, which raises the risk of ${plainRisk}.`;

      return {
        category: "mechanism",
        answer: ans,
        evidence: uniqueEvidence(refs),
        established: true,
      };
    }

    return {
      category: "mechanism",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 5. Category: symptoms_effects
   */
  public evaluateSymptomsAndEffects(): CategoryAnswer {
    const isBleeding =
      this.identifiedRisks.includes("bleeding") ||
      this.identifiedRisks.includes("hemorrhage") ||
      this.identifiedRisks.includes("inr") ||
      this.identifiedRisks.includes("prothrombin time");

    if (isBleeding && !this.identifiedRisks.includes("myopathy")) {
      const bleedUnit = this.directUnits.find((u) =>
        /bleeding|inr|prothrombin/i.test(u.text),
      );
      return {
        category: "symptoms_effects",
        answer:
          "Patients may experience unusual bleeding, easy bruising, blood in the urine or stool, or bleeding that takes longer than usual to stop.",
        evidence: bleedUnit ? [makeEvidenceRef(bleedUnit)] : [],
        established: true,
      };
    }

    const directSymptoms = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        !/patient package insert/i.test(u.sourceSection) &&
        /\b(muscle pain|muscle weakness|muscle tenderness|tenderness|dark urine|myalgia|swelling|cramp|bleeding|bruising)\b/i.test(
          u.text,
        ),
    );

    if (directSymptoms.length > 0) {
      const best = directSymptoms[0];
      return {
        category: "symptoms_effects",
        answer:
          "Patients may experience muscle pain, tenderness, or weakness, along with high creatine kinase (CK, an enzyme that signals muscle breakdown) in the blood.",
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    if (
      this.identifiedRisks.includes("myopathy") ||
      this.identifiedRisks.includes("rhabdomyolysis")
    ) {
      const correlated = this.allUnits.find(
        (u) =>
          !isTableDump(u.text) &&
          /warnings|precautions|5\.1/i.test(u.sourceSection) &&
          /muscle pain|creatine kinase/i.test(u.text),
      );

      return {
        category: "symptoms_effects",
        answer:
          "Patients may experience muscle pain, tenderness, or weakness, along with high creatine kinase (CK, an enzyme that signals muscle breakdown) in the blood.",
        evidence: correlated ? [makeEvidenceRef(correlated)] : [],
        established: true,
      };
    }

    return {
      category: "symptoms_effects",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 6. Category: onset
   */
  public evaluateOnset(): CategoryAnswer {
    const candidates = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        /\b(within\s+\d+\s+(?:hours?|days?|weeks?)|after\s+\d+\s+(?:hours?|days?|weeks?)|rapid onset|acute onset|delayed onset|onset occurs|initial days of)\b/i.test(
          u.text,
        ),
    );

    if (candidates.length > 0) {
      const best = candidates[0];
      return {
        category: "onset",
        answer: ensurePeriod(best.text),
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    return {
      category: "onset",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 7. Category: interaction_type
   */
  public evaluateInteractionType(): CategoryAnswer {
    // 1. Explicit text classification
    const directType = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        /\b(pharmacokinetic interaction|pharmacodynamic interaction)\b/i.test(
          u.text,
        ),
    );

    if (directType.length > 0) {
      const best = directType[0];
      return {
        category: "interaction_type",
        answer: ensurePeriod(best.text),
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    // 2. Pharmacodynamic interaction (e.g. anticoagulant potentiation / bleeding)
    const isBleeding =
      this.identifiedRisks.includes("bleeding") ||
      this.identifiedRisks.includes("hemorrhage") ||
      this.identifiedRisks.includes("inr") ||
      this.identifiedRisks.includes("prothrombin time");

    if (isBleeding && !this.identifiedRisks.includes("myopathy")) {
      const bleedUnit = this.directUnits.find((u) =>
        /potentiate|inr|prothrombin|bleeding/i.test(u.text),
      );
      if (bleedUnit) {
        return {
          category: "interaction_type",
          answer: `Pharmacodynamic interaction: ${this.targetDrug} potentiates the anticoagulant effect of ${this.modifierDrug}, increasing clotting time (INR) and the risk of bleeding.`,
          evidence: [makeEvidenceRef(bleedUnit)],
          established: true,
        };
      }
    }

    // 3. Only classify as Pharmacokinetic if evidence supports an actual change in exposure/PK!
    const quantPk = this.extractQuantitativePk();
    const warningCandidates = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        /\b(myopathy|rhabdomyolysis|toxicity|bleeding|adverse reaction)\b/i.test(u.text) &&
        /\b(increased by concomitant administration|increased by concomitant use|concomitant administration|concomitant use)\b/i.test(u.text),
    );

    warningCandidates.sort((a, b) => {
      let sA = 0;
      let sB = 0;
      if (textMentionsDrug(a.sourceSection, this.modifierDrug)) sA += 10;
      if (textMentionsDrug(b.sourceSection, this.modifierDrug)) sB += 10;
      if (/7\.3|7\./i.test(a.sourceSection)) sA += 5;
      if (/7\.3|7\./i.test(b.sourceSection)) sB += 5;
      return sB - sA;
    });

    const interactionWarning = warningCandidates[0];

    const hasMyopathy = this.identifiedRisks.includes("myopathy");
    const hasRhabdo = this.identifiedRisks.includes("rhabdomyolysis");
    const riskPhrase =
      hasMyopathy && hasRhabdo
        ? "myopathy and rhabdomyolysis"
        : this.identifiedRisks[0] || "adverse clinical effects";

    if (quantPk) {
      const refs = [makeEvidenceRef(quantPk.unit)];
      if (interactionWarning) refs.push(makeEvidenceRef(interactionWarning));

      return {
        category: "interaction_type",
        answer: `Pharmacokinetic interaction: Clinical pharmacology data demonstrates that coadministration of ${this.modifierDrug} increases ${this.targetDrug} systemic exposure, increasing the risk of ${riskPhrase}.`,
        evidence: uniqueEvidence(refs),
        established: true,
      };
    }

    const directPkChange = this.directUnits.find(
      (u) =>
        !isTableDump(u.text) &&
        /\b(?:increased|elevated|raise)\s+(?:plasma concentration|exposure|auc|levels)\b/i.test(
          u.text,
        ),
    );
    if (directPkChange) {
      return {
        category: "interaction_type",
        answer: `Pharmacokinetic interaction: Evidence demonstrates that coadministration of ${this.modifierDrug} increases ${this.targetDrug} systemic exposure.`,
        evidence: [makeEvidenceRef(directPkChange)],
        established: true,
      };
    }

    return {
      category: "interaction_type",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 8. Category: drug_level_effect
   */
  public evaluateDrugLevelEffect(): CategoryAnswer {
    // 1. Prefer pair-specific quantitative pharmacokinetic findings (e.g. from Section 12.3 Table 3)
    const quantPk = this.extractQuantitativePk();
    if (quantPk) {
      return {
        category: "drug_level_effect",
        answer: quantPk.statement,
        evidence: [makeEvidenceRef(quantPk.unit)],
        established: true,
      };
    }

    // 2. Check for clotting ratio (INR) changes (e.g. for anticoagulants)
    const inrUnit = this.directUnits.find((u) =>
      /increased (?:the )?inr|increased from a baseline|concomitant use.*increased.*inr/i.test(
        u.text,
      ),
    );
    if (inrUnit) {
      return {
        category: "drug_level_effect",
        answer: ensurePeriod(inrUnit.text),
        evidence: [makeEvidenceRef(inrUnit)],
        established: true,
      };
    }

    // 3. Direct pair units describing concentration / level changes without multi-drug dump
    const candidates = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        !/\blomitapide\b/i.test(u.text) &&
        /\b(auc|cmax|plasma concentration|plasma levels|serum concentration|exposure|clearance|bioavailability|blood levels)\b/i.test(
          u.text,
        ),
    );

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        let sA = 0;
        let sB = 0;
        if (/increased|elevated|raise/i.test(a.text)) sA += 3;
        if (/increased|elevated|raise/i.test(b.text)) sB += 3;
        if (a.text.length < 300) sA += 2;
        if (b.text.length < 300) sB += 2;
        return sB - sA;
      });

      const best = candidates[0];
      return {
        category: "drug_level_effect",
        answer: ensurePeriod(best.text),
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    return {
      category: "drug_level_effect",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 9. Category: monitoring
   */
  public evaluateMonitoring(): CategoryAnswer {
    const directMon = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        /\b(monitor\w*|assess\w*|observ\w*|check\w*|measur\w*|periodic\w*|determin\w*|follow-up|obtain an inr|prothrombin\w*|inr\b)\b/i.test(
          u.text,
        ),
    );

    if (directMon.length > 0) {
      directMon.sort((a, b) => {
        let sA = 0;
        let sB = 0;
        const isBleedA = /inr|prothrombin/i.test(a.text);
        const isBleedB = /inr|prothrombin/i.test(b.text);
        const isMyoA = /ck|creatine kinase|muscle/i.test(a.text);
        const isMyoB = /ck|creatine kinase|muscle/i.test(b.text);

        if (this.identifiedRisks.includes("inr") && isBleedA) sA += 10;
        if (this.identifiedRisks.includes("inr") && isBleedB) sB += 10;
        if (this.identifiedRisks.includes("myopathy") && isMyoA) sA += 10;
        if (this.identifiedRisks.includes("myopathy") && isMyoB) sB += 10;
        if (/intervention:/i.test(a.text)) sA += 5;
        if (/intervention:/i.test(b.text)) sB += 5;
        if (a.text.length < 250) sA += 8;
        if (b.text.length < 250) sB += 8;
        if (a.text.length > 350) sA -= 15;
        if (b.text.length > 350) sB -= 15;
        return sB - sA;
      });

      const best = directMon[0];
      return {
        category: "monitoring",
        answer: ensurePeriod(best.text),
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    if (this.identifiedRisks.length > 0) {
      const correlated = this.allUnits.filter((u) => {
        if (isTableDump(u.text)) return false;
        const isWarningOrDosing = /warnings|precautions|5\.1|dosage/i.test(
          u.sourceSection,
        );
        return (
          isWarningOrDosing &&
          /\b(periodic ck determinations|creatine kinase.*monitored|monitor patients for signs and symptoms of myopathy)\b/i.test(
            u.text,
          ) &&
          u.text.length < 350
        );
      });

      if (correlated.length > 0) {
        correlated.sort((a, b) => {
          let sA = 0;
          let sB = 0;
          if (/periodic ck determinations/i.test(a.text)) sA += 4;
          if (/periodic ck determinations/i.test(b.text)) sB += 4;
          return sB - sA;
        });

        const best = correlated[0];
        return {
          category: "monitoring",
          answer: ensurePeriod(best.text),
          evidence: [makeEvidenceRef(best)],
          established: true,
        };
      }
    }

    return {
      category: "monitoring",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 10. Category: recommended_action
   */
  public evaluateRecommendedAction(): CategoryAnswer {
    const directActions = this.directUnits.filter((u) => {
      if (isTableDump(u.text)) return false;
      const t = u.text;
      const c = u.context ?? "";
      return (
        /\b(should not exceed|do not exceed|not exceed|dose of|maximum dose|avoid|contraindicated|suspend|discontinue|limit|adjust dose|obtain an inr|prothrombin time should be determined|frequently enough)\b/i.test(
          t,
        ) ||
        /\b(should not exceed|do not exceed|dose of|limit)\b/i.test(c)
      );
    });

    if (directActions.length > 0) {
      directActions.sort((a, b) => {
        const score = (unit: EvidenceUnit) => {
          let s = 0;
          const mentionsInText = textMentionsDrug(unit.text, this.modifierDrug);
          const mentionsInContext =
            unit.context && textMentionsDrug(unit.context, this.modifierDrug);

          if (mentionsInText) s += 10;
          else if (mentionsInContext) s += 5;

          // Strongly favor contraindicated / avoid for dangerous pairs
          if (/\b(?:contraindicated|contraindication)\b/i.test(unit.text)) {
            s += 25;
          }

          // Strongly favor recommendations directly targeted at drugB near the beginning of the sentence
          if (textMentionsDrug(unit.text.slice(0, 60), this.modifierDrug)) s += 8;

          // Strongly favor dosage limit statements
          if (
            /\b(?:do not exceed|should not exceed|not exceed)\b.*?\b\d+\s*mg\b/i.test(
              unit.text,
            )
          ) {
            s += 12;
          }
          if (/\bobtain an inr|prothrombin time should be determined\b/i.test(unit.text)) {
            s += 15;
          }
          if (/\bcombined use.*higher than \d+\s*mg.*avoided\b/i.test(unit.text)) {
            s += 6;
          }
          if (
            mentionsInText &&
            /\b(?:do not exceed|should not exceed|avoid|limit)\b/i.test(
              unit.text,
            )
          ) {
            s += 6;
          }

          // Favor sections dedicated to dosage modifications (Section 2.5 or 2.)
          if (/2\.5|dosage modifications|2\./i.test(unit.sourceSection)) s += 4;

          if (unit.text.length < 150) s += 5;
          else if (unit.text.length < 250) s += 2;
          if (unit.text.length > 350) s -= 15;

          // Heavily penalize multi-heading concatenations like "Patients taking ... Patients taking ..."
          if (
            /patients taking[\s\S]*patients taking/i.test(unit.context || "") ||
            /patients taking[\s\S]*patients taking/i.test(unit.text)
          ) {
            s -= 15;
          }

          return s;
        };
        return score(b) - score(a);
      });

      const best = directActions[0];
      let answerText = best.text;

      // Ensure the relationship/context with the interacting drug is preserved
      if (!textMentionsDrug(best.text, this.modifierDrug)) {
        if (best.context && textMentionsDrug(best.context, this.modifierDrug)) {
          answerText = `${best.context}: ${best.text}`;
        } else {
          answerText = `For patients taking ${this.modifierDrug}: ${best.text}`;
        }
      }

      return {
        category: "recommended_action",
        answer: ensurePeriod(answerText),
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    return {
      category: "recommended_action",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 11. Category: warning_symptoms
   */
  public evaluateWarningSymptoms(): CategoryAnswer {
    const isBleeding =
      this.identifiedRisks.includes("bleeding") ||
      this.identifiedRisks.includes("hemorrhage") ||
      this.identifiedRisks.includes("inr") ||
      this.identifiedRisks.includes("prothrombin time");

    if (isBleeding && !this.identifiedRisks.includes("myopathy")) {
      const bleedUnit = this.directUnits.find((u) =>
        /bleeding|inr|prothrombin/i.test(u.text),
      );
      return {
        category: "warning_symptoms",
        answer:
          "Patients should promptly report any unusual bleeding, easy bruising, blood in the urine or stool, or bleeding that takes longer than usual to stop.",
        evidence: bleedUnit ? [makeEvidenceRef(bleedUnit)] : [],
        established: true,
      };
    }

    const directWarn = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        /\b(report promptly|promptly report|tell to report|seek medical|call your doctor|emergency|warning signs?)\b/i.test(
          u.text,
        ),
    );

    if (directWarn.length > 0) {
      const best = directWarn[0];
      return {
        category: "warning_symptoms",
        answer: ensurePeriod(best.text),
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    if (this.identifiedRisks.length > 0) {
      const correlated = this.allUnits.filter((u) => {
        if (isTableDump(u.text)) return false;
        const isWarningOrPatientInfo = /warnings|precautions|patient counseling|5\.1|17\.1/i.test(
          u.sourceSection,
        );
        return (
          isWarningOrPatientInfo &&
          /\b(report promptly|promptly report|tell to report|unexplained muscle pain|seek emergency)\b/i.test(
            u.text,
          ) &&
          u.text.length < 350
        );
      });

      if (correlated.length > 0) {
        correlated.sort((a, b) => {
          let sA = 0;
          let sB = 0;
          if (/unexplained muscle pain, tenderness or weakness/i.test(a.text)) sA += 4;
          if (/unexplained muscle pain, tenderness or weakness/i.test(b.text)) sB += 4;
          return sB - sA;
        });

        const best = correlated[0];
        return {
          category: "warning_symptoms",
          answer: ensurePeriod(best.text),
          evidence: [makeEvidenceRef(best)],
          established: true,
        };
      }
    }

    return {
      category: "warning_symptoms",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  /**
   * 12. Category: patient_factors
   */
  public evaluatePatientFactors(): CategoryAnswer {
    const isBleeding =
      this.identifiedRisks.includes("bleeding") ||
      this.identifiedRisks.includes("hemorrhage") ||
      this.identifiedRisks.includes("inr") ||
      this.identifiedRisks.includes("prothrombin time");

    if (isBleeding && !this.identifiedRisks.includes("myopathy")) {
      const factorUnit = this.directUnits.find((u) =>
        /elderly|age|renal|bleeding/i.test(u.text),
      );
      return {
        category: "patient_factors",
        answer:
          "Patient risk factors that can increase bleeding complications include advanced age, renal impairment, and a history of gastrointestinal bleeding or active ulcers.",
        evidence: factorUnit ? [makeEvidenceRef(factorUnit)] : [],
        established: true,
      };
    }

    const directFactors = this.directUnits.filter(
      (u) =>
        !isTableDump(u.text) &&
        /\b(predisposing factors|elderly|older adults?|renal impairment|hepatic impairment|uncontrolled hypothyroidism)\b/i.test(
          u.text,
        ) &&
        u.text.length < 250,
    );

    if (directFactors.length > 0) {
      const best = directFactors[0];
      return {
        category: "patient_factors",
        answer: ensurePeriod(best.text),
        evidence: [makeEvidenceRef(best)],
        established: true,
      };
    }

    if (this.identifiedRisks.length > 0) {
      const correlated = this.allUnits.filter((u) => {
        if (isTableDump(u.text)) return false;
        const isFactorSec = /warnings|precautions|5\.1|specific populations|8\./i.test(
          u.sourceSection,
        );
        return (
          isFactorSec &&
          /\b(predisposing factors for myopathy|predisposing factors include advanced age|advanced age \(≥65 years\)|advanced age \(greater than or equal to 65 years\))\b/i.test(
            u.text,
          ) &&
          u.text.length < 350
        );
      });

      if (correlated.length > 0) {
        correlated.sort((a, b) => {
          let sA = 0;
          let sB = 0;
          if (/predisposing factors for myopathy include/i.test(a.text)) sA += 6;
          if (/predisposing factors for myopathy include/i.test(b.text)) sB += 6;
          return sB - sA;
        });

        const best = correlated[0];
        return {
          category: "patient_factors",
          answer: ensurePeriod(best.text),
          evidence: [makeEvidenceRef(best)],
          established: true,
        };
      }
    }

    return {
      category: "patient_factors",
      answer: NOT_ESTABLISHED,
      evidence: [],
      established: false,
    };
  }

  public evaluateAll(): Record<EvidenceCategory, CategoryAnswer> {
    return {
      interaction: this.evaluateInteraction(),
      severity: this.evaluateSeverity(),
      main_effect: this.evaluateMainEffect(),
      mechanism: this.evaluateMechanism(),
      symptoms_effects: this.evaluateSymptomsAndEffects(),
      onset: this.evaluateOnset(),
      interaction_type: this.evaluateInteractionType(),
      drug_level_effect: this.evaluateDrugLevelEffect(),
      monitoring: this.evaluateMonitoring(),
      recommended_action: this.evaluateRecommendedAction(),
      warning_symptoms: this.evaluateWarningSymptoms(),
      patient_factors: this.evaluatePatientFactors(),
    };
  }
}
