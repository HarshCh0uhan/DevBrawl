import mongoose from "mongoose";

const problemCatalogSchema = new mongoose.Schema(
  {
    provider: { type: String, enum: ["algoblazer"], default: "algoblazer", index: true },
    slug: { type: String, required: true, unique: true, index: true, lowercase: true, trim: true },
    title: { type: String, default: "" },
    difficultyRaw: { type: String, enum: ["bronze", "silver", "gold", "platinum"], default: "bronze" },
    difficulty: { type: String, enum: ["easy", "medium", "hard"], default: "easy", index: true },
    url: { type: String, default: "" },
    isActive: { type: Boolean, default: true, index: true },
    lastFetchedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

problemCatalogSchema.index({ provider: 1, difficulty: 1, isActive: 1 });

export const ProblemCatalog = mongoose.model("ProblemCatalog", problemCatalogSchema);
