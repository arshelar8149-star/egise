import { Schema, model } from "mongoose";

const clinicalInteractionExplanationSchema = new Schema(
  {
    firstIngredientRxNormCui: {
      type: String,
      required: true,
    },

    secondIngredientRxNormCui: {
      type: String,
      required: true,
    },

    whatMayHappen: {
      type: String,
      required: true,
    },

    whyItMatters: {
      type: String,
      required: true,
    },

    whatToWatchFor: {
      type: [String],
      required: true,
      default: [],
    },

    recommendedAction: {
      type: String,
      required: true,
    },

    answers: {
      isInteraction: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      severity: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      mainEffect: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      whyItHappens: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      symptomsAndEffects: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      onset: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      interactionType: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      drugLevelEffect: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      monitoring: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      whatToDo: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      warningSymptoms: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },

      patientFactors: {
        answer: {
          type: String,
          required: false,
        },
        evidenceSource: {
          type: String,
          required: false,
        },
        evidence: [{
          sourceName: { type: String, required: true },
          sourceVersion: { type: String, required: true },
          sourceUrl: { type: String, required: true },
          sourceSection: { type: String, required: true },
        }],
      },
    },

    clinicalSource: {
      sourceName: {
        type: String,
        required: true,
      },

      sourceVersion: {
        type: String,
        required: true,
      },

      sourceUrl: {
        type: String,
        required: true,
      },

      sourceSection: {
        type: String,
        required: true,
      },

      retrievedAt: {
        type: Date,
        required: true,
      },
    },
  },
  {
    timestamps: true,
  },
);

clinicalInteractionExplanationSchema.index(
  {
    firstIngredientRxNormCui: 1,
    secondIngredientRxNormCui: 1,
    "clinicalSource.sourceName": 1,
    "clinicalSource.sourceVersion": 1,
  },
  {
    unique: true,
  },
);

export const ClinicalInteractionExplanationModel = model(
  "ClinicalInteractionExplanation",
  clinicalInteractionExplanationSchema,
  "clinicalinteractionexplanations",
);
