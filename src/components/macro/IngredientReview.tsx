import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuantityField } from "./QuantityField";
import { NutrientGrid } from "./MacroBits";
import type {
  Food,
  FoodDiaryEntry,
  IngredientReviewRow,
  Meal,
  IngredientEntrySources,
} from "@/domain/types";
import { foodProblem, pickFood } from "@/domain/food";
import { foodConverter, foodDraftFor, foodUnitLabel, gramsBasis } from "@/domain/units";
import {
  confirmedIngredientEntries,
  reviewRows,
  reviewAmount,
  reviewImpact,
  reviewPriorities,
  reviewRange,
  reviewNutrition,
} from "@/domain/ingredient-review";
import { parseScanProposal } from "@/domain/scan";
import { MEALS, MEAL_LABELS } from "@/domain/types";
import { describeStorageError } from "@/storage/guest-repository";

/** Reusable offline review. Caller supplies proposals, validated catalog and atomic save.
 * No provider, USDA lookup, photo or persistence is invoked while drafting. */
export function IngredientReview({
  proposal,
  foods,
  date,
  initialMeal,
  onSave,
  onSaved,
  onCancel,
  onBusyChange,
  libraryOrigins,
}: {
  proposal: unknown;
  foods: readonly Food[];
  date: string;
  initialMeal: Meal;
  onSave: (entries: FoodDiaryEntry[], sources?: IngredientEntrySources) => Promise<void>;
  libraryOrigins?: Record<string, "manual" | "usda">;
  onSaved: () => void;
  onCancel: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const prefix = useId();
  const [rows, setRows] = useState(() => reviewRows(proposal, foods));
  const [meal, setMeal] = useState(initialMeal);
  const [addFood, setAddFood] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const frozen = useRef<FoodDiaryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [catalog] = useState(() =>
    foods
      .filter((f, i) => !foodProblem(f) && foods.findIndex((x) => x.id === f.id) === i)
      .map(pickFood),
  );
  const [origins] = useState(() => ({ ...libraryOrigins }));
  const main = parseScanProposal(proposal)?.mainIngredientId;
  const update = (id: string, changes: Partial<IngredientReviewRow>) =>
    setRows(
      (rs) => rs?.map((r) => (r.id === id ? { ...r, ...changes, confirmed: false } : r)) ?? null,
    );
  const add = (visibility: IngredientReviewRow["visibility"]) => {
    const food = catalog.find((f) => f.id === addFood);
    if (!food || !rows || rows.length >= 30) return;
    const id = crypto.randomUUID();
    setRows([
      ...rows,
      {
        id,
        label: food.name,
        visibility,
        food: pickFood(food),
        quantity: { text: "", unit: "g", anchor: null },
        low: "",
        high: "",
        confirmed: false,
      },
    ]);
    setAddFood("");
    // Keep a keyboard user at the newly added amount, without moving existing rows on edits.
    requestAnimationFrame(() => document.getElementById(`${prefix}-${id}-amount`)?.focus());
  };
  if (!rows)
    return (
      <div role="alert" className="space-y-3">
        <p>These ingredient predictions are invalid. Nothing was logged.</p>
        <Button onClick={onCancel}>Back</Button>
      </div>
    );
  const total = reviewNutrition(rows);
  const valid = !!confirmedIngredientEntries(
    rows,
    date,
    meal,
    rows.map((r) => r.id),
  );
  const submit = async () => {
    if (pending.current) return;
    const entries =
      frozen.current ??
      confirmedIngredientEntries(
        rows,
        date,
        meal,
        rows.map(() => crypto.randomUUID()),
      );
    if (!entries) return;
    frozen.current = entries; // Keep exact snapshots + IDs even after an ambiguous failed save.
    pending.current = true;
    setBusy(true);
    setLocked(true);
    setError(null);
    onBusyChange?.(true);
    let saved = false;
    try {
      const sources: IngredientEntrySources = {};
      for (const entry of entries) {
        const origin = origins[entry.food.id];
        if (origin) sources[entry.id] = origin;
      }
      await onSave(entries, sources);
      saved = true;
    } catch (e) {
      setError(
        `Couldn't log ingredients. ${describeStorageError(e).message} Retry keeps the same submission; nothing will be overwritten.`,
      );
    } finally {
      pending.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
    if (saved) onSaved();
  };
  return (
    <div className="min-w-0 space-y-5 pb-3" data-testid="ingredient-review">
      <div className="rounded-xl border border-primary/40 bg-accent p-3 text-sm">
        <p className="font-semibold">Offline example · synthetic predictions</p>
        <p>No photo or AI was used. Logging adds these example ingredients to your local diary.</p>
      </div>
      <p className="text-sm text-muted-foreground">
        Ranges are editable estimates, not statistically calibrated intervals. Calories use the
        chosen food snapshot and your confirmed amount. Unknown ingredients may affect the total.
      </p>
      <div>
        <Label htmlFor={`${prefix}-meal`}>Meal · {date}</Label>
        <select
          id={`${prefix}-meal`}
          value={meal}
          disabled={locked}
          onChange={(e) => setMeal(e.target.value as Meal)}
          className="mt-1 block h-11 w-full rounded-md border border-input bg-background px-2"
        >
          {MEALS.map((m) => (
            <option key={m} value={m}>
              {MEAL_LABELS[m]}
            </option>
          ))}
        </select>
      </div>
      {rows.length > 0 && (
        <section aria-label="Correction priorities" className="rounded-xl bg-secondary p-3 text-sm">
          <p className="font-semibold">Review biggest calorie impacts first</p>
          <p className="text-xs text-muted-foreground">
            Quantity spans assume the selected food is correct; they do not measure food-identity
            uncertainty.
          </p>
          <ol className="mt-2 space-y-1">
            {reviewPriorities(rows)
              .slice(0, 3)
              .map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    disabled={locked}
                    className="text-left underline underline-offset-2"
                    onClick={() => document.getElementById(`${prefix}-${r.id}-amount`)?.focus()}
                  >
                    {r.food?.name ?? r.label}:{" "}
                    {reviewImpact(r) === null
                      ? "impact unknown — check food and range"
                      : `${Math.round(reviewImpact(r)!)} kcal quantity span`}
                  </button>
                </li>
              ))}
          </ol>
        </section>
      )}
      <div className="space-y-4">
        {rows.map((r, index) => {
          const id = `${prefix}-${r.id}`;
          const amount = reviewAmount(r);
          const range = reviewRange(r);
          return (
            <fieldset
              key={r.id}
              disabled={locked}
              className="min-w-0 space-y-3 rounded-xl border border-border p-3"
              data-testid="ingredient-row"
            >
              <legend className="max-w-full break-words px-1 text-sm font-semibold">
                Ingredient {index + 1}
                {r.id === main ? " · Main ingredient" : ""}
                {r.visibility === "possible-hidden" ? " · Added hidden ingredient" : ""}
              </legend>
              <p className="break-words text-xs text-muted-foreground">Suggested: {r.label}</p>
              <div>
                <Label htmlFor={`${id}-food`}>Food · ingredient {index + 1}</Label>
                <select
                  id={`${id}-food`}
                  value={r.food?.id ?? ""}
                  className="mt-1 h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm"
                  onChange={(e) => {
                    const food = catalog.find((f) => f.id === e.target.value);
                    const old = reviewAmount(r);
                    update(r.id, {
                      food: food ? pickFood(food) : null,
                      quantity:
                        food && old
                          ? foodDraftFor(old.base, food.defaultServingGrams)
                          : { text: "", unit: "g", anchor: null },
                    });
                  }}
                >
                  <option value="">Choose a food snapshot</option>
                  {catalog.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                      {f.source ? " · saved USDA" : f.isCustom ? " · My foods" : " · example"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor={`${id}-low`}>Low estimate (g) · {index + 1}</Label>
                  <Input
                    id={`${id}-low`}
                    type="number"
                    step="any"
                    min="0"
                    value={r.low}
                    onChange={(e) => update(r.id, { low: e.target.value })}
                    aria-invalid={!range.valid}
                    aria-describedby={!range.valid ? `${id}-range-error` : undefined}
                  />
                </div>
                <div>
                  <Label htmlFor={`${id}-high`}>High estimate (g) · {index + 1}</Label>
                  <Input
                    id={`${id}-high`}
                    type="number"
                    step="any"
                    min="0"
                    value={r.high}
                    onChange={(e) => update(r.id, { high: e.target.value })}
                    aria-invalid={!range.valid}
                    aria-describedby={!range.valid ? `${id}-range-error` : undefined}
                  />
                </div>
              </div>
              {!range.valid && (
                <p id={`${id}-range-error`} className="text-sm text-destructive">
                  Use 0 ≤ low ≤ high, high above 0 and at most 100000 g; or leave both blank for
                  unknown.
                </p>
              )}
              <QuantityField
                id={`${id}-amount`}
                label={`Amount · ingredient ${index + 1}`}
                draft={r.quantity}
                converter={foodConverter(r.food?.defaultServingGrams ?? 100)}
                unitLabel={foodUnitLabel(r.food?.defaultServingGrams ?? 100)}
                basis={amount ? gramsBasis(amount.base) : null}
                error={
                  !amount ? "Choose a food and enter an amount above 0 and at most 100000 g." : null
                }
                onChange={(quantity) => update(r.id, { quantity })}
              />
              <p className="text-xs text-muted-foreground">
                {reviewImpact(r) === null
                  ? "Calorie impact unknown until food and range are known."
                  : `Quantity uncertainty: ${Math.round(reviewImpact(r)!)} kcal span for this food.`}{" "}
                Your chosen amount may be outside the estimate.
              </p>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0 accent-primary"
                  checked={r.confirmed}
                  disabled={!amount || !range.valid}
                  onChange={(e) =>
                    setRows(
                      rows.map((x) => (x.id === r.id ? { ...x, confirmed: e.target.checked } : x)),
                    )
                  }
                />
                Confirm food and amount · ingredient {index + 1}
              </label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setRows(rows.filter((x) => x.id !== r.id));
                  requestAnimationFrame(() => document.getElementById(`${prefix}-add`)?.focus());
                }}
                aria-label={`Remove ingredient ${index + 1}`}
              >
                Remove
              </Button>
            </fieldset>
          );
        })}
      </div>
      <fieldset disabled={locked || rows.length >= 30} className="min-w-0 space-y-2">
        <Label htmlFor={`${prefix}-add`}>Missing ingredient · local food snapshots</Label>
        <select
          id={`${prefix}-add`}
          value={addFood}
          onChange={(e) => setAddFood(e.target.value)}
          className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">Choose a food to add</option>
          {catalog.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="secondary"
          disabled={!addFood}
          onClick={() => add("visible")}
        >
          Add ingredient
        </Button>
        <details className="rounded-xl border border-border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Anything hidden? (optional)</summary>
          <p className="my-2 text-muted-foreground">
            Oil, sugar, sauce or another ingredient? Choose its local food snapshot above, then add
            it here. Skip this section freely. Only rows you add and confirm will be logged.
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={!addFood}
            onClick={() => add("possible-hidden")}
          >
            Add hidden ingredient
          </Button>
        </details>
      </fieldset>
      <section aria-label="Final nutrition" className="space-y-2">
        <p className="text-sm font-semibold">Selected amounts · {rows.length} ingredients</p>
        {total && rows.length ? (
          <NutrientGrid n={total} />
        ) : (
          <p className="text-sm">Nutrition incomplete. Choose valid foods and amounts.</p>
        )}
        <p className="text-xs text-muted-foreground">
          Preview uses chosen quantities, not interval midpoints after edits. Food identity and
          hidden ingredients can still be uncertain.
        </p>
      </section>
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Discard review
        </Button>
        <Button
          type="button"
          className="min-w-0 flex-1"
          disabled={busy || (!locked && !valid)}
          onClick={() => void submit()}
        >
          {busy
            ? "Saving ingredients…"
            : locked
              ? "Retry same ingredient log"
              : "Log confirmed ingredients"}
        </Button>
      </div>
    </div>
  );
}
