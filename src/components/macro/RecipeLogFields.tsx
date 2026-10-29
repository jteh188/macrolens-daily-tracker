import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { RecipeLogDraft } from "@/domain/recipe-entry";
import { MealPicker } from "./AddFoodSheet";

/** Servings eaten, meal and date controls shared by recipe log and edit. No unit choices. */
export function RecipeLogFields({
  idBase,
  draft,
  errors,
  disabled,
  onChange,
}: {
  idBase: string;
  draft: RecipeLogDraft;
  errors: Partial<Record<"servings" | "date", string>>;
  disabled?: boolean;
  onChange: (patch: Partial<RecipeLogDraft>) => void;
}) {
  return (
    <fieldset disabled={disabled} className="space-y-5">
      <div>
        <Label htmlFor={`${idBase}-s`} className="mb-1.5 block text-sm">
          Servings eaten
        </Label>
        <Input
          id={`${idBase}-s`}
          type="number"
          inputMode="decimal"
          min={0}
          max={1000}
          step="any"
          value={draft.servings}
          onChange={(e) => onChange({ servings: e.target.value })}
          className="h-11"
          aria-invalid={!!errors.servings}
          aria-describedby={errors.servings ? `${idBase}-s-err` : undefined}
        />
        {errors.servings && (
          <p id={`${idBase}-s-err`} className="mt-1 text-sm text-destructive">
            {errors.servings}
          </p>
        )}
      </div>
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
