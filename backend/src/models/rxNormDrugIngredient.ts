import { Schema, model } from "mongoose";

export type RxNormDrugIngredient = {
  drugRxNormCui: string;
  drugRxAui?: string;
  ingredientRxNormCui: string;
  ingredientRxAui?: string;
  drugName: string;
  ingredientName: string;
  mappingMethod:
    | "unique_ingredient_containment"
    | "rxnorm_relationship";
  sourceName: string;
  sourceVersion: string;
  isActive: boolean;
};

const rxNormDrugIngredientSchema =
  new Schema<RxNormDrugIngredient>(
    {
      drugRxNormCui: {
        type: String,
        required: true,
        index: true,
      },
      drugRxAui: {
        type: String,
        trim: true,
        index: true,
      },
      ingredientRxNormCui: {
        type: String,
        required: true,
        index: true,
      },
      ingredientRxAui: {
        type: String,
        trim: true,
        index: true,
      },
      drugName: {
        type: String,
        required: true,
        trim: true,
      },
      ingredientName: {
        type: String,
        required: true,
        trim: true,
      },
      mappingMethod: {
        type: String,
        enum: [
          "unique_ingredient_containment",
          "rxnorm_relationship",
        ],
        required: true,
      },
      sourceName: {
        type: String,
        required: true,
        trim: true,
      },
      sourceVersion: {
        type: String,
        required: true,
        trim: true,
      },
      isActive: {
        type: Boolean,
        default: true,
        index: true,
      },
    },
    { timestamps: true },
  );

rxNormDrugIngredientSchema.index(
  {
    drugRxNormCui: 1,
    ingredientRxNormCui: 1,
  },
  {
    unique: true,
  },
);

rxNormDrugIngredientSchema.index({ drugRxAui: 1, isActive: 1 });
rxNormDrugIngredientSchema.index({ ingredientRxAui: 1, isActive: 1 });

export const RxNormDrugIngredientModel =
  model<RxNormDrugIngredient>(
    "RxNormDrugIngredient",
    rxNormDrugIngredientSchema,
  );
