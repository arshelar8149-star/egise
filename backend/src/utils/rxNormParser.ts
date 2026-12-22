/**
 * Official RxNorm Dose Forms (TTY = DF) from the National Library of Medicine (NLM).
 * Sorted by string length descending to ensure specific composite terms match before simpler ones.
 */
export const RXNORM_DOSE_FORMS = [
  "Chewable Extended Release Oral Tablet",
  "Powder for Intravesical Suspension",
  "Powder for Pyelocalyceal Solution",
  "Mucous Membrane Topical Solution",
  "Powder for Intravesical Solution",
  "Ophthalmic Irrigation Solution",
  "Extended Release Oral Capsule",
  "Delayed Release Oral Granules",
  "Extended Release Oral Tablet",
  "Delayed Release Oral Capsule",
  "Granules for Oral Suspension",
  "Delayed Release Oral Tablet",
  "Extended Release Suspension",
  "Disintegrating Oral Tablet",
  "Granules for Oral Solution",
  "Powder for Oral Suspension",
  "Tablet for Oral Suspension",
  "Powder for Nasal Solution",
  "Intraperitoneal Solution",
  "Effervescent Oral Tablet",
  "Powder for Oral Solution",
  "Intratracheal Suspension",
  "Metered Dose Nasal Spray",
  "Intravesical Suspension",
  "Injectable Suspension",
  "Medicated Liquid Soap",
  "Ophthalmic Suspension",
  "Topical Liquefied Gas",
  "Inhalation Suspension",
  "Intravesical Solution",
  "Urethral Suppository",
  "Metered Dose Inhaler",
  "Ophthalmic Solution",
  "Ophthalmic Ointment",
  "Irrigation Solution",
  "Injectable Solution",
  "Inhalation Solution",
  "Intrauterine System",
  "Medicated Bar Soap",
  "Rectal Suppository",
  "Transdermal System",
  "Gas for Inhalation",
  "Dry Powder Inhaler",
  "Topical Suspension",
  "Medicated Shampoo",
  "Inhalation Powder",
  "Sublingual Tablet",
  "Prefilled Syringe",
  "Sublingual Powder",
  "Topical Ointment",
  "Topical Solution",
  "Vaginal Ointment",
  "Inhalation Spray",
  "Ophthalmic Spray",
  "Chewable Tablet",
  "Oral Suspension",
  "Otic Suspension",
  "Rectal Ointment",
  "Rectal Solution",
  "Injectable Foam",
  "Medicated Patch",
  "Sublingual Film",
  "Nasal Inhalant",
  "Nasal Solution",
  "Ophthalmic Gel",
  "Topical Lotion",
  "Topical Powder",
  "Medicated Tape",
  "Vaginal Insert",
  "Vaginal System",
  "Vaginal Cream",
  "Oral Solution",
  "Otic Solution",
  "Topical Cream",
  "Oral Granules",
  "Mucosal Spray",
  "Topical Spray",
  "Oral Ointment",
  "Medicated Pad",
  "Buccal Tablet",
  "Auto-Injector",
  "Vaginal Foam",
  "Oral Capsule",
  "Rectal Cream",
  "Rectal Spray",
  "Oral Lozenge",
  "Powder Spray",
  "Topical Foam",
  "Drug Implant",
  "Pen Injector",
  "Jet Injector",
  "Nasal Powder",
  "Vaginal Film",
  "Vaginal Gel",
  "Nasal Spray",
  "Topical Oil",
  "Oral Tablet",
  "Rectal Foam",
  "Oral Pellet",
  "Topical Gel",
  "Oral Powder",
  "Chewing Gum",
  "Buccal Film",
  "Toothpaste",
  "Oral Cream",
  "Oral Wafer",
  "Oral Spray",
  "Rectal Gel",
  "Oral Paste",
  "Mouthwash",
  "Nasal Gel",
  "Oral Foam",
  "Cartridge",
  "Injection",
  "Oral Film",
  "Oral Gel",
  "Douche",
  "Enema",
  "Paste",
  "Pack",
] as const;

export type DosageFormCategory =
  | "Tablet"
  | "Capsule"
  | "Injection"
  | "Solution"
  | "Suspension"
  | "Syrup"
  | "Cream"
  | "Ointment"
  | "Gel"
  | "Eye drops"
  | "Ear drops"
  | "Nasal spray"
  | "Inhaler"
  | "Patch"
  | "Suppository"
  | "Powder"
  | "Granules"
  | "Lozenge"
  | "Other";

export type ParsedIngredient = {
  name: string;
  strength?: string;
};

export type ParsedRxNormConcept = {
  cleanDrugName?: string;
  dosageForm?: string;
  dosageFormCategory?: DosageFormCategory;
  route?: string;
  strength?: string;
  rawDoseForm?: string;
  ingredients?: ParsedIngredient[];
};

