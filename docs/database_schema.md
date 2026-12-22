# AEGIS MongoDB Schema & ERD

Production database: `drug_interaction_platform` (MongoDB Atlas, Mongoose 9, **`autoIndex: false`** at runtime). Collection models live in `backend/src/models/`.

## Active Collections ERD

```mermaid
erDiagram
    drugs {
        ObjectId _id PK
        string rxNormCui UK "Canonical Stage 3 SCD RxCUI"
        string rxAui "Legacy RxAUI (sparse index)"
        string displayName
        string normalizedName
        string genericName
        string dosageForm
        string route
        string strength
        array brandNames
        array brandProducts "Embedded SBD brand mappings"
        array synonyms
        array classifications
        array sourceIdentifiers
        array sourceMetadata
        boolean isActive
    }

    rxnormingredients {
        ObjectId _id PK
        string rxNormCui "Canonical IN RxCUI"
        string rxAui "Legacy IN RxAUI"
        string ingredientName
        string normalizedName
        string sourceName
        string sourceVersion
        boolean isActive
    }

    rxnormdrugingredients {
        ObjectId _id PK
        string drugRxNormCui FK "-> drugs.rxNormCui"
        string drugRxAui
        string ingredientRxNormCui FK "-> rxnormingredients.rxNormCui"
        string ingredientRxAui
        string drugName
        string ingredientName
        string mappingMethod
        string sourceName
        string sourceVersion
        boolean isActive
    }

    ddinterinteractions {
        ObjectId _id PK
        string ddinterIdA
        string drugA
        string drugANormalized
        string ddinterIdB
        string drugB
        string drugBNormalized
        string level "Major | Moderate | Minor | Unknown"
        string firstDrugRxNormCui "Optional RxCUI (currently unpopulated)"
        string secondDrugRxNormCui "Optional RxCUI (currently unpopulated)"
        string sourceName
        string sourceVersion
        boolean isActive
    }

    drugpairsummaries {
        ObjectId _id PK
        string firstRxNormCui FK "-> rxnormingredients.rxNormCui"
        string secondRxNormCui FK "-> rxnormingredients.rxNormCui"
        number eventCount
        number conditionCount
        number maxPrr
        number maxReportingFrequency
        string sourceName
        string sourceVersion
    }

    dailymedevidence {
        ObjectId _id PK
        string ingredientRxNormCui FK "-> rxnormingredients.rxNormCui"
        string ingredientName
        string setId
        string labelTitle
        string publishedDate
        array sections "title + text SPL sections"
        object source "sourceName, sourceUrl, retrievedAt"
    }

    drugclassifications {
        ObjectId _id PK
        string ingredientRxNormCui FK "-> rxnormingredients.rxNormCui"
        string ingredientName
        string classCode
        string className
        string classType "EPC | MOA | PE | VA"
        string sourceName
        string rela
        string sourceProvider
        string sourceVersion
        string apiVersion
        string sourceUrl
        string supportingLabelUrl
        string attribution
        string licenseCategory
        boolean isActive
        date retrievedAt
    }

    clinicalinteractionexplanations {
        ObjectId _id PK
        string firstIngredientRxNormCui FK "-> rxnormingredients.rxNormCui"
        string secondIngredientRxNormCui FK "-> rxnormingredients.rxNormCui"
        object answers "Q1-Q9 canonical answer + evidenceSource"
        string whatMayHappen
        string whyItMatters
        string whatToWatchFor
        string recommendedAction
    }

    users {
        ObjectId _id PK
        string name
        string email UK "Lowercased, trimmed"
        string passwordHash "bcrypt (cost 10, <=72 UTF-8 bytes)"
        date createdAt
        date updatedAt
    }

    interactionhistories {
        ObjectId _id PK
        ObjectId userId FK "-> users._id"
        array medications "Embedded snapshot (<=20)"
        number pairCount "0..190"
        string highestSeverity "Major|Moderate|Minor|None|Unknown"
        object severityCounts "major, moderate, minor, unknown, none"
        array summaryPairs "Optional pair snapshots (<=190)"
        date createdAt
    }

    drugs ||--o{ rxnormdrugingredients : "drugRxNormCui"
    rxnormingredients ||--o{ rxnormdrugingredients : "ingredientRxNormCui"
    rxnormingredients ||--o{ drugpairsummaries : "first/secondRxNormCui"
    rxnormingredients ||--o{ dailymedevidence : "ingredientRxNormCui"
    rxnormingredients ||--o{ drugclassifications : "ingredientRxNormCui"
    rxnormingredients ||--o{ clinicalinteractionexplanations : "first/secondIngredientRxNormCui"
    rxnormingredients ||--o{ ddinterinteractions : "normalized name + INN/USAN alias"
    users ||--o{ interactionhistories : "userId"
```

## Collection Summary & Notes

| Collection | Model File | Production Role |
|---|---|---|
| `drugs` | `backend/src/models/drug.ts` | Stage 3 canonical RxNorm SCD catalog with embedded `brandProducts` / `brandNames` (`12,210` docs). |
| `rxnormingredients` | `backend/src/models/rxNormIngredient.ts` | Canonical RxNorm Ingredient (`IN`) catalog (`5,948` docs). |
| `rxnormdrugingredients` | `backend/src/models/rxNormDrugIngredient.ts` | Active drug-to-ingredient bridge (`27,520` docs). |
| `ddinterinteractions` | `backend/src/models/ddinterInteraction.ts` | Normalized DDInter 2.0 clinical interactions (`159,645` active docs). |
| `drugpairsummaries` | `backend/src/models/drugPairSummary.ts` | TWOSIDES statistical pharmacovigilance pair summaries (`211,990` docs). |
| `dailymedevidence` | `backend/src/models/dailyMedEvidence.ts` | Cached FDA DailyMed SPL sections (`174` docs). |
| `drugclassifications` | `backend/src/models/drugClassification.ts` | Selected via `DRUG_CLASSIFICATIONS_COLLECTION` env var; approved FDA EPC, VA, MED-RT MOA/PE classes only (`19,580` docs). |
| `clinicalinteractionexplanations` | `backend/src/models/clinicalInteractionExplanation.ts` | Stored Q1–Q9 interaction explanations (`1` doc). |
| `users` | `backend/src/models/user.ts` | Authenticated user accounts. |
| `interactionhistories` | `backend/src/models/interactionHistory.ts` | Per-user saved analysis history indexed by `{ createdAt: -1 }` and `{ userId: 1, createdAt: -1 }`. |

## Additional Model Definitions (Not Active Runtime Tables)

- `drugInteraction.ts`: Condition-level TWOSIDES schema (`firstRxNormCui`, `secondRxNormCui`, `conditionMeddraId`, `a/b/c/d`, `prr`, `prrError`, `meanReportingFrequency`). Runtime screening queries `drugpairsummaries`.
- `dailyMedEvidenceV2Staging.ts`: Phase 8.2/8.3 dry-run staging schema for unified openFDA + DailyMed evidence (`uniq_ing_setid_source`, `ing_combo_route_idx`). **Not yet imported into Atlas.**
- `drugInteractionTableStaging.ts`: Phase 8.2/8.3 dry-run staging schema for parsed FDA/DailyMed interaction tables (`uniq_ing_partner_setid_caption`, `ing_partner_lookup_idx`). **Not yet imported into Atlas.**

> Note: Legacy `*_prev_*` and `*_backup_*` collections remain retained in Atlas for rollback safety and are excluded from this runtime ERD.
