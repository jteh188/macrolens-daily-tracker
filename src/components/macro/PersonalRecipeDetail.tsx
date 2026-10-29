import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { useGuest } from "@/state/guest-context";
import type { SavedRecipeRecord } from "@/domain/types";
import type { RecipeOperation } from "@/storage/db";
import { describeStorageError } from "@/storage/guest-repository";
import { recipeTotal, recipePerServing, fmtKcal, scaleNutrients } from "@/domain/nutrition";
import { measureText } from "@/domain/units";
import { GuestGate } from "./GuestGate";
import { NutrientGrid } from "./MacroBits";
import { RecipeEditor } from "./RecipeEditor";
import { LogRecipeSheet } from "./LogRecipeSheet";

export function PersonalRecipeDetail({ recipeId }: { recipeId: string }) {
  const guest = useGuest();
  const [editing, setEditing] = useState<SavedRecipeRecord | null>(null);
  const [deleting, setDeleting] = useState<SavedRecipeRecord | null>(null);
  const [logging, setLogging] = useState<SavedRecipeRecord | null>(null);
  const [pending, setPending] = useState(false);
  const guard = useRef(false);
  const op = useRef<RecipeOperation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recipe =
    guest.status === "ready" ? guest.recipes.find((r) => r.id === recipeId) : undefined;
  const changed = !!recipe && !!deleting && recipe.revision !== deleting.revision;
  const remove = async () => {
    if (!deleting || guard.current || changed || guest.status !== "ready") return;
    guard.current = true;
    setPending(true);
    setError(null);
    try {
      await guest.deleteRecipe({
        id: deleting.id,
        expectedRevision: deleting.revision,
        operation: (op.current ??= { id: crypto.randomUUID(), issuedAt: Date.now() }),
      });
      setDeleting(null);
    } catch (e) {
      setError(`Couldn't delete recipe. ${describeStorageError(e).message}`);
    } finally {
      guard.current = false;
      setPending(false);
    }
  };
  return (
    <div className="space-y-5">
      <Link to="/recipes" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" />
        Recipes
      </Link>
      <GuestGate>
        {recipe ? (
          <>
            <header className="space-y-2">
              <h1 className="break-words font-display text-3xl font-bold">{recipe.name}</h1>
              {recipe.description && (
                <p className="break-words text-muted-foreground">{recipe.description}</p>
              )}
              <p className="text-sm text-muted-foreground">
                {recipe.servings} servings{recipe.minutes > 0 ? ` · ${recipe.minutes} min` : ""}
              </p>
              {recipe.cookedWeightGrams !== undefined && (
                <p className="text-sm text-muted-foreground">
                  Final cooked weight: {recipe.cookedWeightGrams} g
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setLogging(recipe)} disabled={!guest.today}>
                  <Plus />
                  Add to diary
                </Button>
                <Button variant="secondary" onClick={() => setEditing(recipe)}>
                  <Pencil />
                  Edit recipe
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDeleting(recipe);
                    setError(null);
                    op.current = null;
                  }}
                >
                  <Trash2 />
                  Delete recipe
                </Button>
              </div>
            </header>
            <div className="grid gap-5 sm:grid-cols-2">
              <section>
                <h2 className="mb-3 font-semibold">Per serving</h2>
                <NutrientGrid n={recipePerServing(recipe) ?? recipeTotal([])} />
              </section>
              <section>
                <h2 className="mb-3 font-semibold">Whole recipe</h2>
                <NutrientGrid n={recipeTotal(recipe.ingredients)} />
              </section>
            </div>
            <section>
              <h2 className="mb-2 font-display font-bold">Ingredients</h2>
              <ul className="divide-y divide-border">
                {recipe.ingredients.map((i) => (
                  <li key={i.id} className="flex justify-between gap-3 py-3 text-sm">
                    <span className="min-w-0 break-words">
                      <span className="font-semibold">{i.food.name}</span>
                      {i.food.brand && (
                        <span className="block text-xs text-muted-foreground">{i.food.brand}</span>
                      )}
                      <span className="block text-muted-foreground">
                        {i.measure && i.measure.unit !== "g"
                          ? `${measureText(i.measure, i.food.defaultServingGrams)} · `
                          : ""}
                        {i.grams}g
                      </span>
                    </span>
                    <span className="shrink-0 tabular">
                      {fmtKcal(scaleNutrients(i.food.per100g, i.grams).kcal)} kcal
                    </span>
                  </li>
                ))}
              </ul>
            </section>
            {!!recipe.steps.length && (
              <section>
                <h2 className="mb-2 font-display font-bold">Method</h2>
                <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
                  {recipe.steps.map((step, i) => (
                    <li key={i} className="break-words">
                      {step}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </>
        ) : (
          <div role="status">
            <h1 className="font-display text-2xl font-bold">Recipe not found</h1>
            <p className="mt-2 text-muted-foreground">
              This personal recipe is no longer available in this browser.
            </p>
          </div>
        )}
      </GuestGate>
      <LogRecipeSheet
        target={logging ? { source: "personal", recipe: logging } : null}
        onClose={() => setLogging(null)}
      />
      {editing && (
        <RecipeEditor
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={() => setEditing(null)}
        />
      )}
      <AlertDialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open && !guard.current) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete recipe?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes this personal recipe from this browser.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {changed && (
            <div role="alert">
              <p>This recipe changed in another tab.</p>
              <Button
                variant="secondary"
                onClick={() => {
                  setDeleting(recipe ?? null);
                  op.current = null;
                  setError(null);
                }}
              >
                Reload saved recipe
              </Button>
            </div>
          )}
          {guest.status !== "ready" && (
            <GuestGate>
              <span />
            </GuestGate>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending || changed || guest.status !== "ready"}
              onClick={(e) => {
                e.preventDefault();
                void remove();
              }}
            >
              {pending ? "Deleting…" : "Delete recipe"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
