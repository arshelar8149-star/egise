import assert from "node:assert/strict";
import { DailyMedEvidenceModel } from "../models/dailyMedEvidence.js";
import { DrugModel } from "../models/drug.js";
import { RxNormDrugIngredientModel } from "../models/rxNormDrugIngredient.js";
import { RxNormIngredientModel } from "../models/rxNormIngredient.js";
import { RXNORM_SOURCE_VERSION } from "../services/rxNormRrfBrandService.js";
import {
  STAGING_INDEX_SPECS,
  transformDrugForStaging,
  type StagingCollectionName,
  type StagingIndexSpec,
} from "./stageRxNormMigration.js";
import {
  assertCollectionIndexesMatch,
  detectVerificationPhase,
  verifyStagingMigration,
  type IndexDescriptor,
  type VerifyCollectionLike,
  type VerifyStagingDbLike,
} from "./verifyStagingMigration.js";

function matchesFilter(
  doc: Record<string, unknown>,
  filter: Record<string, unknown> = {},
): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === "$or" && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesFilter(doc, sub as Record<string, unknown>))) {
        return false;
      }
      continue;
    }

    // Resolve dotted path (supports array subdocuments like sourceIdentifiers.sourceVersion or brandNames.0)
    const parts = key.split(".");
    let val: unknown = doc;
    for (const part of parts) {
      if (val === null || val === undefined) {
        val = undefined;
        break;
      }
      if (Array.isArray(val) && /^\d+$/.test(part)) {
        val = val[Number(part)];
      } else if (Array.isArray(val)) {
        val = val.map((item) =>
          item && typeof item === "object" ? (item as Record<string, unknown>)[part] : undefined,
        );
      } else if (typeof val === "object") {
        val = (val as Record<string, unknown>)[part];
      } else {
        val = undefined;
      }
    }

    if (cond instanceof RegExp) {
      if (typeof val !== "string" || !cond.test(val)) return false;
      continue;
    }

    if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date)) {
      const op = cond as Record<string, unknown>;
      if ("$exists" in op) {
        const exists = val !== undefined;
        if (Boolean(op.$exists) !== exists) return false;
      }
      if ("$in" in op && Array.isArray(op.$in)) {
        if (Array.isArray(val)) {
          if (!val.some((v) => (op.$in as unknown[]).includes(v))) return false;
        } else if (!(op.$in as unknown[]).includes(val)) {
          return false;
        }
      }
      if ("$size" in op) {
        const len = Array.isArray(val) ? val.length : -1;
        if (len !== op.$size) return false;
      }
      continue;
    }

    if (Array.isArray(val)) {
      if (!val.includes(cond)) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function specsToMongoIndexes(specs: StagingIndexSpec[]): IndexDescriptor[] {
  const res: IndexDescriptor[] = [{ name: "_id_", key: { _id: 1 } }];
  for (const s of specs) {
    if (s.textFields && s.textFields.length > 0) {
      const weights: Record<string, number> = {};
      for (const f of s.textFields) weights[f] = 1;
      res.push({
        name: s.name,
        key: { _fts: "text", _ftsx: 1 },
        weights,
      });
    } else {
      res.push({
        name: s.name,
        key: s.key,
        ...(s.options?.unique ? { unique: true } : {}),
        ...(s.options?.sparse ? { sparse: true } : {}),
      });
    }
  }
  return res;
}

function createInMemoryVerifyDb(params: {
  collections: Record<string, Array<Record<string, unknown>>>;
  indexes?: Partial<Record<StagingCollectionName, IndexDescriptor[]>>;
}): VerifyStagingDbLike {
  const defaultIndexes: Record<StagingCollectionName, IndexDescriptor[]> = {
    drugs_staging: specsToMongoIndexes(STAGING_INDEX_SPECS.drugs_staging),
    rxnormingredients_staging: specsToMongoIndexes(STAGING_INDEX_SPECS.rxnormingredients_staging),
    rxnormdrugingredients_staging: specsToMongoIndexes(STAGING_INDEX_SPECS.rxnormdrugingredients_staging),
    dailymedevidence_staging: specsToMongoIndexes(STAGING_INDEX_SPECS.dailymedevidence_staging),
  };

  return {
    collection: (name: string): VerifyCollectionLike => {
      const rows = params.collections[name] ?? [];
      return {
        countDocuments: async (filter = {}) =>
          rows.filter((r) => matchesFilter(r, filter)).length,
        find: (filter = {}) => {
          const matched = rows.filter((r) => matchesFilter(r, filter));
          return {
            project: () => ({ toArray: async () => matched }),
            toArray: async () => matched,
          };
        },
        findOne: async (filter) =>
          rows.find((r) => matchesFilter(r, filter)) ?? null,
        distinct: async (field) => [
          ...new Set(rows.map((r) => r[field]).filter((v) => v !== undefined)),
        ],
        aggregate: (pipeline) => ({
          toArray: async () => {
            const lookupStage = pipeline.find((s) => "$lookup" in s)?.$lookup as
              | {
                  from: string;
                  localField: string;
                  foreignField: string;
                  as: string;
                }
              | undefined;
            if (!lookupStage) return [];
            const foreignRows = params.collections[lookupStage.from] ?? [];
            const foreignKeys = new Set(
              foreignRows.map((fr) => fr[lookupStage.foreignField]),
            );
            const matchStage = pipeline.find((s) => "$match" in s)?.$match as
              | Record<string, { $size?: number }>
              | undefined;
            const wantsEmpty = matchStage?.[lookupStage.as]?.$size === 0;
            const out: Array<Record<string, unknown>> = [];
            for (const row of rows) {
              const hasMatch = foreignKeys.has(row[lookupStage.localField]);
              if (wantsEmpty && !hasMatch) {
                out.push(row);
              }
            }
            const limit = (pipeline.find((s) => "$limit" in s)?.$limit as number) ?? out.length;
            return out.slice(0, limit);
          },
        }),
        indexes: async () =>
          (params.indexes?.[name as StagingCollectionName] ??
            defaultIndexes[name as StagingCollectionName] ??
            [{ name: "_id_", key: { _id: 1 } }]),
      };
    },
  };
}

function buildSyntheticFixtures(mode: "baseline" | "dec2026"): {
  db: VerifyStagingDbLike;
  auiToCui: Map<string, string>;
  activeDecCuis: { activeScds: Set<string>; activeIns: Set<string> };
} {
  const auiToCui = new Map<string, string>([
    // Representative SCDs + INs
    ["12323821", "198211"],
    ["12342459", "833528"],
    ["12347465", "897584"],
    ["12325587", "310459"],
    ["12330755", "855288"],
    ["12324179", "197361"],
    ["12250576", "36567"],
    ["12250428", "703"],
    ["12253982", "11170"],
    ["12252132", "4719"],
    ["12253984", "11289"],
    ["12253390", "17767"],
    ["12250966", "1191"],
    ["932295", "136411"],
    ["10785164", "2107320"], // Retired Aug SCD to verify enrichment retention rule
    // All 17 collisions
    ["12332620", "1442128"],
    ["1442128", "311880"],
    ["12333427", "1665497"],
    ["1665497", "403975"],
    ["12254116", "1306194"],
    ["1306194", "259320"],
    ["12361453", "1665190"],
    ["1665190", "403879"],
    ["12333449", "1666622"],
    ["1666622", "404466"],
    ["12620243", "2534247"],
    ["2534247", "637190"],
    ["12367310", "1085767"],
    ["1085767", "194279"],
    ["12367372", "2180558"],
    ["2180558", "18603"],
    ["12519866", "2467167"],
    ["2467167", "274771"],
    ["4661862", "1311572"],
    ["1311572", "261101"],
    ["13094787", "2756711"],
    ["2756711", "746606"],
    ["12336678", "197395"],
    ["197395", "6205"],
    ["10266701", "430551"],
    ["430551", "28068"],
    ["12345000", "1087281"],
    ["1087281", "195085"],
    ["5469742", "1425220"],
    ["1425220", "310432"],
    ["12620236", "2534244"],
    ["2534244", "637188"],
    ["12750451", "2605801"],
    ["2605801", "669278"],
    // Supporting ingredient AUIs
    ["12252099", "3355"],
    ["605300", "68149"],
    ["12251711", "82122"],
    ["680615", "85248"],
    ["12253907", "6470"],
    ["1350146", "282388"],
    ["12254393", "1292"],
    ["1560223", "358255"],
    ["12620225", "2534233"],
    ["2534050", "591622"],
    ["12253380", "10759"],
    ["12253274", "2683"],
    ["12250543", "9525"],
    ["460400", "35617"],
    ["13094769", "2756696"],
    ["2756708", "662281"],
    ["12252066", "1399"],
    ["10266661", "18994"],
    ["12253320", "6582"],
    ["417389", "25480"],
    ["434295", "29008"],
  ]);

  // Base Stage 0 production records (pre-Dec)
  const prodDrugs: Array<Record<string, unknown>> = [
    { _id: "pd-simva", rxNormCui: "12323821", displayName: "Simvastatin 40 MG Oral Tablet" },
    { _id: "pd-amio", rxNormCui: "12342459", displayName: "amiodarone hydrochloride 200 MG Oral Tablet" },
    { _id: "pd-vera", rxNormCui: "12347465", displayName: "24 HR verapamil hydrochloride 100 MG Extended Release Oral Capsule" },
    { _id: "pd-gem", rxNormCui: "12325587", displayName: "gemfibrozil 600 MG Oral Tablet" },
    { _id: "pd-warf", rxNormCui: "12330755", displayName: "warfarin sodium 1 MG Oral Tablet" },
    { _id: "pd-amlod", rxNormCui: "12324179", displayName: "amlodipine 5 MG Oral Tablet" },
    { _id: "pd-ret", rxNormCui: "10785164", displayName: "30 ML ravulizumab-cwvz 10 MG/ML Injection" },
    // Collisions on prod drugs
    { _id: "pd-1442c", rxNormCui: "12332620", displayName: "diclofenac 35 MG Oral Capsule" },
    { _id: "pd-1442a", rxNormCui: "1442128", displayName: "mycophenolate mofetil 200 MG/ML Oral Suspension" },
    { _id: "pd-1665c", rxNormCui: "12333427", displayName: "50 ML levofloxacin 5 MG/ML Injection" },
    { _id: "pd-1665a", rxNormCui: "1665497", displayName: "alosetron 0.5 MG Oral Tablet" },
    { _id: "pd-1665190a", rxNormCui: "1665190", displayName: "imatinib 400 MG Oral Tablet" },
    { _id: "pd-1666622c", rxNormCui: "12333449", displayName: "5 ML baclofen 2 MG/ML Injection" },
    { _id: "pd-2534247c", rxNormCui: "12620243", displayName: "tivozanib 1.34 MG Oral Capsule" },
    { _id: "pd-2756711a", rxNormCui: "2756711", displayName: "nilotinib 200 MG Oral Capsule" },
    { _id: "pd-197395c", rxNormCui: "12336678", displayName: "benzocaine 0.1 MG/MG Topical Ointment" },
    { _id: "pd-430551c", rxNormCui: "10266701", displayName: "benznidazole 100 MG Oral Tablet" },
    { _id: "pd-1087281c", rxNormCui: "12345000", displayName: "boron 1.5 MG / calcium carbonate 500 MG Oral Tablet" },
    { _id: "pd-1425220a", rxNormCui: "1425220", displayName: "gabapentin 400 MG Oral Capsule" },
    { _id: "pd-2605801a", rxNormCui: "2605801", displayName: "lycopene 5 MG Oral Capsule" },
  ];

  const prodIngs: Array<Record<string, unknown>> = [
    { _id: "pi-simva", rxNormCui: "12250576", ingredientName: "simvastatin", isActive: true },
    { _id: "pi-amio", rxNormCui: "12250428", ingredientName: "amiodarone", isActive: true },
    { _id: "pi-vera", rxNormCui: "12253982", ingredientName: "verapamil", isActive: true },
    { _id: "pi-gem", rxNormCui: "12252132", ingredientName: "gemfibrozil", isActive: true },
    { _id: "pi-warf", rxNormCui: "12253984", ingredientName: "warfarin", isActive: true },
    { _id: "pi-amlod", rxNormCui: "12253390", ingredientName: "amlodipine", isActive: true },
    { _id: "pi-asp", rxNormCui: "12250966", ingredientName: "aspirin", isActive: true },
    { _id: "pi-sild", rxNormCui: "932295", ingredientName: "sildenafil", isActive: true },
    { _id: "pi-1306c", rxNormCui: "12254116", ingredientName: "Chamaemelum nobile flower extract", isActive: true },
    { _id: "pi-1306a", rxNormCui: "1306194", ingredientName: "plant stanol ester", isActive: true },
    { _id: "pi-1085a", rxNormCui: "1085767", ingredientName: "palivizumab", isActive: true },
    { _id: "pi-2180a", rxNormCui: "2180558", ingredientName: "azelastine", isActive: true },
    { _id: "pi-2467a", rxNormCui: "2467167", ingredientName: "nelarabine", isActive: true },
    { _id: "pi-1311c", rxNormCui: "4661862", ingredientName: "decyl glucoside", isActive: true },
    { _id: "pi-197a", rxNormCui: "197395", ingredientName: "Lactobacillus acidophilus", isActive: true },
    { _id: "pi-430a", rxNormCui: "430551", ingredientName: "oxaceprol", isActive: true },
    { _id: "pi-1087a", rxNormCui: "1087281", ingredientName: "efavirenz", isActive: true },
    { _id: "pi-1425c", rxNormCui: "5469742", ingredientName: "ceteth-2", isActive: true },
    { _id: "pi-2605c", rxNormCui: "12750451", ingredientName: "anisyl acetate", isActive: true },
    // Extra ingredient targets used by bridge mappings
    { _id: "pi-3355", rxNormCui: "12252099", ingredientName: "diclofenac", isActive: true },
    { _id: "pi-68149", rxNormCui: "605300", ingredientName: "mycophenolate mofetil", isActive: true },
    { _id: "pi-82122", rxNormCui: "12251711", ingredientName: "levofloxacin", isActive: true },
    { _id: "pi-85248", rxNormCui: "680615", ingredientName: "alosetron", isActive: true },
    { _id: "pi-6470", rxNormCui: "12253907", ingredientName: "lorazepam", isActive: true },
    { _id: "pi-282388", rxNormCui: "1350146", ingredientName: "imatinib", isActive: true },
    { _id: "pi-1292", rxNormCui: "12254393", ingredientName: "baclofen", isActive: true },
    { _id: "pi-358255", rxNormCui: "1560223", ingredientName: "aprepitant", isActive: true },
    { _id: "pi-2534233", rxNormCui: "12620225", ingredientName: "tivozanib", isActive: true },
    { _id: "pi-591622", rxNormCui: "2534050", ingredientName: "varenicline", isActive: true },
    { _id: "pi-10759", rxNormCui: "12253380", ingredientName: "triamcinolone", isActive: true },
    { _id: "pi-9525", rxNormCui: "12250543", ingredientName: "salicylic acid", isActive: true },
    { _id: "pi-35617", rxNormCui: "460400", ingredientName: "rifapentine", isActive: true },
    { _id: "pi-662281", rxNormCui: "2756708", ingredientName: "nilotinib", isActive: true },
    { _id: "pi-1399", rxNormCui: "12252066", ingredientName: "benzocaine", isActive: true },
    { _id: "pi-18994", rxNormCui: "10266661", ingredientName: "benznidazole", isActive: true },
    { _id: "pi-6582", rxNormCui: "12253320", ingredientName: "magnesium oxide", isActive: true },
    { _id: "pi-25480", rxNormCui: "417389", ingredientName: "gabapentin", isActive: true },
    { _id: "pi-29008", rxNormCui: "434295", ingredientName: "lycopene", isActive: true },
  ];

  const prodMaps: Array<Record<string, unknown>> = [
    { _id: "pm-simva", drugRxNormCui: "12323821", ingredientRxNormCui: "12250576", drugName: "Simvastatin 40 MG Oral Tablet", ingredientName: "simvastatin", isActive: true },
    { _id: "pm-amio", drugRxNormCui: "12342459", ingredientRxNormCui: "12250428", drugName: "amiodarone hydrochloride 200 MG Oral Tablet", ingredientName: "amiodarone", isActive: true },
    { _id: "pm-1442c", drugRxNormCui: "12332620", ingredientRxNormCui: "12252099", drugName: "diclofenac 35 MG Oral Capsule", ingredientName: "diclofenac", isActive: true },
    { _id: "pm-1442a", drugRxNormCui: "1442128", ingredientRxNormCui: "605300", drugName: "mycophenolate mofetil 200 MG/ML Oral Suspension", ingredientName: "mycophenolate mofetil", isActive: true },
    { _id: "pm-1665c", drugRxNormCui: "12333427", ingredientRxNormCui: "12251711", drugName: "50 ML levofloxacin 5 MG/ML Injection", ingredientName: "levofloxacin", isActive: true },
    { _id: "pm-1665a", drugRxNormCui: "1665497", ingredientRxNormCui: "680615", drugName: "alosetron 0.5 MG Oral Tablet", ingredientName: "alosetron", isActive: true },
    { _id: "pm-1665190c", drugRxNormCui: "12361453", ingredientRxNormCui: "12253907", drugName: "1 ML lorazepam 2 MG/ML Injection [Ativan]", ingredientName: "lorazepam", isActive: true },
    { _id: "pm-1665190a", drugRxNormCui: "1665190", ingredientRxNormCui: "1350146", drugName: "imatinib 400 MG Oral Tablet", ingredientName: "imatinib", isActive: true },
    { _id: "pm-1666622c", drugRxNormCui: "12333449", ingredientRxNormCui: "12254393", drugName: "5 ML baclofen 2 MG/ML Injection", ingredientName: "baclofen", isActive: true },
    { _id: "pm-1666622a", drugRxNormCui: "1666622", ingredientRxNormCui: "1560223", drugName: "aprepitant 125 MG Oral Capsule [Emend]", ingredientName: "aprepitant", isActive: true },
    { _id: "pm-2534247c", drugRxNormCui: "12620243", ingredientRxNormCui: "12620225", drugName: "tivozanib 1.34 MG Oral Capsule", ingredientName: "tivozanib", isActive: true },
    { _id: "pm-2534247a", drugRxNormCui: "2534247", ingredientRxNormCui: "2534050", drugName: "varenicline 1 MG Oral Tablet [Chantix]", ingredientName: "varenicline", isActive: true },
    { _id: "pm-1085767c", drugRxNormCui: "12367310", ingredientRxNormCui: "12253380", drugName: "triamcinolone acetonide 0.001 MG/MG Oral Paste [Oralone]", ingredientName: "triamcinolone", isActive: true },
    { _id: "pm-2467167c", drugRxNormCui: "12519866", ingredientRxNormCui: "12250543", drugName: "salicylic acid 30 MG/ML Medicated Shampoo [Nizoral Psoriasis]", ingredientName: "salicylic acid", isActive: true },
    { _id: "pm-1311572a", drugRxNormCui: "1311572", ingredientRxNormCui: "460400", drugName: "rifapentine 150 MG Oral Tablet [Priftin]", ingredientName: "rifapentine", isActive: true },
    { _id: "pm-2756711a", drugRxNormCui: "2756711", ingredientRxNormCui: "2756708", drugName: "nilotinib 200 MG Oral Capsule", ingredientName: "nilotinib", isActive: true },
    { _id: "pm-197395c", drugRxNormCui: "12336678", ingredientRxNormCui: "12252066", drugName: "benzocaine 0.1 MG/MG Topical Ointment", ingredientName: "benzocaine", isActive: true },
    { _id: "pm-430551c", drugRxNormCui: "10266701", ingredientRxNormCui: "10266661", drugName: "benznidazole 100 MG Oral Tablet", ingredientName: "benznidazole", isActive: true },
    { _id: "pm-1087281c", drugRxNormCui: "12345000", ingredientRxNormCui: "12253320", drugName: "boron 1.5 MG / calcium carbonate 500 MG Oral Tablet", ingredientName: "magnesium oxide", isActive: true },
    { _id: "pm-1425220a", drugRxNormCui: "1425220", ingredientRxNormCui: "417389", drugName: "gabapentin 400 MG Oral Capsule", ingredientName: "gabapentin", isActive: true },
    { _id: "pm-2534244c", drugRxNormCui: "12620236", ingredientRxNormCui: "12620225", drugName: "tivozanib 0.89 MG Oral Capsule [Fotivda]", ingredientName: "tivozanib", isActive: true },
    { _id: "pm-2534244a", drugRxNormCui: "2534244", ingredientRxNormCui: "2534050", drugName: "varenicline 0.5 MG Oral Tablet [Chantix]", ingredientName: "varenicline", isActive: true },
    { _id: "pm-2605801a", drugRxNormCui: "2605801", ingredientRxNormCui: "434295", drugName: "lycopene 5 MG Oral Capsule", ingredientName: "lycopene", isActive: true },
  ];

  const prodDaily: Array<Record<string, unknown>> = [
    {
      _id: "dm-1",
      ingredientRxNormCui: "12250966",
      ingredientName: "aspirin",
      setId: "set-asp-1",
      labelTitle: "ASPIRIN TABLET",
      sections: [{ title: "Warnings", text: "Bleeding risk" }],
    },
    {
      _id: "dm-2",
      ingredientRxNormCui: "12250576",
      ingredientName: "simvastatin",
      setId: "set-sim-1",
      labelTitle: "SIMVASTATIN TABLET",
      sections: [{ title: "Indications", text: "Hyperlipidemia" }],
    },
  ];

  // Build canonicalized staging records
  const stgDrugs: Array<Record<string, unknown>> = prodDrugs.map((d) =>
    transformDrugForStaging(
      { ...d, sourceIdentifiers: [{ sourceName: "RxNorm", identifier: d.rxNormCui, sourceVersion: "2026-08-03" }], sourceMetadata: [{ sourceName: "RxNorm", sourceVersion: "2026-08-03", retrievedAt: new Date("2026-09-30") }] },
      auiToCui.get(String(d.rxNormCui))!,
      String(d.rxNormCui),
      mode === "dec2026" ? RXNORM_SOURCE_VERSION : "2026-08-03",
    ),
  );
  const stgIngs: Array<Record<string, unknown>> = prodIngs.map((i) => ({
    ...i,
    rxNormCui: auiToCui.get(String(i.rxNormCui))!,
    rxAui: String(i.rxNormCui),
    sourceVersion: mode === "dec2026" ? RXNORM_SOURCE_VERSION : "2026-08-03",
  }));
  const stgMaps: Array<Record<string, unknown>> = prodMaps.map((m) => ({
    ...m,
    drugRxNormCui: auiToCui.get(String(m.drugRxNormCui))!,
    ingredientRxNormCui: auiToCui.get(String(m.ingredientRxNormCui))!,
    drugRxAui: String(m.drugRxNormCui),
    ingredientRxAui: String(m.ingredientRxNormCui),
    sourceVersion: mode === "dec2026" ? RXNORM_SOURCE_VERSION : "2026-08-03",
  }));
  const stgDaily: Array<Record<string, unknown>> = prodDaily.map((dm) => ({
    ...dm,
    ingredientRxNormCui: auiToCui.get(String(dm.ingredientRxNormCui))!,
  }));

  const activeScds = new Set(
    stgDrugs
      .map((d) => String(d.rxNormCui))
      .filter((cui) => cui !== "2107320"), // mark ravulizumab-cwvz retired in Dec
  );
  const activeIns = new Set(stgIngs.map((i) => String(i.rxNormCui)));

  if (mode === "dec2026") {
    // Drop retired prod SCD 2107320 from staging, add Dec-only SCD/IN/SBD/brands!
    const retIdx = stgDrugs.findIndex((d) => d.rxNormCui === "2107320");
    if (retIdx !== -1) stgDrugs.splice(retIdx, 1);

    stgDrugs[0].brandNames = ["Zocor"];
    stgDrugs[0].brandProducts = [
      { brandName: "Zocor", normalizedBrandName: "zocor", sbdRxNormCui: "100001", sbdRxAui: "99100001", displayName: "Simvastatin 40 MG Oral Tablet [Zocor]" },
    ];
    // Add new Dec 2026 active SCDs (more than prod count!)
    stgDrugs.push({
      _id: "sd-dec-nelkarmi-scd",
      rxNormCui: "2756709",
      rxAui: "13094785",
      displayName: "neladalkib 50 MG Oral Tablet",
      brandNames: ["Nelkarmi"],
      sourceIdentifiers: [{ sourceName: "RxNorm", identifier: "2756709", sourceVersion: RXNORM_SOURCE_VERSION }],
    });
    activeScds.add("2756709");

    // Add new Dec 2026 active INs (neladalkib, colchicine, clofazimine)
    stgIngs.push(
      { _id: "si-dec-2756696", rxNormCui: "2756696", rxAui: "13094769", ingredientName: "neladalkib", sourceVersion: RXNORM_SOURCE_VERSION, isActive: true },
      { _id: "si-dec-2683", rxNormCui: "2683", rxAui: "12253274", ingredientName: "colchicine", sourceVersion: RXNORM_SOURCE_VERSION, isActive: true },
      { _id: "si-dec-2592", rxNormCui: "2592", rxAui: "12250451", ingredientName: "clofazimine", sourceVersion: RXNORM_SOURCE_VERSION, isActive: true },
    );
    activeIns.add("2756696");
    activeIns.add("2683");
    activeIns.add("2592");

    // Add both Dec SBD collision mappings (2180558 Gloperba, 2756711 Nelkarmi) + extra DailyMed label
    stgMaps.push(
      { _id: "sm-2180c", drugRxNormCui: "2180558", drugRxAui: "12367372", ingredientRxNormCui: "2683", ingredientRxAui: "12253274", drugName: "colchicine 0.12 MG/ML Oral Solution [Gloperba]", ingredientName: "colchicine", sourceVersion: RXNORM_SOURCE_VERSION, isActive: true },
      { _id: "sm-2756c", drugRxNormCui: "2756711", drugRxAui: "13094787", ingredientRxNormCui: "2756696", ingredientRxAui: "13094769", drugName: "neladalkib 50 MG Oral Tablet [Nelkarmi]", ingredientName: "neladalkib", sourceVersion: RXNORM_SOURCE_VERSION, isActive: true },
    );
    stgDaily.push({
      _id: "dm-extra-dec",
      ingredientRxNormCui: "2592",
      ingredientName: "clofazimine",
      setId: "set-clof-1",
      labelTitle: "LAMPRENE CAPSULE",
      sections: [{ title: "Warnings", text: "Monitor GI effects" }],
    });
  }

  const db = createInMemoryVerifyDb({
    collections: {
      drugs: prodDrugs,
      drugs_staging: stgDrugs,
      rxnormingredients: prodIngs,
      rxnormingredients_staging: stgIngs,
      rxnormdrugingredients: prodMaps,
      rxnormdrugingredients_staging: stgMaps,
      dailymedevidence: prodDaily,
      dailymedevidence_staging: stgDaily,
      clinicalinteractionexplanations: [
        { _id: "cie-1", firstIngredientRxNormCui: "1191", secondIngredientRxNormCui: "136411" },
      ],
      drugpairsummaries: [
        { _id: "dp-1", firstRxNormCui: "36567", secondRxNormCui: "703", eventCount: 1868 },
        { _id: "dp-2", firstRxNormCui: "36567", secondRxNormCui: "11170", eventCount: 1556 },
        { _id: "dp-3", firstRxNormCui: "36567", secondRxNormCui: "4719", eventCount: 1301 },
        { _id: "dp-4", firstRxNormCui: "36567", secondRxNormCui: "11289", eventCount: 3373 },
      ],
      ddinterinteractions: [
        { drugA: "Simvastatin", drugB: "Amiodarone", level: "Major", isActive: true },
        { drugA: "Simvastatin", drugB: "Verapamil", level: "Major", isActive: true },
        { drugA: "Simvastatin", drugB: "Gemfibrozil", level: "Major", isActive: true },
        { drugA: "Simvastatin", drugB: "Warfarin", level: "Minor", isActive: true },
        { drugA: "Simvastatin", drugB: "Amlodipine", level: "Major", isActive: true },
      ],
    },
  });

  return { db, auiToCui, activeDecCuis: { activeScds, activeIns } };
}

async function runTests(): Promise<void> {
  console.log("=== Task 3D Staging Migration & Verification Improvement Tests ===");

  // ---------------------------------------------------------------------------
  // 1. Model Schema <-> STAGING_INDEX_SPECS Parity Check
  // ---------------------------------------------------------------------------
  console.log("\n[1/5] Verifying STAGING_INDEX_SPECS parity against Mongoose models...");
  const checkModelIndexesPresent = (
    collectionName: StagingCollectionName,
    schemaIndexes: Array<[Record<string, unknown>, Record<string, unknown>]>,
  ) => {
    const specs = STAGING_INDEX_SPECS[collectionName];
    for (const [keyObj, optsObj] of schemaIndexes) {
      const entries = Object.entries(keyObj);
      const isText = entries.some(([, v]) => v === "text");
      const matched = specs.find((spec) =>
        isText
          ? Boolean(spec.textFields && entries.every(([k]) => spec.textFields!.includes(k)))
          : JSON.stringify(Object.entries(spec.key)) === JSON.stringify(entries),
      );
      assert.ok(
        matched,
        `${collectionName} STAGING_INDEX_SPECS is missing model schema index ${JSON.stringify(keyObj)}`,
      );
      assert.equal(
        Boolean(matched.options?.unique),
        Boolean(optsObj?.unique),
        `${collectionName} index ${matched.name} unique constraint mismatches model`,
      );
      assert.equal(
        Boolean(matched.options?.sparse),
        Boolean(optsObj?.sparse),
        `${collectionName} index ${matched.name} sparse option mismatches model`,
      );
    }
  };

  checkModelIndexesPresent("drugs_staging", DrugModel.schema.indexes() as Array<[Record<string, unknown>, Record<string, unknown>]>);
  checkModelIndexesPresent("rxnormingredients_staging", RxNormIngredientModel.schema.indexes() as Array<[Record<string, unknown>, Record<string, unknown>]>);
  checkModelIndexesPresent("rxnormdrugingredients_staging", RxNormDrugIngredientModel.schema.indexes() as Array<[Record<string, unknown>, Record<string, unknown>]>);
  checkModelIndexesPresent("dailymedevidence_staging", DailyMedEvidenceModel.schema.indexes() as Array<[Record<string, unknown>, Record<string, unknown>]>);

  // Explicit assertions for Task 3C audit index gaps
  const ingRxAuiSpec = STAGING_INDEX_SPECS.rxnormingredients_staging.find((s) => s.name === "rxAui_1");
  assert.ok(ingRxAuiSpec && !ingRxAuiSpec.options?.sparse, "rxnormingredients_staging rxAui_1 must be non-sparse");
  for (const name of ["brandNames_1", "brandProducts.normalizedBrandName_1", "brandProducts.sbdRxNormCui_1"]) {
    assert.ok(STAGING_INDEX_SPECS.drugs_staging.some((s) => s.name === name), `Missing ${name}`);
  }
  for (const name of ["drugRxAui_1", "ingredientRxAui_1", "drugRxAui_1_isActive_1", "ingredientRxAui_1_isActive_1"]) {
    assert.ok(STAGING_INDEX_SPECS.rxnormdrugingredients_staging.some((s) => s.name === name), `Missing ${name}`);
  }
  console.log("  ✓ STAGING_INDEX_SPECS matches all 4 Mongoose schemas cleanly.");

  // ---------------------------------------------------------------------------
  // 2. Metadata & Legacy RxAUI Preservation in stageRxNormMigration
  // ---------------------------------------------------------------------------
  console.log("\n[2/5] Testing transformDrugForStaging metadata consistency & legacy RxAUI retention...");
  const priorDate = new Date("2026-09-30T17:44:22.204Z");
  const stagedDrug = transformDrugForStaging(
    {
      _id: "d-test",
      rxNormCui: "12323821",
      displayName: "Simvastatin 40 MG Oral Tablet",
      sourceIdentifiers: [
        { sourceName: "RxNorm", identifier: "12323821", sourceVersion: "2026-08-03" },
        { sourceName: "ExternalPartner", identifier: "EXT-1", sourceVersion: "1.0" },
      ],
      sourceMetadata: [
        { sourceName: "RxNorm", sourceVersion: "2026-08-03", retrievedAt: priorDate },
        { sourceName: "ExternalPartner", sourceVersion: "1.0", retrievedAt: priorDate },
      ],
    },
    "198211",
    "12323821",
    "2026-12-07",
  );
  assert.equal(stagedDrug.rxNormCui, "198211");
  assert.equal(stagedDrug.rxAui, "12323821");
  const ids = stagedDrug.sourceIdentifiers as Array<{ sourceName: string; identifier: string; sourceVersion: string }>;
  const metas = stagedDrug.sourceMetadata as Array<{ sourceName: string; sourceVersion: string; retrievedAt: Date }>;
  assert.equal(ids.find((i) => i.sourceName === "RxNorm")?.sourceVersion, "2026-12-07");
  assert.equal(ids.find((i) => i.sourceName === "RxNorm")?.identifier, "198211");
  assert.equal(ids.find((i) => i.sourceName === "RxNorm_RXAUI")?.sourceVersion, "2026-12-07");
  assert.equal(ids.find((i) => i.sourceName === "RxNorm_RXAUI")?.identifier, "12323821");
  assert.equal(ids.find((i) => i.sourceName === "ExternalPartner")?.identifier, "EXT-1");
  assert.equal(metas.find((m) => m.sourceName === "RxNorm")?.sourceVersion, "2026-12-07");
  assert.equal(metas.find((m) => m.sourceName === "RxNorm")?.retrievedAt, priorDate);
  assert.equal(metas.find((m) => m.sourceName === "ExternalPartner")?.sourceVersion, "1.0");
  console.log("  ✓ sourceIdentifiers & sourceMetadata align on 2026-12-07 while preserving legacy rxAui and external entries.");

  // ---------------------------------------------------------------------------
  // 3. Missing-Index & Sparse Mismatch Fail-Fast Behavior
  // ---------------------------------------------------------------------------
  console.log("\n[3/5] Testing strict missing-index & option-mismatch failure behavior...");
  assert.throws(
    () =>
      assertCollectionIndexesMatch(
        "drugs_staging",
        specsToMongoIndexes(
          STAGING_INDEX_SPECS.drugs_staging.filter((s) => s.name !== "brandNames_1"),
        ),
      ),
    /Missing required index "brandNames_1"/,
  );
  assert.throws(
    () =>
      assertCollectionIndexesMatch(
        "rxnormdrugingredients_staging",
        specsToMongoIndexes(
          STAGING_INDEX_SPECS.rxnormdrugingredients_staging.filter(
            (s) => s.name !== "drugRxAui_1_isActive_1",
          ),
        ),
      ),
    /Missing required index "drugRxAui_1_isActive_1"/,
  );
  assert.throws(
    () =>
      assertCollectionIndexesMatch(
        "rxnormingredients_staging",
        specsToMongoIndexes(STAGING_INDEX_SPECS.rxnormingredients_staging).map((idx) =>
          idx.name === "rxAui_1" ? { ...idx, sparse: true } : idx,
        ),
      ),
    /sparse option mismatch/,
  );
  console.log("  ✓ Missing indexes and sparse mismatches fail Check 8 with explicit errors.");

  // ---------------------------------------------------------------------------
  // 4. Phase Detection & Full Verification Simulation: Stage 3 Baseline Parity
  // ---------------------------------------------------------------------------
  console.log("\n[4/5] Testing Stage 3 baseline parity verification (with all 17 collisions & legacy RxAUI)...");
  const baseline = buildSyntheticFixtures("baseline");
  const baselineResult = await verifyStagingMigration({
    dbOverride: baseline.db,
    auiToCuiOverride: baseline.auiToCui,
    activeDecCuisOverride: baseline.activeDecCuis,
  });
  assert.equal(baselineResult.phase, "stage3_baseline_parity");

  // Also test missing index failure inside full verifyStagingMigration()
  const brokenIdxDb = createInMemoryVerifyDb({
    collections: {
      drugs: await baseline.db.collection("drugs").find({}).toArray(),
      drugs_staging: await baseline.db.collection("drugs_staging").find({}).toArray(),
      rxnormingredients: await baseline.db.collection("rxnormingredients").find({}).toArray(),
      rxnormingredients_staging: await baseline.db.collection("rxnormingredients_staging").find({}).toArray(),
      rxnormdrugingredients: await baseline.db.collection("rxnormdrugingredients").find({}).toArray(),
      rxnormdrugingredients_staging: await baseline.db.collection("rxnormdrugingredients_staging").find({}).toArray(),
      dailymedevidence: await baseline.db.collection("dailymedevidence").find({}).toArray(),
      dailymedevidence_staging: await baseline.db.collection("dailymedevidence_staging").find({}).toArray(),
      clinicalinteractionexplanations: await baseline.db.collection("clinicalinteractionexplanations").find({}).toArray(),
      drugpairsummaries: await baseline.db.collection("drugpairsummaries").find({}).toArray(),
      ddinterinteractions: await baseline.db.collection("ddinterinteractions").find({}).toArray(),
    },
    indexes: {
      rxnormdrugingredients_staging: specsToMongoIndexes(
        STAGING_INDEX_SPECS.rxnormdrugingredients_staging.filter((s) => s.name !== "drugRxAui_1"),
      ),
    },
  });
  await assert.rejects(
    () =>
      verifyStagingMigration({
        dbOverride: brokenIdxDb,
        phase: "stage3_baseline_parity",
        auiToCuiOverride: baseline.auiToCui,
      }),
    /Missing required index "drugRxAui_1"/,
  );
  console.log("  ✓ Stage 3 baseline parity & end-to-end missing-index rejection passed.");

  // ---------------------------------------------------------------------------
  // 5. Phase Detection & Full Verification: Dec 2026 Enrichment (Expanded Counts & Retired Prod Skipped)
  // ---------------------------------------------------------------------------
  console.log("\n[5/5] Testing December 2026 enrichment verification (non-equal counts, active coverage, all 17 collisions)...");
  const dec = buildSyntheticFixtures("dec2026");
  const decDetected = detectVerificationPhase({
    prodCounts: { drugs: 20, ingredients: 38, mappings: 23 },
    stagingCounts: { drugs: 20, ingredients: 41, mappings: 25 },
    hasDecVersionInStaging: true,
    hasPopulatedBrandsInStaging: true,
  });
  assert.equal(decDetected.phase, "dec2026_enrichment");

  const decResult = await verifyStagingMigration({
    dbOverride: dec.db,
    auiToCuiOverride: dec.auiToCui,
    activeDecCuisOverride: dec.activeDecCuis,
  });
  assert.equal(decResult.phase, "dec2026_enrichment");

  // Dropping an ACTIVE production SCD during Dec enrichment must FAIL Check 2!
  const stgDrugsAll = await dec.db.collection("drugs_staging").find({}).toArray();
  const droppedActiveDb = createInMemoryVerifyDb({
    collections: {
      drugs: await dec.db.collection("drugs").find({}).toArray(),
      drugs_staging: stgDrugsAll.filter((d) => d.rxNormCui !== "197361"), // drop active amlodipine SCD
      rxnormingredients: await dec.db.collection("rxnormingredients").find({}).toArray(),
      rxnormingredients_staging: await dec.db.collection("rxnormingredients_staging").find({}).toArray(),
      rxnormdrugingredients: await dec.db.collection("rxnormdrugingredients").find({}).toArray(),
      rxnormdrugingredients_staging: await dec.db.collection("rxnormdrugingredients_staging").find({}).toArray(),
      dailymedevidence: await dec.db.collection("dailymedevidence").find({}).toArray(),
      dailymedevidence_staging: await dec.db.collection("dailymedevidence_staging").find({}).toArray(),
      clinicalinteractionexplanations: await dec.db.collection("clinicalinteractionexplanations").find({}).toArray(),
      drugpairsummaries: await dec.db.collection("drugpairsummaries").find({}).toArray(),
      ddinterinteractions: await dec.db.collection("ddinterinteractions").find({}).toArray(),
    },
  });
  await assert.rejects(
    () =>
      verifyStagingMigration({
        dbOverride: droppedActiveDb,
        phase: "dec2026_enrichment",
        auiToCuiOverride: dec.auiToCui,
        activeDecCuisOverride: dec.activeDecCuis,
      }),
    /amlodipine|dropped 1 active production SCD/i,
  );
  console.log("  ✓ December 2026 enrichment passes without count equality and fails if active prod concepts are dropped.");

  console.log("\n=== All 5 Task 3D Staging Migration & Verification Suites Passed ===");
}

runTests().catch((error) => {
  console.error("Task 3D Verification Test Suite failed:", error);
  process.exitCode = 1;
});
