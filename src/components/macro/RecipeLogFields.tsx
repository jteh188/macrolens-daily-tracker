import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { snapshotConverter, type RecipeLogDraft } from "@/domain/recipe-entry";
import type { RecipeSnapshot } from "@/domain/types";
import { recipeUnitLabel, resolveDraft, servingsBasis } from "@/domain/units";
import { MealPicker } from "./AddFoodSheet";
import { QuantityField } from "./QuantityField";

/**
 * Amount eaten (servings, or mass only when the logged snapshot has a final cooked weight),
 * meal and date controls shared by recipe log and edit.
 */
export function RecipeLogFields({
  idBase,
  draft,
  snapshot,
  errors,
  disabled,
  onChange,
}: {
  idBase: string;
  draft: RecipeLogDraft;
  snapshot: RecipeSnapshot;
  errors: Partial<Record<"servings" | "date", string>>;
  disabled?: boolean;
  onChange: (patch: Partial<RecipeLogDraft>) => void;
}) {
  const conv = snapshotConverter(snapshot);
  const r =
    draft.amount.unit !== "serving" && !errors.servings ? resolveDraft(draft.amount, conv) : null;
  return (
    <fieldset disabled={disabled} className="space-y-5">
      <QuantityField
        id={`${idBase}-s`}
        label={conv.units.length > 1 ? "Amount eaten" : "Servings eaten"}
        draft={draft.amount}
        converter={conv}
        unitLabel={recipeUnitLabel}
        error={errors.servings}
        basis={r ? servingsBasis(r.base) : null}
        onChange={(amount) => onChange({ amount })}
      />
      <p className="-mt-3 text-xs text-muted-foreground">
        {snapshot.cookedWeightGrams !== undefined
          ? `Final cooked weight ${snapshot.cookedWeightGrams} g makes ${snapshot.servings} servings.`
          : "Servings only: this recipe has no final cooked weight."}
      </p>
      <MealPicker
        name={`${idBase}-meal`}
        value={draft.meal}
        onChange={(meal) => onChange({ meal })}
      />
      <div>
        <Label htmlFor={`${idBase}-d`} className="mb-1.5 block text-sm">
          Date
        </Label>
        <Input
          id={`${idBase}-d`}
          type="date"
          required
          value={draft.date}
          onChange={(e) => onChange({ date: e.target.value })}
          className="h-11"
          aria-invalid={!!errors.date}
          aria-describedby={errors.date ? `${idBase}-d-err` : undefined}
        />
        {errors.date && (
          <p id={`${idBase}-d-err`} className="mt-1 text-sm text-destructive">
            {errors.date}
          </p>
        )}
      </div>
    </fieldset>
  );
}
