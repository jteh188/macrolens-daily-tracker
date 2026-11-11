import type { ScanProposal } from "@/domain/types";

/** Hand-authored demonstration, NOT output from a model or a real photo. */
export const SYNTHETIC_SCAN: ScanProposal = {
  version: 1,
  mainIngredientId: "chicken",
  ingredients: [
    {
      id: "chicken",
      label: "Chicken breast, cooked",
      visibility: "visible",
      gramsRange: { low: 100, high: 200 },
    },
    {
      id: "rice",
      label: "White rice, cooked",
      visibility: "visible",
      gramsRange: { low: 120, high: 220 },
    },
    {
      id: "broccoli",
      label: "Broccoli",
      visibility: "visible",
      gramsRange: { low: 50, high: 150 },
    },
    { id: "oil", label: "Possible cooking oil", visibility: "possible-hidden", gramsRange: null },
  ],
};
