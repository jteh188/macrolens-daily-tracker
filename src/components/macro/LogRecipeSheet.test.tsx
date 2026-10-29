import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LogRecipeSheet } from "./LogRecipeSheet";
import type { LogRecipeTarget } from "./log-recipe-target";
import { GuestStoreProvider } from "@/state/guest-store";
import { useGuest } from "@/state/guest-context";
import { makeTestFactory, deleteTestDb } from "@/test/test-db";
import type { MacroLensDB, RecipeEntryRecord } from "@/storage/db";
import { createGuestRepository } from "@/storage/guest-repository";
import { FOODS, RECIPES } from "@/data/fixtures";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});
const clock = () => new Date(2026, 9, 29, 12);
const open = () => {
  const db = makeTestFactory().open();
  dbs.push(db);
  return db;
};

function Harness({ pick }: { pick: (g: ReturnType<typeof useGuest>) => LogRecipeTarget | null }) {
  const g = useGuest();
  const [target, setTarget] = useState<LogRecipeTarget | null>(null);
  return (
    <>
      <button disabled={g.status !== "ready" || !g.today} onClick={() => setTarget(pick(g))}>
        Open log
      </button>
      <p data-testid="count">{g.entries.length}</p>
      <LogRecipeSheet target={target} onClose={() => setTarget(null)} />
    </>
  );
}
const renderWith = (
  db: MacroLensDB,
  pick: (g: ReturnType<typeof useGuest>) => LogRecipeTarget | null,
) =>
  render(
    <GuestStoreProvider createDb={() => db} clock={clock}>
      <Harness pick={pick} />
    </GuestStoreProvider>,
  );
const openSheet = async () => {
  const b = await screen.findByRole("button", { name: "Open log" });
  await waitFor(() => expect(b).toBeEnabled());
  fireEvent.click(b);
};

describe("LogRecipeSheet", () => {
  it("logs fractional servings of an example to the chosen date and meal; cancel writes nothing", async () => {
    const db = open();
    const ex = RECIPES[0]!;
    renderWith(db, () => ({ source: "example", recipe: ex }));
    await openSheet();
    expect(screen.queryByLabelText(/grams/i)).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByTestId("log-destination")).toHaveTextContent("Thu 29 Oct 2026");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await openSheet();
    fireEvent.change(screen.getByLabelText("Servings eaten"), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Add to diary" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Servings eaten"), { target: { value: "1.5" } });
    fireEvent.click(screen.getByRole("radio", { name: "Dinner" }));
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-10-27" } });
    expect(await db.diaryEntries.count()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("1"));
    const [r] = (await db.diaryEntries.toArray()) as RecipeEntryRecord[];
    expect(r).toMatchObject({ kind: "recipe", servings: 1.5, meal: "dinner", date: "2026-10-27" });
    expect(r!.recipe.source).toBe("example");
  });

  it("stale personal recipe: shows conflict, reload keeps servings/date/meal, then logs the new revision", async () => {
    const db = open();
    const repo = createGuestRepository(db);
    await repo.initializeGuest();
    const id = crypto.randomUUID();
    const content = (name: string) => ({
      name,
      description: "",
      servings: 2,
      minutes: 0,
      ingredients: [{ id: crypto.randomUUID(), food: FOODS[0]!, grams: 100 }],
      steps: [],
    });
    await repo.saveRecipe({
      id,
      expectedRevision: null,
      content: content("Version one"),
      operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
    });
    renderWith(db, (g) => ({ source: "personal", recipe: g.recipes[0]! }));
    await openSheet();
    fireEvent.change(screen.getByLabelText("Servings eaten"), { target: { value: "2.25" } });
    fireEvent.click(screen.getByRole("radio", { name: "Snacks" }));
    const other = createGuestRepository(db);
    await other.saveRecipe({
      id,
      expectedRevision: 1,
      content: content("Version two"),
      operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
    });
    expect(await screen.findByText(/changed in another tab/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to diary" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reload current recipe" }));
    expect(screen.getByLabelText("Servings eaten")).toHaveValue(2.25);
    expect(screen.getByRole("radio", { name: "Snacks" })).toBeChecked();
    expect(screen.getByRole("heading", { name: /Version two/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("1"));
    const [r] = (await db.diaryEntries.toArray()) as RecipeEntryRecord[];
    expect(r!.recipe).toMatchObject({ name: "Version two", revision: 2 });
    expect(r!.servings).toBe(2.25);
  });

  it("storage failure keeps the sheet and draft; retry succeeds once", async () => {
    const db = open();
    renderWith(db, () => ({ source: "example", recipe: RECIPES[1]! }));
    await openSheet();
    fireEvent.change(screen.getByLabelText("Servings eaten"), { target: { value: "0.5" } });
    const spy = vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("boom"));
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    expect(await screen.findByText(/Couldn't add to diary/)).toBeInTheDocument();
    expect(screen.getByLabelText("Servings eaten")).toHaveValue(0.5);
    spy.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("1"));
    expect(await db.diaryEntries.count()).toBe(1);
  });
});

describe("LogRecipeSheet with final cooked weight", () => {
  it("logs 150 g as 1 serving; a reload to a weightless revision keeps 150 g but requires servings", async () => {
    const db = open();
    const repo = createGuestRepository(db);
    await repo.initializeGuest();
    const id = crypto.randomUUID();
    const content = (cookedWeightGrams?: number) => ({
      name: "Weighed stew",
      description: "",
      servings: 4,
      minutes: 0,
      ingredients: [{ id: crypto.randomUUID(), food: FOODS[0]!, grams: 300 }],
      steps: [],
      ...(cookedWeightGrams !== undefined ? { cookedWeightGrams } : {}),
    });
    await repo.saveRecipe({
      id,
      expectedRevision: null,
      content: content(600),
      operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
    });
    renderWith(db, (g) => ({ source: "personal", recipe: g.recipes[0]! }));
    await openSheet();
    fireEvent.change(screen.getByLabelText("Amount eaten unit"), { target: { value: "g" } });
    fireEvent.change(screen.getByLabelText("Amount eaten"), { target: { value: "150" } });
    expect(screen.getByTestId("log-destination")).toHaveTextContent("150 g (1 serving)");
    expect(screen.getByTestId("count")).toHaveTextContent("0");
    await createGuestRepository(db).saveRecipe({
      id,
      expectedRevision: 1,
      content: content(),
      operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Reload current recipe" }));
    expect(screen.getByLabelText("Servings eaten")).toHaveValue(150);
    expect(
      screen.getByText("This recipe has no final cooked weight. Choose servings."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to diary" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Servings eaten unit"), {
      target: { value: "serving" },
    });
    fireEvent.change(screen.getByLabelText("Servings eaten"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("1"));
    const [e] = (await db.diaryEntries.toArray()) as RecipeEntryRecord[];
    expect(e!.recipe.revision).toBe(2);
    expect(e!.servings).toBe(1);
    expect(e!.measure).toEqual({ quantity: 1, unit: "serving" });
  });
});
