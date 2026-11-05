/**
 * M2.8 measurement units. Pure helpers only.
 *
 * Canonical amounts stay the source of truth: grams for foods/ingredients, servings for recipe
 * diary entries. The optional `Measure` records what the user typed (quantity + unit) purely for
 * faithful display/editing and must always reproduce the canonical amount within MEASURE_TOLERANCE.
 * No volume units, household pieces or densities exist by design.
 */

export const MASS_UNITS = ["g", "kg", "oz", "lb"] as const;
export type MassUnit = (typeof MASS_UNITS)[number];
/** Food / ingredient units: mass or the snapshot's own default portion. */
export type FoodUnit = MassUnit | "portion";
/** Recipe diary units: servings, or mass only when the snapshot has a final cooked weight. */
export type RecipeUnit = MassUnit | "serving";
export const FOOD_UNITS: readonly FoodUnit[] = [...MASS_UNITS, "portion"];
export const RECIPE_UNITS: readonly RecipeUnit[] = ["serving", ...MASS_UNITS];

export interface Measure<U extends string = FoodUnit | RecipeUnit> {
  quantity: number;
  unit: U;
}
export type FoodMeasure = Measure<FoodUnit>;
export type RecipeMeasure = Measure<RecipeUnit>;

/** Exact international definitions. */
export const GRAMS_PER: Record<MassUnit, number> = {
  g: 1,
  kg: 1000,
  oz: 28.349523125,
  lb: 453.59237,
};

/** Mixed absolute/relative tolerance for "quantity × factor equals canonical":
 * 1e-9 × max(1, |amounts|). Storage validation never rounds either amount. */
export const MEASURE_TOLERANCE = 1e-9;
/** Upper bound on a typed quantity in any unit. */
export const MAX_QUANTITY = 100000;
/** Upper bound for an optional final cooked recipe weight (grams). */
export const MAX_COOKED_WEIGHT_GRAMS = 100000;

export const isMassUnit = (u: unknown): u is MassUnit =>
  typeof u === "string" && (MASS_UNITS as readonly string[]).includes(u);

export const massToGrams = (q: number, u: MassUnit) => q * GRAMS_PER[u];
export const gramsToMass = (g: number, u: MassUnit) => g / GRAMS_PER[u];

/** Converts a quantity in some unit to a canonical base amount and back. */
export interface Converter<U extends string> {
  units: readonly U[];
  toBase: (quantity: number, unit: U) => number;
  fromBase: (base: number, unit: U) => number;
}

/** Food/ingredient converter; base = grams. Portion uses only this snapshot's default grams. */
export const foodConverter = (defaultServingGrams: number): Converter<FoodUnit> => ({
  units: FOOD_UNITS,
  toBase: (q, u) => (u === "portion" ? q * defaultServingGrams : massToGrams(q, u)),
  fromBase: (g, u) => (u === "portion" ? g / defaultServingGrams : gramsToMass(g, u)),
});

/** Recipe diary converter; base = servings. Mass needs an explicit final cooked weight. */
export const recipeConverter = (
  yieldServings: number,
  cookedWeightGrams: number | undefined,
): Converter<RecipeUnit> => ({
  units: cookedWeightGrams !== undefined ? RECIPE_UNITS : ["serving"],
  toBase: (q, u) =>
    u === "serving"
      ? q
      : cookedWeightGrams === undefined
        ? NaN
        : (massToGrams(q, u) * yieldServings) / cookedWeightGrams,
  fromBase: (s, u) =>
    u === "serving"
      ? s
      : cookedWeightGrams === undefined
        ? NaN
        : gramsToMass((s * cookedWeightGrams) / yieldServings, u),
});

export const approxEqual = (a: number, b: number) =>
  Number.isFinite(a) &&
  Number.isFinite(b) &&
  Math.abs(a - b) <= MEASURE_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));

