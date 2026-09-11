import mongoose from "mongoose";
import { DrugModel } from "./dist/models/drug.js";

await mongoose.connect("mongodb://localhost:27017/drug_interaction_platform");

const rows = await DrugModel.find({
  rxNormCui: { $in: ["12324424", "1456254"] }
})
  .select("displayName genericName rxNormCui")
  .lean();

console.log(rows);

await mongoose.disconnect();
