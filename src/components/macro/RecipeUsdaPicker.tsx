import { QuantityField } from "./QuantityField";
import {
  foodConverter,
  foodUnitLabel,
  gramsBasis,
  newFoodDraft,
  resolveDraft,
  type FoodUnit,
  type QuantityDraft,
} from "@/domain/units";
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
  onAdd: (food: Food, amount: QuantityDraft<FoodUnit>) => void;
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
  onAdd: (food: Food, amount: QuantityDraft<FoodUnit>) => void;
  disabled: boolean;
}) {
  const id = useId();
  const guest = useGuest();
  const [amount, setAmount] = useState(() => newFoodDraft(food.defaultServingGrams));
  const conv = foodConverter(food.defaultServingGrams);
  const r = resolveDraft(amount, conv);
  const g = r?.base ?? 0;
  const n = scaleNutrients(food.per100g, g);
  const valid = !!r && g <= 100000 && Object.values(n).every(Number.isFinite);
  return (
    <div className="space-y-3">
      <Button type="button" size="sm" variant="ghost" onClick={onBack}>
        <ArrowLeft /> Back to results
      </Button>
      <p className="break-words font-semibold">{food.name}</p>
      {food.brand && <p className="text-sm text-muted-foreground">{food.brand}</p>}
      <QuantityField
        id={id}
        label="Amount"
        draft={amount}
        converter={conv}
        unitLabel={foodUnitLabel(food.defaultServingGrams)}
        basis={valid && amount.unit !== "g" ? gramsBasis(g) : null}
        onChange={setAmount}
      />
      {valid ? (
        <NutrientGrid n={n} />
      ) : (
        <p role="status">Enter a positive amount (up to 100000 g) with finite nutrients.</p>
      )}
      <UsdaAttribution fdcId={food.source?.fdcId} />
      <SaveUsdaFood key={food.id} food={food} />
      <Button
        type="button"
        disabled={!valid || disabled || guest.status !== "ready"}
        onClick={() => {
          onAdd(food, amount);
          onBack();
        }}
      >
        <Plus /> Add ingredient
      </Button>
    </div>
  );
}
