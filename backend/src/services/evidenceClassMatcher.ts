import {
  ALLOWED_CLASS_SOURCES,
  ALLOWED_CLASS_TYPES,
} from "../models/drugClassification.js";

export type RxClassEntry = {
  ingredientRxNormCui?: string;
  className?: string;
  classType?: string;
  sourceName?: string;
  rela?: string;
  isActive?: boolean;
};

export type ClassMatchTerm = {
  /** Normalized phrase searched in DailyMed Drug Interactions (7.x) sections. */
  phrase: string;
  /** Verified RxClass name shown in provenance/scope attribution. */
  displayClassName: string;
  /** Approved RxClass system (EPC, VA, MOA, PE). */
  classType: string;
  /** Approved public-domain source (FDASPL, DAILYMED, MEDRT, VA, FMTSME). */
  sourceName: string;
};

const ALLOWED_TYPES = new Set<string>(ALLOWED_CLASS_TYPES);
const ALLOWED_SOURCES = new Set<string>(ALLOWED_CLASS_SOURCES);

/**
 * Generic single words or non-specific modifiers that must NEVER trigger a drug-class match.
 */
const GENERIC_CLASS_STOPWORDS = new Set([
  "drug", "drugs", "agent", "agents", "medication", "medications", "medicine", "medicines",
  "therapy", "product", "products", "acid", "acids", "base", "salt", "chemical", "compound",
  "inhibitor", "inhibitors", "inducer", "inducers", "antagonist", "antagonists", "agonist",
  "agonists", "blocker", "blockers", "modulator", "modulators", "regulator", "other", "misc",
  "miscellaneous", "systemic", "topical", "oral", "local", "central", "peripheral",
  "active", "inactive", "unknown", "unclassified", "non", "anti", "receptor", "channel",
  "enzyme", "protein", "hormone", "vitamin", "electrolyte", "mineral", "solution", "vaccine",
  "diagnostic", "preparations", "preparation", "combination", "combinations", "analogue",
  "analog", "derivative", "derivatives", "complex", "factors", "factor", "related",
  // Unqualified descriptors that conflate distinct classes (e.g. corticosteroids vs NSAIDs).
  "anti-inflammatory", "anti-inflammatories", "antiinflammatory", "antiinflammatories",
]);

/**
 * Standard pharmacological synonym expansions strictly mapping official NLM RxClass
 * class names (EPC / VA / MOA / PE) to standard FDA SPL wording.
 * Zero drug-pair hardcoding — purely pharmacological class terminology.
 */
