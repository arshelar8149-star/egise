import { Schema, model } from "mongoose";

export type RxNormIngredient = {
  rxNormCui: string;
  rxAui?: string;
  ingredientName: string;
  normalizedName: string;
  sourceName: string;
  sourceVersion: string;
  isActive: boolean;
};

const rxNormIngredientSchema = new Schema<RxNormIngredient>(
  {
    rxNormCui: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    rxAui: {
      type: String,
      trim: true,
      index: true,
    },
    ingredientName: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    normalizedName: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      index: true,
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

export const RxNormIngredientModel = model<RxNormIngredient>(
  "RxNormIngredient",
  rxNormIngredientSchema,
);