/** Validates a persisted/submitted measure against its canonical amount. */
export function measureProblem<U extends string>(
  m: unknown,
  canonical: number,
  conv: Converter<U>,
): string | null {
  if (!m || typeof m !== "object") return "measure invalid";
  const { quantity, unit } = m as Measure<string>;
  if (!(conv.units as readonly string[]).includes(unit)) return "measure unit not allowed";
  if (
    typeof quantity !== "number" ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    quantity > MAX_QUANTITY
  )
    return "measure quantity invalid";
  const base = conv.toBase(quantity, unit as U);
  if (!Number.isFinite(base) || base <= 0 || canonical <= 0 || !approxEqual(base, canonical))
    return "measure does not match amount";
  return null;
}

export const cookedWeightProblem = (w: unknown): string | null =>
  w === undefined
    ? null
    : typeof w === "number" && Number.isFinite(w) && w > 0 && w <= MAX_COOKED_WEIGHT_GRAMS
      ? null
      : `final cooked weight must be above 0 and at most ${MAX_COOKED_WEIGHT_GRAMS} g`;

export const pickMeasure = <U extends string>(m: Measure<U> | undefined) =>
  m === undefined ? {} : { measure: { quantity: m.quantity, unit: m.unit } };

export const sameMeasure = (a: Measure<string> | undefined, b: Measure<string> | undefined) =>
  a === undefined || b === undefined ? a === b : a.quantity === b.quantity && a.unit === b.unit;

/** Display-only rounding (never used for storage or math). */
export const fmtQuantity = (n: number) => {
  if (!Number.isFinite(n)) return "";
  const rounded = Math.round(n * 1e6) / 1e6;
  return String(!Number.isFinite(rounded) || (rounded === 0 && n !== 0) ? n : rounded);
};

/** Editable text must represent the exact quantity; summary rounding would hide changes
 * when reopening, retyping the displayed value, or rebasing a recipe's cooked weight. */
const quantityInputText = (n: number) => (Number.isFinite(n) ? String(n) : "");

export const UNIT_LABELS: Record<FoodUnit | RecipeUnit, string> = {
  g: "g",
  kg: "kg",
  oz: "oz",
  lb: "lb",
  portion: "Default portion",
  serving: "Servings",
};

/* ---------- Quantity drafts (pure; used by the shared quantity control) ---------- */

/**
 * Editable quantity text + unit with an unrounded canonical anchor. Switching units re-derives
 * the text from the anchor (never from rounded text), so repeated switches never drift.
 * Typing clears the anchor; an invalid/blank draft stays invalid after a unit switch.
 */
export interface QuantityDraft<U extends string> {
  text: string;
  unit: U;
  /** Unrounded canonical amount and exact quantity in `unit`; null once the user types. */
  anchor: { base: number; quantity: number } | null;
}

export const parseQuantity = (text: string): number | null => {
  const t = text.trim();
  const n = Number(t);
  return t === "" || !Number.isFinite(n) || n <= 0 || n > MAX_QUANTITY ? null : n;
};

export function draftFromBase<U extends string>(
  base: number,
  unit: U,
  conv: Converter<U>,
  measure?: Measure<U>,
): QuantityDraft<U> {
  if (measure && measure.unit === unit && approxEqual(conv.toBase(measure.quantity, unit), base))
    return {
      text: quantityInputText(measure.quantity),
      unit,
      anchor: { base, quantity: measure.quantity },
    };
  const quantity = conv.fromBase(base, unit);
  return { text: quantityInputText(quantity), unit, anchor: { base, quantity } };
}

export function typeQuantity<U extends string>(
  d: QuantityDraft<U>,
  text: string,
): QuantityDraft<U> {
  return { text, unit: d.unit, anchor: null };
}

