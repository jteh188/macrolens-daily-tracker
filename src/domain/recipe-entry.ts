import { isValidDateKey } from "./dates";
import { foodProblem, pickFood } from "./food";
import { recipeEntryNutrients, recipeTotal } from "./nutrition";
import { isUuid } from "./recipes";
import {
  cookedWeightProblem,
  fmtQuantity,
  foodConverter,
  measureProblem,
  measureText,
  pickMeasure,
  recipeConverter,
  resolveDraft,
  type QuantityDraft,
  type RecipeMeasure,
  type RecipeUnit,
} from "./units";
import {
  MEALS,
  type DiaryEntry,
  type Meal,
  type Recipe,
  type RecipeDiaryEntry,
  type RecipeSnapshot,
  type SavedRecipeRecord,
} from "./types";

/** Upper bound for servings eaten in one recipe entry. */
export const MAX_SERVINGS_EATEN = 1000;
const NUTRIENT_KEYS = ["kcal", "protein", "carbs", "fat"] as const;

const isMeal = (m: unknown): m is Meal =>
  typeof m === "string" && (MEALS as readonly string[]).includes(m);
const finiteRange = (n: unknown, max: number): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0 && n <= max;

export const isRecipeEntry = (e: { kind?: string }): e is RecipeDiaryEntry => e.kind === "recipe";

/** Display name for any diary entry. */
export const entryName = (e: DiaryEntry) => (e.kind === "recipe" ? e.recipe.name : e.food.name);

export const servingsLabel = (n: number) => `${n} ${n === 1 ? "serving" : "servings"}`;

/** Diary row amount: entered quantity/unit plus the canonical basis when it differs. */
export const entryAmountLabel = (e: DiaryEntry): string => {
  if (e.kind === "recipe") {
    const s = servingsLabel(Math.round(e.servings * 100) / 100);
    return e.measure && e.measure.unit !== "serving" ? `${measureText(e.measure)} · ${s}` : s;
  }
  const g = `${Math.round(e.grams * 10) / 10}g`;
  return e.measure && e.measure.unit !== "g"
    ? `${measureText(e.measure, e.food.defaultServingGrams)} · ${g}`
    : g;
};

/** Deep copy of only the snapshot fields (drops ingredient row ids and anything extra). */
export const pickRecipeSnapshot = (s: RecipeSnapshot): RecipeSnapshot => ({
  source: s.source,
  recipeId: s.recipeId,
  revision: s.revision,
  name: s.name,
  servings: s.servings,
  ingredients: s.ingredients.map((i) => ({
    food: pickFood(i.food),
    grams: i.grams,
    ...pickMeasure(i.measure),
  })),
  ...(s.cookedWeightGrams !== undefined ? { cookedWeightGrams: s.cookedWeightGrams } : {}),
});

/** Units this snapshot supports: mass only with an explicit final cooked weight. */
export const snapshotConverter = (s: RecipeSnapshot) =>
  recipeConverter(s.servings, s.cookedWeightGrams);

export const snapshotFromSaved = (r: SavedRecipeRecord): RecipeSnapshot =>
  pickRecipeSnapshot({
    source: "personal",
    recipeId: r.id,
    revision: r.revision,
    name: r.name,
    servings: r.servings,
    ingredients: r.ingredients,
    ...(r.cookedWeightGrams !== undefined ? { cookedWeightGrams: r.cookedWeightGrams } : {}),
  });

export const snapshotFromExample = (r: Recipe): RecipeSnapshot =>
  pickRecipeSnapshot({
    source: "example",
    recipeId: r.id,
    revision: null,
    name: r.name,
    servings: r.servings,
    ingredients: r.ingredients,
  });

export function recipeSnapshotProblem(s: unknown): string | null {
  if (!s || typeof s !== "object") return "recipe snapshot missing";
  const r = s as RecipeSnapshot;
  if (r.source === "personal") {
    if (!isUuid(r.recipeId)) return "personal recipe id invalid";
    if (!Number.isSafeInteger(r.revision) || (r.revision as number) < 1)
      return "personal recipe revision invalid";
  } else if (r.source === "example") {
    if (typeof r.recipeId !== "string" || !r.recipeId) return "example recipe id invalid";
    if (r.revision !== null) return "example recipe revision must be null";
  } else return "recipe source invalid";
  if (typeof r.name !== "string" || !r.name.trim() || r.name.length > 120)
    return "recipe name invalid";
  if (!finiteRange(r.servings, 100)) return "recipe yield invalid";
  if (!Array.isArray(r.ingredients) || r.ingredients.length < 1 || r.ingredients.length > 100)
    return "recipe ingredients invalid";
  for (const i of r.ingredients) {
    if (!i || typeof i !== "object" || !finiteRange(i.grams, 100000))
      return "ingredient grams invalid";
    const fp = foodProblem(i.food);
    if (fp) return fp;
    if (
      i.measure !== undefined &&
      measureProblem(i.measure, i.grams, foodConverter(i.food.defaultServingGrams))
    )
      return "ingredient measure invalid";
  }
  const cw = cookedWeightProblem(r.cookedWeightGrams);
  if (cw) return cw;
  const total = recipeTotal(r.ingredients);
  if (NUTRIENT_KEYS.some((k) => !Number.isFinite(total[k]))) return "recipe nutrients overflow";
  return null;
}

