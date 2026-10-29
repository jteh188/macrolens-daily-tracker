import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowLeft, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogRecipeSheet } from "@/components/macro/LogRecipeSheet";
import { useGuest } from "@/state/guest-context";
import { NutrientGrid } from "@/components/macro/MacroBits";
import { RECIPES } from "@/data/fixtures";
import { fmtKcal, recipeTotal, perServing, scaleNutrients } from "@/domain/nutrition";

export const Route = createFileRoute("/recipes_/$recipeId")({
  loader: ({ params }) => {
    const recipe = RECIPES.find((r) => r.id === params.recipeId);
    if (!recipe) throw notFound();
    return { recipe };
  },
  head: ({ loaderData }) => {
    const t = loaderData ? `${loaderData.recipe.name} — MacroLens` : "Recipe not found — MacroLens";
    const d = loaderData?.recipe.description ?? "Recipe not found.";
    return {
      meta: [
        { title: t },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "description", content: d },
        { property: "og:title", content: t },
        { property: "og:description", content: d },
      ],
    };
  },
  notFoundComponent: () => (
    <div className="py-10 text-center">
      <p className="font-semibold">Recipe not found.</p>
      <Link to="/recipes" className="text-primary underline">
        Back to recipes
      </Link>
    </div>
  ),
  component: RecipeDetail,
});

function RecipeDetail() {
  const { recipe } = Route.useLoaderData();
  const total = recipeTotal(recipe.ingredients);
  const ps = perServing(total, recipe.servings);
  const guest = useGuest();
  const [logging, setLogging] = useState(false);
  return (
    <div className="space-y-5">
      <Link
        to="/recipes"
        className="inline-flex items-center gap-1 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Recipes
      </Link>
      <div>
        <h1 className="font-display text-3xl font-bold">{recipe.name}</h1>
        <p className="mt-1 text-muted-foreground">{recipe.description}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {recipe.servings} servings · {recipe.minutes} min
        </p>
        <Button
          className="mt-3"
          onClick={() => setLogging(true)}
          disabled={guest.status !== "ready" || !guest.today}
        >
          <Plus /> Add to diary
        </Button>
        {guest.status === "error" && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {guest.error?.message}
          </p>
        )}
      </div>
      <LogRecipeSheet
        target={logging ? { source: "example", recipe } : null}
        onClose={() => setLogging(false)}
      />
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-3xl border border-border bg-card p-4" aria-labelledby="ps">
          <h2 id="ps" className="mb-3 font-semibold">
            Per serving
          </h2>
          {ps ? (
            <NutrientGrid n={ps} />
          ) : (
            <p className="text-sm text-destructive">Invalid servings.</p>
          )}
        </section>
        <section className="rounded-3xl border border-border bg-card p-4" aria-labelledby="tot">
          <h2 id="tot" className="mb-3 font-semibold">
            Whole recipe
          </h2>
          <NutrientGrid n={total} />
        </section>
      </div>
      <section className="rounded-3xl border border-border bg-card" aria-labelledby="ing">
        <h2 id="ing" className="border-b border-border px-4 py-3 font-display font-bold">
          Ingredients
        </h2>
        <ul className="divide-y divide-border">
          {recipe.ingredients.map((i) => (
            <li key={i.food.id} className="flex justify-between gap-3 px-4 py-3 text-sm">
              <span className="min-w-0">
                <span className="font-semibold">{i.food.name}</span>{" "}
                <span className="text-muted-foreground">· {i.grams}g</span>
              </span>
              <span className="tabular shrink-0 font-semibold">
                {fmtKcal(scaleNutrients(i.food.per100g, i.grams).kcal)} kcal
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="steps">
        <h2 id="steps" className="mb-2 font-display font-bold">
          Method
        </h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          {recipe.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </section>
    </div>
  );
}
