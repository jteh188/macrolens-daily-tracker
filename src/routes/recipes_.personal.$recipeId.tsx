import { createFileRoute } from "@tanstack/react-router";
import { PersonalRecipeDetail } from "@/components/macro/PersonalRecipeDetail";

export const Route = createFileRoute("/recipes_/personal/$recipeId")({
  head: () => ({
    meta: [
      { title: "Personal recipe — MacroLens" },
      {
        name: "description",
        content:
          "Your personal recipe, saved in this browser with ingredient snapshots and calculated macros.",
      },
      { property: "og:title", content: "Personal recipe — MacroLens" },
      {
        property: "og:description",
        content: "Personal recipe ingredients and nutrition saved locally in MacroLens.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: PersonalRecipePage,
});
function PersonalRecipePage() {
  const { recipeId } = Route.useParams();
  return <PersonalRecipeDetail key={recipeId} recipeId={recipeId} />;
}
