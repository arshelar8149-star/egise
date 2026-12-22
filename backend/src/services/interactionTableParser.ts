/**
 * Phase 8.2 — Header-Validated Drug Interaction Table Parser & Canonical Label Selector.
 *
 * Pure, zero-hardcoding, zero-DB utilities that:
 * 1. Parse HTML/XML `<table>` blocks from openFDA `drug_interactions_table` (or DailyMed XML).
 * 2. Distinguish genuine Drug Interaction tables from PK parameter tables (AUC/Cmax/half-life/SD)
 *    so numeric study summaries never pollute exact-pair interaction records.
 * 3. Extract structured partner drug rows, classes, effects/impacts, and interventions.
 * 4. Score and rank candidate labels per (ingredient, routeGroup) so topical/ophthalmic/repackager
 *    or combo labels never shadow authoritative single-ingredient systemic PLR labels.
 */

export const REPACKAGER_TITLE_RE =
  /\[(REMEDYREPACK|A-S MEDICATION|BRYANT RANCH|PROFF?ICIENT|NUCARE|MEDSOURCE|PD-RX|CARDINAL HEALTH|DIRECT_?RX|GOLDEN STATE|ADVANCED RX|PHYSICIANS TOTAL|UNIT DOSE|PREFERRED PHARM|QUALITY CARE|LAKE ERIE|NORTHWIND|REPACK|STAT RX|MAJOR PHARM|BLENHEIM|CONSOLIDATED|DISPENSING SOLUTIONS|LEGACY PHARM|NCS HEALTHCARE|REBEL DISTRIBUTORS|REDPHARM|ROXANE)/i;

const INTERACTION_HEADER_CUE_RE =
  /\b(?:interacting|coadministered|co-administered|concomitant|drug\s*class|drug\s*name|affected\s+drugs?|specific\s+drugs?|enzyme|inhibitors?|inducers?|substrates?|clinical\s+impact|clinical\s+effect|clinical\s+implications?|prevention\s+or\s+management|intervention|recommendations?|interaction\s+effect|description\s+of\s+(?:the\s+)?interactions?|prescribing\s+recommendations?|bleeding\s+risk|drug\s+interactions?|interaction\s+drug|clinically\s+(?:relevant|significant|important)(?:\s+drug)?\s+interactions?|established\s+and\s+(?:other\s+)?potentially\s+(?:clinically\s+)?significant|significant\s+drug\s+interaction|effects?\s+of\s+other\s+drugs|effects?\s+(?:of\s+[a-z0-9/\s-]{2,45}\s+)?on\s+(?:the\s+)?(?:pharmacokinetics\s+of\s+)?other\s+drugs|drugs?\s+(?:that\s+)?(?:are\s+affected\s+by|affected\s+by|affect\b|may\s+(?:increase|decrease|alter|affect))|coadministration\s+with\s+[^.]{0,60}\bthat\s+affects?|products?\s+that\s+prolong\s+qtc?|interactions?\s+(?:affecting|that\s+(?:augment|decrease|increase|affect))|class\s+or\s+name|examples?)\b/i;

const NON_INTERACTION_OR_NEGATIVE_CAPTION_RE =
  /\b(?:did\s+not\s+alter\s+(?:the\s+)?pharmacokinetics|documented\s+not\s+to\s+interact|no\s+clinically\s+significant\s+interaction|can\s+be\s+administered\s+concomitantly|tyramine[- ]rich\s+foods?|foods?\s+and\s+beverages?|laboratory\s+tests?)\b/i;

const PK_ONLY_HEADER_CUE_RE =
  /\b(?:auc(?:\s*\(|0-|inf|\b)|cmax|cmin|css|geometric\s+mean\s+ratio|mean\s*(?:±|&#xB1;|&#177;|\+\/-)\s*sd|pediatric\s+pharmacokinetic|pharmacokinetic\s+parameters?|half[- ]?life|t\s*1\/2|tmax|volume\s+of\s+distribution|clearance\s*\(|confidence\s+interval|90%\s*ci|95%\s*ci|p[- ]?value|no\.\s+of\s+events|study\s+population\s*\(n\)|dosing\s+regimen|ng\/ml|mcg\/ml|ug\/ml|µg\/ml|μg\/ml|pg\/ml|mg\/l|concentration\s+(?:ratio|measurements?))\b/i;

const PK_ONLY_CELL_CUE_RE =
  /\b(?:\d+(?:\.\d+)?\s*(?:ng\/ml|mcg\/ml|ug\/ml|µg\/ml|μg\/ml|pg\/ml|mg\/l|hr|hrs|hours?)|auc|cmax|t\s*1\/2|±\s*\d)\b/gi;

const ACTION_OR_EFFECT_COL_RE =
  /\b(?:clinical\s+impact|clinical\s+effect|clinical\s+implications?|clinical\s+comment|prevention\s+or\s+management|interaction\s+effect|effect\b|risk|impact|outcome|intervention|recommendation|management|prescribing|action|comments?|examples?|specific\s+drugs?|inhibitors?|inducers?|interaction)\b/i;

const STACKED_PLR_LABEL_RE =
  /^(?:clinical\s+impact|clinical\s+effect|clinical\s+implications?|prevention\s+or\s+management|intervention|recommendations?|management|examples?)\s*:?$/i;

const NON_INFORMATIVE_CAPTION_RE = /^(?:[•·▪*\-–—\s]+|\*?\s*refer\s+to\b|na\s*=\s*not\s+available)/i;

const CLINICAL_GUIDANCE_CONTEXT_RE =
  /\b(?:clinical\s+impact|clinical\s+effect|clinical\s+implications?|clinical\s+comment|prevention\s+or\s+management|intervention|prescribing\s+recommendations?|bleeding\s+risk|management|dosage\s+modification|alterations?\s+in\s+(?:dose|regimen)|recommendations?)\b/i;

function normalizeCaptionKerning(raw: string | undefined): string {
  return String(raw ?? "")
    .replace(/\b(table\s+\d+)([a-z])/gi, "$1 $2")
    .replace(/\bI\s+nteractions?\b/gi, "Interactions")
    .replace(/\bC\s+linical\b/gi, "Clinical")
    .replace(/\bE\s+ffects?\b/gi, "Effect")
    .replace(/\bP\s+revention\b/gi, "Prevention")
    .replace(/\s+/g, " ")
    .trim();
}

const PARTNER_COL_RE =
  /\b(?:interacting|coadministered|co-administered|concomitant|specific\s+drugs?|examples?|drugs?\s+affected|affected\s+drugs?|drug\s*\/\s*substance|drug\s+name|inhibitors?|inducers?|agents?)\b|^\s*drug\s*$/i;

const CLASS_COL_RE = /\b(?:drug\s+class|class\s+or\s+name|class|category|enzyme)\b/i;

const EFFECT_COL_RE = /\b(?:clinical\s+impact|interaction\s+effect|description\s+of\s+(?:the\s+)?interactions?|effect|impact|outcome|risk|change|mechanism)\b/i;

const INTERVENTION_COL_RE = /\b(?:intervention|recommendation|management|prescribing|action|dosage|dose|modification|comments?)\b/i;

export type ParsedInteractionTableRow = {
  sourceSection: string;
  tableRef: string;
  tableCaption?: string;
  columnHeaders: string[];
  partnerName: string;
  partnerNameNormalized: string;
  partnerDrugClass?: string;
  matchedDdinter: boolean;
  matchedDdinterPair: boolean;
  effectOrImpact?: string;
  interventionOrRecommendation?: string;
  rawRowText: string;
};

export type ParsedInteractionTablesResult = {
  tablesInspected: number;
  tablesAccepted: number;
  tablesRejectedPkOrIrrelevant: number;
  rejectedSamples: Array<{ tableRef: string; caption?: string; headers: string[]; reason: string }>;
  rows: ParsedInteractionTableRow[];
};

export type TableParseOptions = {
  maxRowsPerLabel?: number;
  sourceSection?: string;
  ddinterPairKeys?: ReadonlySet<string>;
};

export function makeDdinterPairKey(a: string, b: string): string {
  const x = normalizePartnerToken(a);
  const y = normalizePartnerToken(b);
  return x < y ? `${x}|${y}` : `${y}|${x}`;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&#xB1;|&#177;|&plusmn;/gi, "±")
    .replace(/&#x2013;|&#8211;|&ndash;/gi, "-")
    .replace(/&#x2014;|&#8212;|&mdash;/gi, "-")
    .replace(/&#x2019;|&#8217;|&rsquo;/gi, "'")
    .replace(/&#x201C;|&#x201D;|&ldquo;|&rdquo;/gi, '"')
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&ge;|&#8805;/gi, "≥")
    .replace(/&le;|&#8804;/gi, "≤");
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function extractCells(trHtml: string): string[] {
  const matches = trHtml.match(/<t[dh]\b[\s\S]*?<\/t[dh]>/gi) ?? [];
  return matches.map((cell) => stripTags(cell));
}

function normalizePartnerToken(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractCaptionAndHeaders(tableHtml: string): {
  caption?: string;
  headers: string[];
  bodyStartIndex: number;
} {
  const captionMatch = tableHtml.match(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i);
  let caption = captionMatch ? stripTags(captionMatch[1]) : undefined;

  const trMatches = tableHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
  let headers: string[] = [];
  let bodyStartIndex = 0;

  for (let i = 0; i < Math.min(trMatches.length, 6); i++) {
    const tr = trMatches[i];
    const hasTh = /<th\b/i.test(tr);
    const cells = extractCells(tr).filter(Boolean);
    if (cells.length === 0) continue;
    // Title banner row (single cell, e.g. <td colspan="3">Table 2: Examples of CYP450 Interactions...</td>).
    // Skip legend/footnote rows (e.g. "↑=increase, ↓=decrease" or "* The interaction...") before the header.
    if (cells.length === 1) {
      const isLegendOrFootnote = /^(?:[*†‡•·▪\-–—]|&#x2020;|&#x2191;|&#x2193;|↑|↓)/.test(cells[0]);
      if (!caption && !STACKED_PLR_LABEL_RE.test(cells[0]) && !NON_INFORMATIVE_CAPTION_RE.test(cells[0]) && !isLegendOrFootnote) {
        caption = cells[0];
        bodyStartIndex = i + 1;
        continue;
      }
      if (NON_INFORMATIVE_CAPTION_RE.test(cells[0]) || isLegendOrFootnote) {
        bodyStartIndex = i + 1;
        continue;
      }
      break;
    }
    if (headers.length === 0) {
      // Leave stacked PLR key/value rows (e.g. ["Clinical Impact:", "..."]) in dataRows.
      if (cells.length === 2 && STACKED_PLR_LABEL_RE.test(normalizeCaptionKerning(cells[0]))) {
        break;
      }
      // Treat first multi-cell row as column headers when it uses <th> or matches header-like labels.
      const looksLikeHeader =
        hasTh ||
        cells.some((c) => {
          const normC = normalizeCaptionKerning(c);
          return (
            INTERACTION_HEADER_CUE_RE.test(normC) ||
            /^(?:drug|agent|factors?|class|enzyme|inhibitors?|inducers?|examples?|interaction)\b/i.test(normC)
          );
        });
      if (looksLikeHeader) {
        headers = cells;
        bodyStartIndex = i + 1;
      }
      break;
    }
  }

  return { caption, headers, bodyStartIndex };
}

/**
 * Classifies whether a table is a genuine Drug Interaction table vs a PK parameter
 * or clinical-trial numeric summary table. Returns a concrete rejection reason when rejected.
 */
export function classifyInteractionTable(
  caption: string | undefined,
  headers: readonly string[],
  firstDataRows: readonly string[][],
): { valid: boolean; reason: string } {
  const cleanCaption =
    caption && !NON_INFORMATIVE_CAPTION_RE.test(caption.trim()) ? normalizeCaptionKerning(caption) : "";
  const normHeaders = headers.map((h) => normalizeCaptionKerning(h));
  const headerBlob = `${cleanCaption} ${normHeaders.join(" ")}`.trim();
  const sampleBlob = normalizeCaptionKerning(firstDataRows.map((r) => r.join(" ")).join(" "));
  const hasStackedPlrRowLabel = firstDataRows.some(
    (r) => r.length >= 2 && STACKED_PLR_LABEL_RE.test(normalizeCaptionKerning(r[0] ?? "")),
  );

  // Reject explicit non-interaction / "no clinically significant interaction" / food / laboratory-test tables.
  if (
    NON_INTERACTION_OR_NEGATIVE_CAPTION_RE.test(cleanCaption) ||
    /^(?:laboratory\s+tests?|tyramine[- ]rich\s+foods?)\b/i.test(normHeaders[0] ?? "")
  ) {
    return { valid: false, reason: "non_interaction_or_negative_caption" };
  }

  if (!headerBlob && !hasStackedPlrRowLabel) {
    return { valid: false, reason: "missing_caption_and_headers" };
  }

  const hasPkOnly = PK_ONLY_HEADER_CUE_RE.test(headerBlob);
  const hasActionOrEffect = ACTION_OR_EFFECT_COL_RE.test(headerBlob);
  const hasInteractionCue = INTERACTION_HEADER_CUE_RE.test(headerBlob);
  const hasClinicalActionCol = CLINICAL_GUIDANCE_CONTEXT_RE.test(headerBlob);
  const hasClinicalGuidanceContext = hasClinicalActionCol || hasStackedPlrRowLabel;

  // Reject pure PK parameter / clinical-trial numeric tables (AUC, Cmax, half-life, concentrations, Study population (n)).
  if (hasPkOnly && !hasClinicalActionCol) {
    return { valid: false, reason: "pk_parameter_header" };
  }

  if (!hasInteractionCue && !hasActionOrEffect && !hasStackedPlrRowLabel) {
    return { valid: false, reason: "no_interaction_or_impact_header" };
  }

  // Validated headerless tables (FDA PLR stacked layout) are accepted when:
  // (a) caption establishes interaction scope AND body shows structured clinical cues, OR
  // (b) body itself contains explicit stacked PLR interaction row labels (Clinical Impact / Clinical Effect / Prevention or Management / Intervention).
  if (headers.length === 0) {
    const hasStructuredBodyCue =
      hasStackedPlrRowLabel ||
      /\b(?:clinical\s+impact|potential\s+impact|clinical\s+effect|clinical\s+implications?|clinical\s+comment|prevention\s+or\s+management|intervention|examples?|recommendation|inhibitor|inducer|substrate|enzyme|bleeding|myopathy|hypoglycemia|oxytocic|avoid|monitor|contraindicated|(?:increased?|decreased?)\s+(?:risk|exposure|concentration))\b/i.test(
        sampleBlob,
      );
    const validCaptionAndBody = Boolean(cleanCaption && INTERACTION_HEADER_CUE_RE.test(cleanCaption) && hasStructuredBodyCue);
    const validStackedPlr = hasStackedPlrRowLabel;
    if (!validCaptionAndBody && !validStackedPlr) {
      return { valid: false, reason: "headerless_without_structured_interaction_cues" };
    }
  }

  // Reject tables whose rows are overwhelmingly numeric percentages/ratios/concentrations without clinical guidance context.
  if (firstDataRows.length >= 2) {
    const numericTokens = (sampleBlob.match(/\b\d+(?:\.\d+)?%?\b/g) ?? []).length;
    const pkCellHits = (sampleBlob.match(PK_ONLY_CELL_CUE_RE) ?? []).length;
    const wordTokens = (sampleBlob.match(/\b[a-zA-Z]{4,}\b/g) ?? []).length;
    const hasInteractionVerb =
      /\b(?:inhibitor|inducer|substrate|avoid|reduce|limit|monitor|bleeding|myopathy|contraindicated|coadminister|concomitant|qt\s+prolong|serotonin)\b/i.test(
        sampleBlob,
      );
    if ((pkCellHits >= 3 && !hasClinicalGuidanceContext) || (numericTokens > wordTokens * 1.2 && !hasInteractionVerb)) {
      return { valid: false, reason: "numeric_or_pk_body_cells" };
    }
  }

  return { valid: true, reason: headers.length === 0 ? "validated_headerless_plr_table" : "validated_interaction_table" };
}

export function isValidInteractionTable(
  caption: string | undefined,
  headers: readonly string[],
  firstDataRows: readonly string[][],
): boolean {
  return classifyInteractionTable(caption, headers, firstDataRows).valid;
}

/**
 * Splits a cell containing comma- or semicolon-separated drug names/classes
 * and matches clean tokens against the provided active ingredient / DDInter dictionary.
 */
function findPartnerNamesInCell(
  cellText: string,
  ownNormalized: string,
  ddinterNames: ReadonlySet<string>,
  knownNamesLong: readonly string[],
): string[] {
  const hits = new Set<string>();
  const lower = cellText.toLowerCase();

  // First check comma/semicolon-separated segments for exact matches.
  const segments = lower.split(/[,;/•\n]+/).map((s) => normalizePartnerToken(s)).filter(Boolean);
  for (const seg of segments) {
    const cleaned = seg.replace(/^(?:e\.g\.|such as|including|and|or)\s+/i, "").replace(/\.$/, "").trim();
    if (cleaned.length >= 3 && cleaned !== ownNormalized && ddinterNames.has(cleaned)) {
      hits.add(cleaned);
    }
  }

  // Also run boundary-safe phrase scan for multi-word or inline names (e.g. "amiodarone or verapamil").
  for (const name of knownNamesLong) {
    if (name === ownNormalized) continue;
    const idx = lower.indexOf(name);
    if (idx < 0) continue;
    const prev = idx === 0 ? " " : lower[idx - 1];
    const next = idx + name.length >= lower.length ? " " : lower[idx + name.length];
    if (!/[a-z0-9]/.test(prev) && !/[a-z0-9]/.test(next)) {
      hits.add(name);
    }
  }

  return [...hits].sort();
}

function parseNormalizedTableBlocks(
  blocks: ReadonlyArray<{
    tableRef: string;
    caption?: string;
    headers: string[];
    dataRows: string[][];
    sourceSection: string;
  }>,
  ownIngredientName: string,
  ddinterNormalizedNames: ReadonlySet<string>,
  options: TableParseOptions = {},
): ParsedInteractionTablesResult {
  const maxRowsPerLabel = options.maxRowsPerLabel ?? 150;
  const ddinterPairKeys = options.ddinterPairKeys;
  const ownNormalized = normalizePartnerToken(ownIngredientName);
  const knownNamesLong = [...ddinterNormalizedNames].filter((n) => n.length >= 5);

  let tablesInspected = 0;
  let tablesAccepted = 0;
  let tablesRejectedPkOrIrrelevant = 0;
  const rejectedSamples: Array<{ tableRef: string; caption?: string; headers: string[]; reason: string }> = [];
  const rows: ParsedInteractionTableRow[] = [];
  const seenKey = new Set<string>();

  for (const blk of blocks) {
    tablesInspected++;
    const verdict = classifyInteractionTable(blk.caption, blk.headers, blk.dataRows.slice(0, 5));
    if (!verdict.valid) {
      tablesRejectedPkOrIrrelevant++;
      if (rejectedSamples.length < 5) {
        rejectedSamples.push({
          tableRef: blk.tableRef,
          ...(blk.caption ? { caption: blk.caption.slice(0, 140) } : {}),
          headers: blk.headers.slice(0, 6),
          reason: verdict.reason,
        });
      }
      continue;
    }

    tablesAccepted++;

    const classColIdx = blk.headers.findIndex((h) => CLASS_COL_RE.test(h));
    const effectColIdx = blk.headers.findIndex((h) => EFFECT_COL_RE.test(h));
    const interventionColIdx = blk.headers.findIndex((h) => INTERVENTION_COL_RE.test(h));
    const partnerColIndices = blk.headers
      .map((h, idx) => (PARTNER_COL_RE.test(h) ? idx : -1))
      .filter((idx) => idx >= 0);

    const activePartnerCols =
      partnerColIndices.length > 0
        ? partnerColIndices
        : blk.headers.length > 0
          ? blk.headers.map((_, idx) => idx).filter((idx) => idx !== interventionColIdx)
          : [0, 1, 2]; // Headerless FDA PLR stacked tables: inspect row cells (label/value pairs like "Examples: | warfarin")

    let currentClass: string | undefined;
    let currentEffect: string | undefined;
    let currentIntervention: string | undefined;

    for (const cells of blk.dataRows) {
      if (rows.length >= maxRowsPerLabel) break;
      const nonEmptyCells = cells.filter(Boolean);
      const rawRowText = nonEmptyCells.join(" | ").slice(0, 600);
      if (!rawRowText || rawRowText.length < 4) continue;

      // Headerless FDA PLR 2-cell label/value rows (e.g. ["Clinical Impact:", "..."] / ["Prevention or Management:", "..."] / ["Examples:", "warfarin, ..."])
      if (nonEmptyCells.length === 2) {
        const label = normalizeCaptionKerning(nonEmptyCells[0]);
        const val = nonEmptyCells[1].trim();
        if (/^(?:clinical\s+impact|clinical\s+effect|clinical\s+implications?)\s*:?$/i.test(label)) {
          currentEffect = val.slice(0, 500);
          continue;
        }
        if (/^(?:prevention\s+or\s+management|intervention|recommendations?|management)\s*:?$/i.test(label)) {
          currentIntervention = val.slice(0, 500);
          continue;
        }
      }

      if (nonEmptyCells.length === 1 && !/inhibitor|inducer/i.test(blk.headers.join(" "))) {
        const solo = nonEmptyCells[0];
        const normSolo = normalizeCaptionKerning(solo);
        if (/^(?:clinical\s+impact|clinical\s+effect|clinical\s+implications?)\s*:/i.test(normSolo)) {
          currentEffect = normSolo.replace(/^(?:clinical\s+impact|clinical\s+effect|clinical\s+implications?)\s*:\s*/i, "").trim().slice(0, 500);
          continue;
        }
        if (/^(?:prevention\s+or\s+management|intervention|recommendations?|management)\s*:/i.test(normSolo)) {
          currentIntervention = normSolo.replace(/^(?:prevention\s+or\s+management|intervention|recommendations?|management)\s*:\s*/i, "").trim().slice(0, 500);
          continue;
        }
        if (!/^examples?\s*:/i.test(normSolo) && solo.length <= 80 && !/,/.test(solo)) {
          currentClass = solo;
          currentEffect = undefined;
          currentIntervention = undefined;
          continue;
        }
      }

      const rowClass =
        classColIdx >= 0 && cells[classColIdx] ? cells[classColIdx].slice(0, 140) : currentClass;
      const rowEffect =
        effectColIdx >= 0 && cells[effectColIdx] ? cells[effectColIdx].slice(0, 500) : currentEffect;
      const rowIntervention =
        interventionColIdx >= 0 && cells[interventionColIdx]
          ? cells[interventionColIdx].slice(0, 500)
          : currentIntervention;

      const rowPartners = new Set<string>();
      for (const colIdx of activePartnerCols) {
        const text = cells[colIdx];
        if (!text) continue;
        for (const p of findPartnerNamesInCell(text, ownNormalized, ddinterNormalizedNames, knownNamesLong)) {
          rowPartners.add(p);
        }
      }

      for (const partnerNorm of rowPartners) {
        const dedupe = `${partnerNorm}|${blk.caption ?? ""}`;
        if (seenKey.has(dedupe)) continue;
        seenKey.add(dedupe);
        const matchedDdinter = ddinterNormalizedNames.has(partnerNorm);
        const matchedDdinterPair = ddinterPairKeys
          ? ddinterPairKeys.has(makeDdinterPairKey(ownNormalized, partnerNorm))
          : false;
        rows.push({
          sourceSection: blk.sourceSection,
          tableRef: blk.tableRef,
          ...(blk.caption ? { tableCaption: blk.caption.slice(0, 200) } : {}),
          columnHeaders: blk.headers.slice(0, 6),
          partnerName: partnerNorm,
          partnerNameNormalized: partnerNorm,
          ...(rowClass ? { partnerDrugClass: rowClass } : {}),
          matchedDdinter,
          matchedDdinterPair,
          ...(rowEffect ? { effectOrImpact: rowEffect } : {}),
          ...(rowIntervention ? { interventionOrRecommendation: rowIntervention } : {}),
          rawRowText,
        });
      }
    }
  }

  return {
    tablesInspected,
    tablesAccepted,
    tablesRejectedPkOrIrrelevant,
    rejectedSamples,
    rows,
  };
}

/**
 * Dedicated HTML table parser for openFDA `drug_interactions_table` markup.
 */
export function parseHtmlInteractionTables(
  htmlTables: readonly string[] | undefined,
  ownIngredientName: string,
  ddinterNormalizedNames: ReadonlySet<string>,
  maxRowsPerLabelOrOptions: number | TableParseOptions = 150,
): ParsedInteractionTablesResult {
  const options: TableParseOptions =
    typeof maxRowsPerLabelOrOptions === "number"
      ? { maxRowsPerLabel: maxRowsPerLabelOrOptions }
      : maxRowsPerLabelOrOptions;
  if (!Array.isArray(htmlTables) || htmlTables.length === 0) {
    return {
      tablesInspected: 0,
      tablesAccepted: 0,
      tablesRejectedPkOrIrrelevant: 0,
      rejectedSamples: [],
      rows: [],
    };
  }

  const blocks: Array<{
    tableRef: string;
    caption?: string;
    headers: string[];
    dataRows: string[][];
    sourceSection: string;
  }> = [];

  for (let ti = 0; ti < htmlTables.length; ti++) {
    const tableHtml = htmlTables[ti];
    if (!tableHtml || !/<table\b|<tr\b/i.test(tableHtml)) continue;
    const { caption, headers, bodyStartIndex } = extractCaptionAndHeaders(tableHtml);
    const trMatches = tableHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
    const dataRows = trMatches
      .slice(bodyStartIndex)
      .map((tr: string) => extractCells(tr))
      .filter((c: string[]) => c.some(Boolean));
    blocks.push({
      tableRef: `html_table_${ti + 1}`,
      caption,
      headers,
      dataRows,
      sourceSection: options.sourceSection ?? "7",
    });
  }

  return parseNormalizedTableBlocks(blocks, ownIngredientName, ddinterNormalizedNames, options);
}

/**
 * Dedicated SPL XML table parser for NLM DailyMed structured product labels.
 * Strips inline <sup>/<sub> tags, ignores <tfoot> footnotes and <colgroup>, preserves
 * <list><item> and <content> text cleanly, and tracks the enclosing SPL section number.
 */
export function parseXmlInteractionTables(
  splXml: string | undefined,
  ownIngredientName: string,
  ddinterNormalizedNames: ReadonlySet<string>,
  options: TableParseOptions = {},
): ParsedInteractionTablesResult {
  if (!splXml || !/<table\b/i.test(splXml)) {
    return {
      tablesInspected: 0,
      tablesAccepted: 0,
      tablesRejectedPkOrIrrelevant: 0,
      rejectedSamples: [],
      rows: [],
    };
  }

  // Scope extraction strictly to Section 7 (Drug Interactions) <section> blocks when present;
  // avoid pulling tables from Adverse Reactions or Clinical Studies PK summaries.
  const secBlocks: Array<{ sectionKey: string; xml: string }> = [];
  const sectionRe = /<section\b[^>]*>([\s\S]*?)<\/section>/gi;
  let secMatch: RegExpExecArray | null;
  while ((secMatch = sectionRe.exec(splXml)) !== null) {
    const body = secMatch[1];
    const titleMatch = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if (!titleMatch) continue;
    const titleText = stripTags(titleMatch[1]);
    if (!/^7(?:\.\d+)?\b|^DRUG\s+INTERACTIONS\b/i.test(titleText)) continue;
    if (!/<table\b/i.test(body)) continue;
    const secKey = titleText.match(/^(7(?:\.\d+)?)/)?.[1] ?? "7";
    secBlocks.push({ sectionKey: secKey, xml: body });
  }

  const targets =
    secBlocks.length > 0
      ? secBlocks
      : options.sourceSection
        ? [{ sectionKey: options.sourceSection, xml: splXml }]
        : [];

  const blocks: Array<{
    tableRef: string;
    caption?: string;
    headers: string[];
    dataRows: string[][];
    sourceSection: string;
  }> = [];

  let tableIdx = 0;
  for (const tgt of targets) {
    const cleanedXml = tgt.xml
      .replace(/<\/?(?:sup|sub|content|linkHtml)\b[^>]*>/gi, "")
      .replace(/<colgroup\b[\s\S]*?<\/colgroup>/gi, "")
      .replace(/<tfoot\b[\s\S]*?<\/tfoot>/gi, "");
    const tblRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
    let tblMatch: RegExpExecArray | null;
    while ((tblMatch = tblRe.exec(cleanedXml)) !== null) {
      tableIdx++;
      const inner = tblMatch[1];
      const capMatch = inner.match(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i);
      let caption = capMatch ? stripTags(capMatch[1]) : undefined;
      const theadMatch = inner.match(/<thead\b[^>]*>([\s\S]*?)<\/thead>/i);
      const tbodyMatch = inner.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);

      let headers: string[] = [];
      const dataRows: string[][] = [];

      if (theadMatch) {
        const hRows = theadMatch[1].match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
        for (const hr of hRows) {
          const cells = extractCells(hr).filter(Boolean);
          if (cells.length === 1 && !caption) {
            caption = cells[0];
          } else if (cells.length > 0 && headers.length === 0) {
            headers = cells;
          }
        }
      }

      const bodyHtml = tbodyMatch ? tbodyMatch[1] : inner.replace(/<thead\b[\s\S]*?<\/thead>/gi, "");
      const trMatches = bodyHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
      let startIdx = 0;
      if (headers.length === 0) {
        for (let i = 0; i < Math.min(trMatches.length, 3); i++) {
          const cells = extractCells(trMatches[i]).filter(Boolean);
          if (cells.length === 1 && !caption) {
            caption = cells[0];
            startIdx = i + 1;
            continue;
          }
          if (cells.length > 0) {
            headers = cells;
            startIdx = i + 1;
            break;
          }
        }
      }

      for (let i = startIdx; i < trMatches.length; i++) {
        const cells = extractCells(trMatches[i].replace(/<item\b[^>]*>/gi, "; "));
        if (cells.some(Boolean)) dataRows.push(cells);
      }

      blocks.push({
        tableRef: `xml_table_${tableIdx}`,
        caption,
        headers,
        dataRows,
        sourceSection: tgt.sectionKey,
      });
    }
  }

  return parseNormalizedTableBlocks(blocks, ownIngredientName, ddinterNormalizedNames, options);
}

/**
 * Backward-compatible alias for openFDA HTML `drug_interactions_table` parsing.
 */
export function parseDrugInteractionTables(
  htmlTables: readonly string[] | undefined,
  ownIngredientName: string,
  ddinterNormalizedNames: ReadonlySet<string>,
  maxRowsPerLabel = 150,
): ParsedInteractionTablesResult {
  return parseHtmlInteractionTables(htmlTables, ownIngredientName, ddinterNormalizedNames, {
    maxRowsPerLabel,
    sourceSection: "7",
  });
}

/**
 * Extracts Section 2.5 (Dosage Modifications) verbatim from an openFDA `dosage_and_administration`
 * blob when an explicit `2.5` subsection header exists, preventing Section 2 from falsely inflating 2.5 counts.
 */
export function extractDosageModificationSubsection25(rawSection2: string): string | undefined {
  if (!rawSection2 || rawSection2.length < 20) return undefined;
  const startMatch = rawSection2.match(/(?:^|\n|\s)(2\.5\s+(?:Dosage\s+Modification|Dose\s+Modification|Adjustments?|Concomitant|Drug\s+Interaction)[\s\S]*)/i);
  if (!startMatch) return undefined;
  const tail = startMatch[1];
  const nextSub = tail.slice(10).search(/\b2\.[6-9]\s+[A-Z]/);
  const extracted = (nextSub >= 0 ? tail.slice(0, nextSub + 10) : tail.slice(0, 6000)).trim();
  return extracted.length >= 25 ? extracted : undefined;
}

export type LabelCandidateMetrics = {
  isCombination: boolean;
  isRepackager: boolean;
  productType: "RX" | "OTC" | "OTHER";
  route?: string;
  hasDrugInteractions: boolean;
  drugInteractionsLength: number;
  hasDrugInteractionTable: boolean;
  hasMechanismOfAction: boolean;
  hasPharmacokinetics: boolean;
  hasBoxedWarning: boolean;
  hasWarnings: boolean;
  hasSpecificPopulations: boolean;
  effectiveTime?: string;
};

/**
 * Deterministic quality score for choosing canonical labels per (ingredient, routeGroup).
 * Prevents topical/ophthalmic/repackager/legacy labels from shadowing rich systemic PLR labels
 * (resolving the dexamethasone / fluconazole / promethazine issue discovered in Phase 8.1).
 */
export function scoreCanonicalLabelCandidate(m: LabelCandidateMetrics): number {
  let score = 0;
  // Strong preference for single-ingredient canonical non-repackager labels
  if (!m.isCombination) score += 1000;
  if (!m.isRepackager) score += 500;
  if (m.productType === "RX") score += 200;
  else if (m.productType === "OTC") score += 80;

  // Prefer systemic routes when ranking across formulations of the same ingredient.
  const routeGroup = getLabelRouteGroup(m.route);
  if (routeGroup === "oral_systemic" || routeGroup === "injectable_systemic") score += 40;

  // Clinical richness (interaction prose + structured tables dominate)
  if (m.hasDrugInteractionTable) score += 350;
  if (m.hasDrugInteractions) {
    score += 250 + Math.min(150, Math.floor(m.drugInteractionsLength / 200));
  }
  if (m.hasMechanismOfAction) score += 60;
  if (m.hasPharmacokinetics) score += 40;
  if (m.hasBoxedWarning) score += 30;
  if (m.hasWarnings) score += 25;
  if (m.hasSpecificPopulations) score += 20;

  // Recency tie-breaker (up to ~60 pts for 2026 vs 2010)
  const yr = Number(String(m.effectiveTime ?? "").slice(0, 4));
  if (yr >= 2000 && yr <= 2030) {
    score += (yr - 2000) * 2;
  }

  return score;
}

/**
 * Groups label routes into broad clinical buckets so systemic oral/IV labels
 * do not collide with ophthalmic/topical/otic labels during canonical selection.
 */
export function getLabelRouteGroup(route?: string): string {
  const clean = String(route ?? "").trim().toLowerCase();
  if (!clean) return "unspecified";
  if (["oral", "sublingual", "buccal"].includes(clean)) return "oral_systemic";
  if (["injectable", "intravenous", "intramuscular", "subcutaneous", "parenteral"].includes(clean)) {
    return "injectable_systemic";
  }
  if (["ophthalmic", "otic", "nasal", "topical", "transdermal", "rectal", "vaginal", "inhalation"].includes(clean)) {
    return clean;
  }
  return "other";
}
