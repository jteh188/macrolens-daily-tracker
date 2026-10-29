import { useId, useState } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { scaleNutrients } from "@/domain/nutrition";
import type { Food } from "@/domain/types";
import { useGuest } from "@/state/guest-context";
import { NutrientGrid } from "./MacroBits";
import { SaveUsdaFood } from "./SaveUsdaFood";
import { UsdaAttribution, UsdaDetailStatus, UsdaSearchPanel } from "./UsdaSearch";
import type { UsdaSearchController } from "./use-usda-search";

export function RecipeUsdaPicker({
  ctl,
  onAdd,
  onLocal,
  disabled,
}: {
  ctl: UsdaSearchController;
  onAdd: (food: Food, grams: number) => void;
  onLocal: () => void;
  disabled: boolean;
}) {
  if (ctl.detail.status === "ready")
    return (
      <IngredientDetail
        key={ctl.detail.food.id}
        food={ctl.detail.food}
        onBack={ctl.closeDetail}
        onAdd={onAdd}
        disabled={disabled}
      />
    );
  if (ctl.detail.status !== "idle") return <UsdaDetailStatus ctl={ctl} onManual={onLocal} />;
  return <UsdaSearchPanel ctl={ctl} onManual={onLocal} embedded />;
}

function IngredientDetail({
  food,
  onBack,
  onAdd,
  disabled,
}: {
  food: Food;
  onBack: () => void;
  onAdd: (food: Food, grams: number) => void;
  disabled: boolean;
}) {
  const id = useId();
  const guest = useGuest();
  const [grams, setGrams] = useState(String(food.defaultServingGrams));
  const g = Number(grams);
  const n = scaleNutrients(food.per100g, g);
  const valid =
    grams.trim() !== "" &&
    Number.isFinite(g) &&
    g > 0 &&
    g <= 100000 &&
    Object.values(n).every(Number.isFinite);
  return (
    <div className="space-y-3">
      <Button type="button" size="sm" variant="ghost" onClick={onBack}>
        <ArrowLeft /> Back to results
      </Button>
      <p className="break-words font-semibold">{food.name}</p>
      {food.brand && <p className="text-sm text-muted-foreground">{food.brand}</p>}
      <Label htmlFor={id}>Amount (grams)</Label>
      <Input
        id={id}
        type="number"
        step="any"
        min="0"
        max="100000"
        value={grams}
        onChange={(e) => setGrams(e.target.value)}
        aria-invalid={!valid}
      />
      {valid ? (
        <NutrientGrid n={n} />
      ) : (
        <p role="status">Enter a positive amount up to 100000 grams with finite nutrients.</p>
      )}
      <UsdaAttribution fdcId={food.source?.fdcId} />
      <SaveUsdaFood key={food.id} food={food} />
      <Button
        type="button"
        disabled={!valid || disabled || guest.status !== "ready"}
        onClick={() => {
          onAdd(food, g);
          onBack();
        }}
      >
        <Plus /> Add ingredient
      </Button>
    </div>
  );
}