/** Validates a recipe diary entry (without createdAt). */
export function recipeEntryProblem(e: unknown): string | null {
  if (!e || typeof e !== "object") return "entry missing";
  const r = e as RecipeDiaryEntry;
  if (r.kind !== "recipe") return "entry kind invalid";
  if (typeof r.id !== "string" || !r.id) return "entry id missing";
  if (!isValidDateKey(r.date)) return "invalid date";
  if (!isMeal(r.meal)) return "invalid meal";
  if (!finiteRange(r.servings, MAX_SERVINGS_EATEN))
    return `servings must be above 0 and at most ${MAX_SERVINGS_EATEN}`;
  const sp = recipeSnapshotProblem(r.recipe);
  if (sp) return sp;
  if (r.measure !== undefined) {
    const mp = measureProblem(r.measure, r.servings, snapshotConverter(r.recipe));
    if (mp) return mp;
  }
  const n = recipeEntryNutrients(r);
  if (NUTRIENT_KEYS.some((k) => !Number.isFinite(n[k]))) return "nutrient values overflow";
  return null;
}

/** Parses a typed servings value. Returns an error message or the number. */
export function parseServings(raw: string): { value: number | null; error: string | null } {
  const t = raw.trim();
  const n = Number(t);
  if (t === "" || !Number.isFinite(n) || n <= 0 || n > MAX_SERVINGS_EATEN)
    return {
      value: null,
      error: `Enter servings above 0 and at most ${MAX_SERVINGS_EATEN} (for example 0.5 or 1.5).`,
    };
  return { value: n, error: null };
}

export interface RecipeLogDraft {
  amount: QuantityDraft<RecipeUnit>;
  meal: Meal;
  date: string;
}

export interface RecipeEntryChangesDraft {
  servings: number;
  measure?: RecipeMeasure;
  meal: Meal;
  date: string;
}

/**
 * Pure draft validation for logging or editing a recipe entry against a snapshot. Mass units
 * resolve through the snapshot's own final cooked weight only. When `legacyMeasure` is true
 * (editing an entry stored without a measure) an untouched servings amount omits the measure.
 */
export function validateRecipeLogDraft(
  d: RecipeLogDraft,
  snapshot: RecipeSnapshot,
  opts: { omitDefaultMeasure?: boolean } = {},
) {
  const errors: Partial<Record<"servings" | "date", string>> = {};
  const conv = snapshotConverter(snapshot);
  let resolved = null as ReturnType<typeof resolveDraft<RecipeUnit>>;
  if (d.amount.unit !== "serving" && snapshot.cookedWeightGrams === undefined)
    errors.servings = "This recipe has no final cooked weight. Choose servings.";
  else {
    resolved = resolveDraft(d.amount, conv);
    if (!resolved || resolved.base > MAX_SERVINGS_EATEN)
      errors.servings =
        d.amount.unit === "serving"
          ? `Enter servings above 0 and at most ${MAX_SERVINGS_EATEN} (for example 0.5 or 1.5).`
          : `Enter a positive amount (at most ${MAX_SERVINGS_EATEN} servings).`;
  }
  if (!isValidDateKey(d.date)) errors.date = "Enter a real date.";
  if (resolved && !errors.servings) {
    const n = recipeEntryNutrients({ recipe: snapshot, servings: resolved.base });
    if (NUTRIENT_KEYS.some((k) => !Number.isFinite(n[k])))
      errors.servings = "That many servings is too large to calculate.";
  }
  const ok = !errors.servings && !errors.date && resolved !== null;
  if (!ok || !resolved) return { errors, changes: null };
  const changes: RecipeEntryChangesDraft = {
    servings: resolved.base,
    ...(opts.omitDefaultMeasure && resolved.measure.unit === "serving"
      ? {}
      : { measure: resolved.measure }),
    meal: d.meal,
    date: d.date,
  };
  return { errors, changes };
}
