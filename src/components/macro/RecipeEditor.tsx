import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FOODS } from "@/data/fixtures";
import { pickFood } from "@/domain/food";
import { normalizeRecipe } from "@/domain/recipes";
import { recipeTotal, recipePerServing } from "@/domain/nutrition";
import type { Food, SavedRecipeRecord } from "@/domain/types";
import type { RecipeOperation } from "@/storage/db";
import { describeStorageError } from "@/storage/guest-repository";
import { useGuest } from "@/state/guest-context";
import { GuestGate } from "./GuestGate";
import { NutrientGrid } from "./MacroBits";
import { draftContent, ingredientAmount, recipeDraft, type RecipeDraft } from "./recipe-draft";
import { QuantityField } from "./QuantityField";
import {
  foodConverter,
  foodUnitLabel,
  gramsBasis,
  newFoodDraft,
  type FoodUnit,
  type QuantityDraft,
} from "@/domain/units";
import { useUsdaSearch } from "./use-usda-search";
import { RecipeUsdaPicker } from "./RecipeUsdaPicker";
import { UsdaAttribution } from "./UsdaSearch";

export function RecipeEditor({
  initial,
  onClose,
  onSaved,
}: {
  initial?: SavedRecipeRecord;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const guest = useGuest();
  const [expected, setExpected] = useState(initial);
  const [baseline, setBaseline] = useState(() => recipeDraft(initial));
  const [draft, setDraft] = useState(() => recipeDraft(initial));
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [recipeId] = useState(() => initial?.id ?? null);
  const newId = useRef<string | null>(recipeId);
  const operation = useRef<RecipeOperation | null>(null);
  const [tab, setTab] = useState("examples");
  const [query, setQuery] = useState("");
  const usda = useUsdaSearch();
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const live =
    expected && guest.status === "ready"
      ? guest.recipes.find((r) => r.id === expected.id)
      : undefined;
  const gone = !!expected && guest.status === "ready" && !live;
  const conflict = !!live && live.revision !== expected?.revision && !pending;
  const normalized = normalizeRecipe(draftContent(draft));
  const valid = normalized.value;
  const edit = (patch: Partial<RecipeDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    operation.current = null;
    setError(null);
  };
  const close = () => {
    if (pendingRef.current) return;
    if (dirty) setDiscard(true);
    else onClose();
  };
  const reload = () => {
    if (!live) return;
    const next = recipeDraft(live);
    setExpected(live);
    setDraft(next);
    setBaseline(next);
    operation.current = null;
    setError(null);
  };
  const add = (
    food: Food,
    amount: QuantityDraft<FoodUnit> = newFoodDraft(food.defaultServingGrams),
  ) =>
    edit({
      ingredients: [
        ...draft.ingredients,
        { id: crypto.randomUUID(), food: pickFood(food), amount },
      ],
    });
  const save = async () => {
    if (pendingRef.current || !valid || gone || conflict || guest.status !== "ready" || !dirty)
      return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const id = (newId.current ??= crypto.randomUUID());
    const op = (operation.current ??= { id: crypto.randomUUID(), issuedAt: Date.now() });
    try {
      await guest.saveRecipe({
        id,
        expectedRevision: expected?.revision ?? null,
        content: valid,
        operation: op,
      });
      pendingRef.current = false;
      setPending(false);
      onSaved(id);
    } catch (e) {
      setError(`Couldn't save recipe. ${describeStorageError(e).message}`);
      pendingRef.current = false;
      setPending(false);
    }
  };
  const foods = (
    tab === "examples"
      ? FOODS
      : [...guest.customFoods, ...guest.savedUsdaFoods].sort(
          (a, b) =>
            a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id),
        )
  ).filter((f) => f.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <Sheet open onOpenChange={(open) => !open && close()}>
        <SheetContent
          side="bottom"
          className="mx-auto flex max-h-[92vh] w-full max-w-3xl flex-col gap-0 overflow-hidden bg-popover p-0"
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            close();
          }}
          onInteractOutside={(e) => {
            e.preventDefault();
            close();
          }}
        >
          <SheetHeader className="border-b border-border px-5 py-4 text-left">
            <SheetTitle>{initial ? "Edit recipe" : "Create recipe"}</SheetTitle>
            <SheetDescription className="sr-only">
              Personal recipe ingredients and preparation
            </SheetDescription>
          </SheetHeader>
          <form
            noValidate
            aria-busy={pending}
            className="space-y-5 overflow-y-auto p-5"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {guest.status !== "ready" && (
              <GuestGate>
                <span />
              </GuestGate>
            )}
            {gone && (
              <p role="alert" className="text-destructive">
                This recipe is no longer available.
              </p>
            )}
            {conflict && (
              <div role="alert" className="space-y-2">
                <p>This recipe changed in another tab.</p>
                <Button type="button" variant="secondary" onClick={reload}>
                  Reload saved recipe
                </Button>
              </div>
            )}
            <fieldset disabled={pending || gone || guest.status !== "ready"} className="space-y-5">
              <div>
                <Label htmlFor="recipe-name">Recipe name</Label>
                <Input
                  id="recipe-name"
                  value={draft.name}
                  maxLength={120}
                  onChange={(e) => edit({ name: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="recipe-description">Description</Label>
                <Textarea
                  id="recipe-description"
                  value={draft.description}
                  maxLength={1000}
                  onChange={(e) => edit({ description: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="recipe-servings">Servings</Label>
                  <Input
                    id="recipe-servings"
                    type="number"
                    step="any"
                    min="0"
                    max="100"
                    value={draft.servings}
                    onChange={(e) => edit({ servings: e.target.value })}
                  />
                </div>
                <div className="col-span-2">
                  <Label htmlFor="recipe-cooked-weight">
                    Final cooked weight (grams, optional)
                  </Label>
                  <Input
                    id="recipe-cooked-weight"
                    type="number"
                    step="any"
                    min="0"
                    max="100000"
                    inputMode="decimal"
                    value={draft.cookedWeight}
                    aria-describedby="recipe-cooked-weight-help"
                    onChange={(e) => edit({ cookedWeight: e.target.value })}
                  />
                  <p id="recipe-cooked-weight-help" className="mt-1 text-xs text-muted-foreground">
                    Weigh the finished dish to log future portions by weight. Leave blank to log
                    servings only. It never changes the servings above.
                  </p>
                </div>
                <div>
                  <Label htmlFor="recipe-minutes">Preparation minutes</Label>
                  <Input
                    id="recipe-minutes"
                    type="number"
                    min="0"
                    max="1440"
                    value={draft.minutes}
                    onChange={(e) => edit({ minutes: e.target.value })}
                  />
                </div>
              </div>
              <section aria-label="Ingredients" className="space-y-3">
                <h2 className="font-display font-bold">Ingredients</h2>
                {draft.ingredients.map((row, index) => (
                  <div key={row.id} className="flex items-end gap-2 border-b border-border pb-3">
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-semibold">{row.food.name}</p>
                      {row.food.brand && (
                        <p className="text-xs text-muted-foreground">{row.food.brand}</p>
                      )}
                      <QuantityField
                        id={`ingredient-${row.id}`}
                        label={`Amount · ingredient ${index + 1}`}
                        draft={row.amount}
                        converter={foodConverter(row.food.defaultServingGrams)}
                        unitLabel={foodUnitLabel(row.food.defaultServingGrams)}
                        basis={
                          row.amount.unit !== "g" && Number.isFinite(ingredientAmount(row).grams)
                            ? gramsBasis(ingredientAmount(row).grams)
                            : null
                        }
                        onChange={(amount) =>
                          edit({
                            ingredients: draft.ingredients.map((i) =>
                              i.id === row.id ? { ...i, amount } : i,
                            ),
                          })
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ingredient ${index + 1}`}
                      title="Remove ingredient"
                      onClick={() =>
                        edit({ ingredients: draft.ingredients.filter((i) => i.id !== row.id) })
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))}
                <Tabs
                  value={tab}
                  onValueChange={(value) => {
                    usda.reset();
                    setTab(value);
                  }}
                >
                  <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="examples">Example foods</TabsTrigger>
                    <TabsTrigger value="mine">My foods</TabsTrigger>
                    <TabsTrigger value="usda">USDA</TabsTrigger>
                  </TabsList>
                </Tabs>
                {tab === "usda" ? (
                  <RecipeUsdaPicker
                    ctl={usda}
                    onAdd={add}
                    onLocal={() => {
                      usda.reset();
                      setTab("mine");
                    }}
                    disabled={draft.ingredients.length >= 100}
                  />
                ) : (
                  <>
                    <Label htmlFor="ingredient-search" className="sr-only">
                      Search ingredients
                    </Label>
                    <Input
                      id="ingredient-search"
                      placeholder="Search ingredients"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                    <ul className="max-h-48 overflow-y-auto divide-y divide-border">
                      {foods.map((food) => (
                        <li key={food.id}>
                          <Button
                            type="button"
                            variant="ghost"
                            className="h-auto w-full justify-start whitespace-normal py-2 text-left"
                            disabled={draft.ingredients.length >= 100}
                            onClick={() => add(food)}
                          >
                            <Plus className="shrink-0" />
                            <span>
                              {food.name}
                              {food.source && (
                                <span className="block text-xs text-muted-foreground">
                                  USDA · {food.source.dataType}
                                </span>
                              )}
                              {food.brand && (
                                <span className="block text-xs text-muted-foreground">
                                  {food.brand}
                                </span>
                              )}
                            </span>
                          </Button>
                          {food.source && <UsdaAttribution fdcId={food.source.fdcId} />}
                        </li>
                      ))}
                    </ul>
                    {!foods.length && (
                      <p className="text-sm text-muted-foreground">
                        {tab === "mine" && !guest.customFoods.length && !guest.savedUsdaFoods.length
                          ? "No saved foods."
                          : "No matching foods."}
                      </p>
                    )}
                  </>
                )}
              </section>
              <section className="space-y-3" aria-label="Instructions">
                <h2 className="font-display font-bold">Instructions</h2>
                {draft.steps.map((step, index) => (
                  <div key={index} className="flex items-start gap-2">
                    <div className="flex-1">
                      <Label htmlFor={`recipe-step-${index}`}>Step {index + 1}</Label>
                      <Textarea
                        id={`recipe-step-${index}`}
                        maxLength={1000}
                        value={step}
                        onChange={(e) =>
                          edit({
                            steps: draft.steps.map((s, n) => (n === index ? e.target.value : s)),
                          })
                        }
                      />
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      title="Remove step"
                      aria-label={`Remove step ${index + 1}`}
                      onClick={() => edit({ steps: draft.steps.filter((_, n) => n !== index) })}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="secondary"
                  disabled={draft.steps.length >= 50}
                  onClick={() => edit({ steps: [...draft.steps, ""] })}
                >
                  <Plus />
                  Add step
                </Button>
              </section>
            </fieldset>
            {valid && (
              <div aria-live="polite" className="grid gap-4 sm:grid-cols-2">
                <section>
                  <h2 className="mb-2 font-semibold">Whole recipe</h2>
                  <NutrientGrid n={recipeTotal(valid.ingredients)} />
                </section>
                <section>
                  <h2 className="mb-2 font-semibold">Per serving</h2>
                  <NutrientGrid n={recipePerServing(valid) ?? recipeTotal([])} />
                </section>
              </div>
            )}
            {normalized.error && (
              <p role="status" className="text-sm text-muted-foreground">
                {normalized.error}
              </p>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="secondary" disabled={pending} onClick={close}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  pending || !dirty || !valid || conflict || gone || guest.status !== "ready"
                }
              >
                {pending ? "Saving…" : "Save recipe"}
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard recipe changes?</AlertDialogTitle>
            <AlertDialogDescription>Your unsaved changes will be lost.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={onClose}>Discard changes</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