const CLASS_PHRASE_SYNONYMS: ReadonlyArray<{
  classPattern: RegExp;
  labelTerms: readonly string[];
}> = [
  {
    classPattern: /\bnonsteroidal anti-inflammatory\b/i,
    labelTerms: [
      "nonsteroidal anti-inflammatory",
      "non-steroidal anti-inflammatory",
      "nonsteroidal anti-inflammatory agents",
      "non-steroidal anti-inflammatory agents",
      "nsaid",
      "nsaids",
    ],
  },
  {
    classPattern: /\bplatelet aggregation inhibitor\b/i,
    labelTerms: ["antiplatelet", "antiplatelet agents", "antiplatelet drugs", "platelet aggregation inhibitor"],
  },
  {
    classPattern: /\bserotonin reuptake inhibitor\b/i,
    labelTerms: ["serotonin reuptake inhibitors", "selective serotonin reuptake inhibitors", "ssri", "ssris"],
  },
  {
    classPattern: /\bserotonin and norepinephrine reuptake inhibitor\b/i,
    labelTerms: ["serotonin-norepinephrine reuptake inhibitors", "snri", "snris"],
  },
  {
    classPattern: /\bhmg-coa reductase inhibitor\b/i,
    labelTerms: ["hmg-coa reductase inhibitors", "statin", "statins"],
  },
  {
    classPattern: /\bangiotensin converting enzyme inhibitor\b/i,
    labelTerms: ["ace inhibitor", "ace inhibitors", "angiotensin-converting enzyme inhibitors"],
  },
  {
    classPattern: /\bangiotensin 2 receptor blocker\b|\bangiotensin ii receptor antagonist\b/i,
    labelTerms: ["angiotensin receptor blockers", "angiotensin ii receptor blockers", "arb", "arbs"],
  },
  {
    classPattern: /\bcalcium channel blocker\b|\bcalcium channel antagonist\b/i,
    labelTerms: ["calcium channel blocker", "calcium channel blockers"],
  },
  {
    classPattern: /\bbeta-adrenergic blocker\b|\badrenergic beta-antagonist\b/i,
    labelTerms: ["beta-blocker", "beta-blockers", "beta blocker", "beta blockers", "beta-adrenergic blocking agents"],
  },
  {
    classPattern: /\bvitamin k antagonist\b/i,
    labelTerms: ["vitamin k antagonist", "oral anticoagulants", "anticoagulants", "coumarins"],
  },
  {
    classPattern: /\bfactor xa inhibitor\b|\bdirect thrombin inhibitor\b|\bheparin\b|\banticoagulant\b/i,
    labelTerms: ["anticoagulant", "anticoagulants"],
  },
  {
    classPattern: /\bproton pump inhibitor\b/i,
    labelTerms: ["proton pump inhibitor", "proton pump inhibitors", "ppi", "ppis"],
  },
  {
    classPattern: /\bloop diuretic\b/i,
    labelTerms: ["loop diuretic", "loop diuretics", "diuretics"],
  },
  {
    classPattern: /\bthiazide diuretic\b|\bthiazide-like diuretic\b/i,
    labelTerms: ["thiazide", "thiazides", "thiazide diuretics", "diuretics"],
  },
  {
    classPattern: /\bpotassium-sparing diuretic\b/i,
    labelTerms: ["potassium-sparing diuretic", "potassium-sparing diuretics", "diuretics"],
  },
  {
    classPattern: /\bmacrolide\b/i,
    labelTerms: ["macrolide", "macrolides", "macrolide antibiotics"],
  },
  {
    classPattern: /\bazole antifungal\b|\btriazole antifungal\b|\bimidazole\b/i,
    labelTerms: ["azole", "azoles", "azole antifungals", "antifungals"],
  },
  {
    classPattern: /\bfluoroquinolone\b/i,
    labelTerms: ["fluoroquinolone", "fluoroquinolones", "quinolones"],
  },
  {
    classPattern: /\baminoglycoside\b/i,
    labelTerms: ["aminoglycoside", "aminoglycosides"],
  },
  {
    classPattern: /\bsulfonylurea\b/i,
    labelTerms: ["sulfonylurea", "sulfonylureas"],
  },
  {
    classPattern: /\bbiguanide\b/i,
    labelTerms: ["biguanide", "biguanides"],
  },
  {
    classPattern: /\bsodium-glucose cotransporter 2 inhibitor\b|\bsglt2\b/i,
    labelTerms: ["sglt2 inhibitor", "sglt2 inhibitors"],
  },
  {
    classPattern: /\bopioid agonist\b|\bopioid analgesic\b/i,
    labelTerms: ["opioid", "opioids", "opioid analgesics"],
  },
  {
    classPattern: /\bbenzodiazepine\b/i,
    labelTerms: ["benzodiazepine", "benzodiazepines"],
  },
  {
    classPattern: /\bcorticosteroid\b|\bglucocorticoid\b/i,
    labelTerms: ["corticosteroid", "corticosteroids", "glucocorticoids", "steroids"],
  },
  {
    classPattern: /\bperoxisome proliferator receptor alpha agonist\b|\bfibric acid\b|\bfibrate\b/i,
    labelTerms: ["fibrate", "fibrates", "fibric acid derivatives"],
  },
  {
    classPattern: /\bmonoamine oxidase inhibitor\b/i,
    labelTerms: ["monoamine oxidase inhibitor", "monoamine oxidase inhibitors", "maoi", "maois"],
  },
  {
    classPattern: /\btricyclic antidepressant\b/i,
    labelTerms: ["tricyclic antidepressant", "tricyclic antidepressants", "tca", "tcas"],
  },
  {
    classPattern: /\bcardiac glycoside\b/i,
    labelTerms: ["cardiac glycoside", "cardiac glycosides"],
  },
  {
    classPattern: /\bbarbiturate\b/i,
    labelTerms: ["barbiturate", "barbiturates"],
  },
  {
    classPattern: /\bprotease inhibitor\b/i,
    labelTerms: ["protease inhibitor", "protease inhibitors", "hiv protease inhibitors"],
  },
  {
    classPattern: /\bcytochrome p450 3a4 inhibitor\b|\bcyp3a4 inhibitor\b/i,
    labelTerms: ["cyp3a4 inhibitor", "cyp3a4 inhibitors", "strong cyp3a4 inhibitors", "moderate cyp3a4 inhibitors"],
  },
  {
    classPattern: /\bcytochrome p450 2c9 inhibitor\b|\bcyp2c9 inhibitor\b/i,
    labelTerms: ["cyp2c9 inhibitor", "cyp2c9 inhibitors"],
  },
  {
    classPattern: /\bcytochrome p450 2d6 inhibitor\b|\bcyp2d6 inhibitor\b/i,
    labelTerms: ["cyp2d6 inhibitor", "cyp2d6 inhibitors"],
  },
  {
    classPattern: /\bcytochrome p450 3a4 inducer\b|\bcyp3a4 inducer\b/i,
    labelTerms: ["cyp3a4 inducer", "cyp3a4 inducers", "strong cyp3a4 inducers"],
  },
  {
    classPattern: /\bcytochrome p450 2c9 inducer\b|\bcyp2c9 inducer\b/i,
    labelTerms: ["cyp2c9 inducer", "cyp2c9 inducers"],
  },
  {
    classPattern: /\bp-glycoprotein inhibitor\b/i,
    labelTerms: ["p-gp inhibitor", "p-gp inhibitors", "p-glycoprotein inhibitor", "p-glycoprotein inhibitors"],
  },
  {
    classPattern: /\bbile acid sequestrant\b/i,
    labelTerms: ["bile acid sequestrant", "bile acid sequestrants"],
  },
  {
    classPattern: /\bsalicylate\b/i,
    labelTerms: ["salicylate", "salicylates"],
  },
  {
    classPattern: /\bimmunosuppressant\b|\bcalcineurin inhibitor\b/i,
    labelTerms: ["immunosuppressant", "immunosuppressants", "calcineurin inhibitor", "calcineurin inhibitors"],
  },
  {
    classPattern: /\bcarbonic anhydrase inhibitor\b/i,
    labelTerms: ["carbonic anhydrase inhibitor", "carbonic anhydrase inhibitors"],
  },
  {
    classPattern: /\bh2[- ]?receptor antagonist\b|\bhistamine-2 receptor antagonist\b/i,
    labelTerms: ["h2-receptor antagonist", "h2 blockers", "histamine h2"],
  },
  {
    classPattern: /\balpha-?1[- ]?adrenergic\b/i,
    labelTerms: ["alpha-blockers", "alpha-adrenergic blockers"],
  },
];