export function switchUnit<U extends string>(
  d: QuantityDraft<U>,
  unit: U,
  conv: Converter<U>,
): QuantityDraft<U> {
  if (unit === d.unit) return d;
  // A conversion may exceed the target quantity limit or underflow there. Keep using
  // the exact anchor so switching back can recover; typing still discards it.
  const base =
    d.anchor && Number.isFinite(d.anchor.base) && d.anchor.base > 0
      ? d.anchor.base
      : (resolveDraft(d, conv)?.base ?? null);
  if (base === null) return { text: d.text, unit, anchor: null };
  const q = conv.fromBase(base, unit);
  return { text: quantityInputText(q), unit, anchor: { base, quantity: q } };
}

/** Resolves a draft into canonical base + exact measure, or null when invalid. */
export function resolveDraft<U extends string>(
  d: QuantityDraft<U>,
  conv: Converter<U>,
): { base: number; measure: Measure<U> } | null {
  if (!(conv.units as readonly string[]).includes(d.unit)) return null;
  if (d.anchor !== null) {
    const { base, quantity } = d.anchor;
    if (base > 0 && Number.isFinite(base) && quantity > 0 && quantity <= MAX_QUANTITY)
      return { base, measure: { quantity, unit: d.unit } };
    return null;
  }
  const q = parseQuantity(d.text);
  if (q === null) return null;
  const base = conv.toBase(q, d.unit);
  if (!Number.isFinite(base) || base <= 0) return null;
  return { base, measure: { quantity: q, unit: d.unit } };
}

/** Unit option labels. Portion always shows its exact frozen gram basis. */
export const foodUnitLabel =
  (defaultServingGrams: number) =>
  (u: FoodUnit): string =>
    u === "portion" ? `Default portion (${fmtQuantity(defaultServingGrams)} g)` : UNIT_LABELS[u];
export const recipeUnitLabel = (u: RecipeUnit): string => UNIT_LABELS[u];

/** New food/ingredient draft: grams, defaulting to the snapshot's default portion weight. */
export const newFoodDraft = (defaultServingGrams: number): QuantityDraft<FoodUnit> =>
  draftFromBase(defaultServingGrams, "g", foodConverter(defaultServingGrams));

/** Draft for an existing amount, restoring the saved unit when present. */
export const foodDraftFor = (
  grams: number,
  defaultServingGrams: number,
  measure?: FoodMeasure,
): QuantityDraft<FoodUnit> =>
  draftFromBase(grams, measure?.unit ?? "g", foodConverter(defaultServingGrams), measure);

export const recipeDraftFor = (
  servings: number,
  conv: Converter<RecipeUnit>,
  measure?: RecipeMeasure,
): QuantityDraft<RecipeUnit> => {
  const unit = measure && conv.units.includes(measure.unit) ? measure.unit : "serving";
  return draftFromBase(servings, unit, conv, measure);
};

export const gramsBasis = (g: number) => `= ${fmtQuantity(g)} g`;
export const servingsBasis = (s: number) =>
  `= ${fmtQuantity(s)} ${s === 1 ? "serving" : "servings"}`;

/** Display text for a stored measure, e.g. "2 oz", "1.5 × default portion (40 g)". */
export function measureText(m: Measure<string>, defaultServingGrams?: number): string {
  const q = fmtQuantity(m.quantity);
  if (m.unit === "portion")
    return `${q} × default portion${defaultServingGrams ? ` (${fmtQuantity(defaultServingGrams)} g)` : ""}`;
  if (m.unit === "serving") return `${q} ${m.quantity === 1 ? "serving" : "servings"}`;
  return `${q} ${m.unit}`;
}

/**
 * After a recipe source reload: keep the represented amount (text + unit) and recompute against
 * the new basis. Servings are basis-independent, so their exact anchor is kept.
 */
export const rebaseRecipeDraft = (d: QuantityDraft<RecipeUnit>): QuantityDraft<RecipeUnit> =>
  d.unit === "serving" ? d : { text: d.text, unit: d.unit, anchor: null };
