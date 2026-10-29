import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PersonalRecipeDetail } from "./PersonalRecipeDetail";
import { GuestStoreProvider } from "@/state/guest-store";
import { makeTestFactory, deleteTestDb } from "@/test/test-db";
import type { MacroLensDB } from "@/storage/db";
import { createGuestRepository } from "@/storage/guest-repository";
import { FOODS } from "@/data/fixtures";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));
const dbs: MacroLensDB[] = [];
afterEach(async () => {
  cleanup();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});
const open = () => {
  const db = makeTestFactory().open();
  dbs.push(db);
  return db;
};
describe("personal detail local navigation", () => {
  it("server and first-client stay neutral, then a direct ID loads persisted values", async () => {
    const db = open(),
      repo = createGuestRepository(db);
    await repo.initializeGuest();
    const food = FOODS.find((f) => f.id === "oats");
    if (!food) throw new Error("Missing food");
    const id = crypto.randomUUID();
    await repo.saveRecipe({
      id,
      expectedRevision: null,
      content: {
        name: "Direct recipe",
        description: "Saved description",
        servings: 2.5,
        minutes: 0,
        cookedWeightGrams: 600,
        ingredients: [
          { id: crypto.randomUUID(), food, grams: 12.3456 },
          {
            id: crypto.randomUUID(),
            food,
            grams: 60,
            measure: { quantity: 1.5, unit: "portion" },
          },
        ],
        steps: ["Saved step"],
      },
      operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
    });
    const tree = (
      <GuestStoreProvider createDb={() => db}>
        <PersonalRecipeDetail recipeId={id} />
      </GuestStoreProvider>
    );
    const server = renderToString(tree);
    expect(server).toContain("guest-loading");
    expect(server).not.toContain("Direct recipe");
    expect(server).not.toContain("Recipe not found");
    render(tree);
    expect(screen.getByTestId("guest-loading")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Direct recipe" })).toBeInTheDocument();
    expect(screen.getByText("12.3456g")).toBeInTheDocument();
    expect(screen.getByText("2.5 servings")).toBeInTheDocument();
    expect(screen.getByText("Final cooked weight: 600 g")).toBeInTheDocument();
    expect(screen.getByText("1.5 × default portion (40 g) · 60g")).toBeInTheDocument();
  });
  it("genuinely missing is shown only after ready", async () => {
    const db = open();
    render(
      <GuestStoreProvider createDb={() => db}>
        <PersonalRecipeDetail recipeId={crypto.randomUUID()} />
      </GuestStoreProvider>,
    );
    expect(screen.queryByText("Recipe not found")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Recipe not found" })).toBeInTheDocument();
  });
  it("storage error is not mistaken for a missing recipe", async () => {
    const db = open();
    await db.open();
    await db.recipes.put({ id: crypto.randomUUID() } as never);
    render(
      <GuestStoreProvider createDb={() => db}>
        <PersonalRecipeDetail recipeId={crypto.randomUUID()} />
      </GuestStoreProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Guest data unavailable");
    expect(screen.queryByText("Recipe not found")).not.toBeInTheDocument();
  });
});