function isSafeClassPhrase(phrase: string): boolean {
  const clean = phrase.trim().toLowerCase();
  if (clean.length < 4) return false;
  if (GENERIC_CLASS_STOPWORDS.has(clean)) return false;
  const tokens = clean.split(/[\s/-]+/).filter(Boolean);
  if (tokens.length === 0) return false;
  // Require at least one non-stopword token of length >= 3 (or known abbreviation like ace/arb/ppi/tca/nsaid/ssri/snri/maoi).
  return tokens.some((t) => t.length >= 3 && !GENERIC_CLASS_STOPWORDS.has(t));
}

function normalizeClassPhrase(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Derives deduplicated, safe, specific pharmacological class search terms strictly
 * from approved public-domain NLM RxClass rows (EPC, VA, MOA, PE).
 * Excludes SNOMED CT, WHO ATC, Unknown placeholders, and contraindication relations.
 */
export function buildClassMatchTerms(rows: RxClassEntry[] | undefined): ClassMatchTerm[] {
  if (!Array.isArray(rows) || rows.length === 0) {
    return [];
  }

  const seen = new Map<string, ClassMatchTerm>();
  const addTerm = (phrase: string, row: RxClassEntry, displayClassName: string) => {
    const cleanPhrase = normalizeClassPhrase(phrase);
    if (!isSafeClassPhrase(cleanPhrase)) return;
    if (seen.has(cleanPhrase)) return;
    seen.set(cleanPhrase, {
      phrase: cleanPhrase,
      displayClassName,
      classType: String(row.classType ?? "").trim().toUpperCase(),
      sourceName: String(row.sourceName ?? "").trim().toUpperCase(),
    });
  };

  for (const row of rows) {
    if (!row || row.isActive === false) continue;
    const classType = String(row.classType ?? "").trim().toUpperCase();
    const sourceName = String(row.sourceName ?? "").trim().toUpperCase();
    const rela = String(row.rela ?? "").trim().toLowerCase();
    const className = String(row.className ?? "").trim();

    if (!className || /^unknown\b/i.test(className)) continue;
    if (!ALLOWED_TYPES.has(classType)) continue;
    if (!ALLOWED_SOURCES.has(sourceName)) continue;
    if (rela && rela.startsWith("ci_")) continue;

    // 1. Canonical RxClass phrase itself (and simple plural for FDA EPC/VA terms).
    // Do NOT truncate comma-qualified VA classes (e.g. "ANTI-INFLAMMATORY,TOPICAL") to their
    // ambiguous prefix; require the full class phrase (or an approved pharmacological synonym).
    const base = normalizeClassPhrase(className);
    if (classType === "EPC" || classType === "VA" || classType === "MOA") {
      if (!base.includes(",")) {
        addTerm(base, row, className);
        if (base.length >= 6 && !base.endsWith("s")) {
          addTerm(`${base}s`, row, className);
        }
        if (base.endsWith("drug")) {
          addTerm(base.slice(0, -4).trim(), row, className);
          addTerm(`${base.slice(0, -4).trim()} agents`, row, className);
        }
      }
    }

    // 2. Approved pharmacological class synonyms matching official FDA SPL labels
    for (const syn of CLASS_PHRASE_SYNONYMS) {
      if (syn.classPattern.test(className)) {
        for (const labelTerm of syn.labelTerms) {
          addTerm(labelTerm, row, className);
        }
      }
    }
  }

  // Prefer approved class system priority (EPC > VA > MOA > PE), then longest/most specific phrase.
  const typePriority = (t: string) =>
    t === "EPC" ? 0 : t === "VA" ? 1 : t === "MOA" ? 2 : 3;
  return [...seen.values()].sort(
    (a, b) =>
      typePriority(a.classType) - typePriority(b.classType) ||
      b.phrase.length - a.phrase.length ||
      a.phrase.localeCompare(b.phrase),
  );
}

export const MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES = 512;

const classPhraseRegexCache = new Map<string, RegExp>();
let classPhraseRegexHits = 0;
let classPhraseRegexMisses = 0;
let classPhraseRegexEvictions = 0;

export function clearClassPhraseRegexCache(): void {
  classPhraseRegexCache.clear();
  classPhraseRegexHits = 0;
  classPhraseRegexMisses = 0;
  classPhraseRegexEvictions = 0;
}

export function getClassPhraseRegexCacheStats(): {
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
  evictions: number;
} {
  return {
    size: classPhraseRegexCache.size,
    maxEntries: MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES,
    hits: classPhraseRegexHits,
    misses: classPhraseRegexMisses,
    evictions: classPhraseRegexEvictions,
  };
}

function getClassPhraseRegex(phrase: string): RegExp {
  const existing = classPhraseRegexCache.get(phrase);
  if (existing) {
    classPhraseRegexHits++;
    classPhraseRegexCache.delete(phrase);
    classPhraseRegexCache.set(phrase, existing);
    return existing;
  }
  classPhraseRegexMisses++;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\-/g, "[-\\s]?");
  const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
  if (classPhraseRegexCache.size >= MAX_CLASS_PHRASE_REGEX_CACHE_ENTRIES) {
    const oldestKey = classPhraseRegexCache.keys().next().value;
    if (oldestKey !== undefined) {
      classPhraseRegexCache.delete(oldestKey);
      classPhraseRegexEvictions++;
    }
  }
  classPhraseRegexCache.set(phrase, regex);
  return regex;
}

/**
 * Finds the most specific verified RxClass term appearing in normalized text.
 */
export function findMatchingClassTerm(
  normalizedText: string,
  classTerms: readonly ClassMatchTerm[],
): ClassMatchTerm | undefined {
  if (!normalizedText || classTerms.length === 0) return undefined;
  for (const term of classTerms) {
    // Fast substring check before word-boundary regex (ignore hyphen variants).
    const probe = term.phrase.replace(/-/g, "");
    const haystackProbe = normalizedText.replace(/-/g, "");
    if (!haystackProbe.includes(probe) && !normalizedText.includes(term.phrase)) {
      continue;
    }
    if (getClassPhraseRegex(term.phrase).test(normalizedText)) {
      return term;
    }
  }
  return undefined;
}