const SINGLE_SEGMENT_STRENGTH_RE =
  /\s+(\d+(?:\.\d+)?\s*(?:MG|ML|UNT|MEQ|ACTUAT|MCG|UG|GM|%|HR|BAU|AU|SQ-U)(?:\/(?:\d+(?:\.\d+)?\s*)?(?:ML|ACTUAT|HR|MG|GM|DOSE))?)$/i;

/**
 * Parses multi-ingredient combination products separated by " / " (preserving unit
 * slashes like "MG/ML"). Returns undefined if the string does not represent a valid
 * multi-ingredient RxNorm concept.
 */
function parseCombinationSegments(beforeDf: string): {
  ingredients: ParsedIngredient[];
  combinedStrength?: string;
} | undefined {
  if (!/\s\/\s/.test(beforeDf)) {
    return undefined;
  }

  const rawSegments = beforeDf
    .split(/\s+\/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (rawSegments.length < 2) {
    return undefined;
  }

  const ingredients: ParsedIngredient[] = [];
  const strengths: string[] = [];

  for (let i = 0; i < rawSegments.length; i++) {
    let seg = rawSegments[i];
    if (i === 0) {
      seg = seg.replace(/^(?:\d+(?:\.\d+)?\s*(?:ML|L)\s+)/i, "").trim();
    }
    const m = seg.match(SINGLE_SEGMENT_STRENGTH_RE);
    if (m) {
      const ingName = seg.slice(0, m.index).trim();
      const ingStrength = m[1].trim();
      if (!ingName) return undefined;
      ingredients.push({ name: ingName, strength: ingStrength });
      strengths.push(ingStrength);
    } else {
      ingredients.push({ name: seg });
    }
  }

  return {
    ingredients,
    combinedStrength:
      strengths.length === rawSegments.length
        ? strengths.join(" / ")
        : undefined,
  };
}

/**
 * Extracts structured dosage form, route, and strength from an official RxNorm
 * Semantic Clinical Drug (SCD) concept string.
 *
 * Adheres strictly to the no-hallucination and no-guessing rule:
 * If a component is absent or unstructured, undefined is returned.
 */
export function parseRxNormConcept(displayName?: string): ParsedRxNormConcept {
  if (!displayName || typeof displayName !== "string") {
    return {};
  }

  const name = displayName.trim();
  let matchedDf: string | undefined;

  for (const df of RXNORM_DOSE_FORMS) {
    if (name.toLowerCase().endsWith(df.toLowerCase())) {
      matchedDf = df;
      break;
    }
  }

  if (!matchedDf) {
    return {};
  }

  const lower = matchedDf.toLowerCase();

  // Extract Route of Administration
  let route: string | undefined;
  if (
    lower.includes("oral") ||
    lower.includes("chewable") ||
    lower.includes("mouthwash") ||
    lower.includes("sublingual") ||
    lower.includes("buccal")
  ) {
    if (lower.includes("sublingual")) {
      route = "Sublingual";
    } else if (lower.includes("buccal")) {
      route = "Buccal";
    } else {
      route = "Oral";
    }
  } else if (lower.includes("ophthalmic")) {
    route = "Ophthalmic";
  } else if (lower.includes("otic")) {
    route = "Otic";
  } else if (lower.includes("nasal")) {
    route = "Nasal";
  } else if (
    lower.includes("inhal") ||
    lower.includes("metered dose inhaler")
  ) {
    route = "Inhalation";
  } else if (lower.includes("transdermal")) {
    route = "Transdermal";
  } else if (lower.includes("topical")) {
    route = "Topical";
  } else if (lower.includes("rectal") || lower.includes("enema")) {
    route = "Rectal";
  } else if (lower.includes("vaginal") || lower.includes("douche")) {
    route = "Vaginal";
  } else if (lower.includes("urethral")) {
    route = "Urethral";
  } else if (lower.includes("irrigation")) {
    route = "Irrigation";
  } else if (
    lower.includes("inject") ||
    lower.includes("syringe") ||
    lower.includes("cartridge") ||
    lower.includes("auto-injector") ||
    lower.includes("pen injector") ||
    lower.includes("jet injector")
  ) {
    route = "Injectable";
  }

  // Determine Standard Dosage Form Category and display label
  let dosageFormCategory: DosageFormCategory = "Other";
  let dosageForm: string = matchedDf;

  if (lower.includes("tablet") || lower.includes("wafer")) {
    dosageFormCategory = "Tablet";
    dosageForm = "Tablet";
  } else if (lower.includes("capsule")) {
    dosageFormCategory = "Capsule";
    dosageForm = "Capsule";
  } else if (
    lower.includes("inject") ||
    lower.includes("syringe") ||
    lower.includes("cartridge") ||
    lower.includes("auto-injector") ||
    lower.includes("pen injector") ||
    lower.includes("jet injector") ||
    lower.includes("drug implant")
  ) {
    dosageFormCategory = "Injection";
    dosageForm = "Injection";
  } else if (lower.includes("ophthalmic")) {
    dosageFormCategory = "Eye drops";
    dosageForm = "Eye drops";
  } else if (lower.includes("otic")) {
    dosageFormCategory = "Ear drops";
    dosageForm = "Ear drops";
  } else if (
    lower.includes("nasal spray") ||
    lower.includes("metered dose nasal spray") ||
    lower.includes("nasal solution") ||
    lower.includes("nasal inhalant")
  ) {
    dosageFormCategory = "Nasal spray";
    dosageForm = "Nasal spray";
  } else if (
    lower.includes("inhaler") ||
    lower.includes("inhalation") ||
    lower.includes("gas for inhalation")
  ) {
    dosageFormCategory = "Inhaler";
    dosageForm = "Inhaler";
  } else if (
    lower.includes("patch") ||
    lower.includes("transdermal system") ||
    lower.includes("medicated tape")
  ) {
    dosageFormCategory = "Patch";
    dosageForm = "Patch";
  } else if (lower.includes("suppository") || lower.includes("insert")) {
    dosageFormCategory = "Suppository";
    dosageForm = "Suppository";
  } else if (lower.includes("cream")) {
    dosageFormCategory = "Cream";
    dosageForm = "Cream";
  } else if (lower.includes("ointment")) {
    dosageFormCategory = "Ointment";
    dosageForm = "Ointment";
  } else if (lower.includes("gel")) {
    dosageFormCategory = "Gel";
    dosageForm = "Gel";
  } else if (lower.includes("syrup")) {
    dosageFormCategory = "Syrup";
    dosageForm = "Syrup";
  } else if (lower.includes("suspension")) {
    dosageFormCategory = "Suspension";
    dosageForm = "Suspension";
  } else if (
    lower.includes("solution") ||
    lower.includes("mouthwash") ||
    lower.includes("liquid soap") ||
    lower.includes("enema") ||
    lower.includes("douche")
  ) {
    dosageFormCategory = "Solution";
    dosageForm = "Solution";
  } else if (lower.includes("powder")) {
    dosageFormCategory = "Powder";
    dosageForm = "Powder";
  } else if (lower.includes("granules")) {
    dosageFormCategory = "Granules";
    dosageForm = "Granules";
  } else if (lower.includes("lozenge")) {
    dosageFormCategory = "Lozenge";
    dosageForm = "Lozenge";
  } else if (lower.includes("spray")) {
    dosageFormCategory = "Other";
    dosageForm = "Spray";
  }

  // Extract Strength: handle combination products (" / ") first so all ingredient strengths are preserved
  const beforeDf = name.slice(0, -matchedDf.length).trim();
  const comboParsed = parseCombinationSegments(beforeDf);
  if (comboParsed) {
    const cleanDrugName = comboParsed.ingredients
      .map((ing) => ing.name)
      .join(" / ");
    return {
      cleanDrugName:
        cleanDrugName.charAt(0).toUpperCase() + cleanDrugName.slice(1),
      dosageForm,
      dosageFormCategory,
      route,
      strength: comboParsed.combinedStrength,
      rawDoseForm: matchedDf,
      ingredients: comboParsed.ingredients,
    };
  }

  // Single-ingredient strength: token immediately preceding the RxNorm Dose Form
  const strengthMatch = beforeDf.match(
    /((?:\d+(?:\.\d+)?\s*(?:MG|ML|UNT|MEQ|ACTUAT|MCG|UG|GM|%|HR|BAU|AU|SQ-U)(?:\/(?:\d+(?:\.\d+)?\s*)?(?:ML|ACTUAT|HR|MG|GM|DOSE))?(?:\s*\/\s*)?)+)$/i,
  );
  const strength = strengthMatch ? strengthMatch[1].trim() : undefined;

  // Extract clean drug name (strip packaging volume prefix and strength/form)
  let cleanDrugName: string | undefined;
  if (strengthMatch) {
    const rawName = beforeDf.slice(0, -strengthMatch[0].length).trim();
    // Remove package volume prefix like "2 ML " or "10 ML " if present
    const cleaned = rawName.replace(/^(?:\d+(?:\.\d+)?\s*(?:ML|L)\s+)/i, "").trim();
    if (cleaned) {
      cleanDrugName = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
  }

  return {
    cleanDrugName,
    dosageForm,
    dosageFormCategory,
    route,
    strength,
    rawDoseForm: matchedDf,
  };
}
