import Dexie from "dexie";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { asFood } from "@/test/entries";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GuestStoreProvider } from "@/state/guest-store";
import { useGuest } from "@/state/guest-context";
import { makeTestFactory, deleteTestDb } from "@/test/test-db";
import { createGuestRepository } from "@/storage/guest-repository";
import type { MacroLensDB } from "@/storage/db";
import type { Food } from "@/domain/types";
import type { UsdaDetailResult, UsdaSearchResult } from "@/domain/usda";
import { recipeTotal } from "@/domain/nutrition";
import { RecipeEditor } from "./RecipeEditor";
import { AddFoodSheet } from "./AddFoodSheet";

const api = vi.hoisted(() => ({ search: vi.fn(), details: vi.fn() }));
vi.mock("@/lib/usda.functions", () => ({ searchUsdaFoods: api.search, getUsdaFood: api.details }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const f: Food = {
  id: "usda:170899",
  name: "Disposable USDA oats",
  brand: "Test brand",
  defaultServingGrams: 40,
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
  source: { provider: "usda", fdcId: 170899, dataType: "SR Legacy", retrievedAt: 12345 },
};
const item = { fdcId: 170899, description: f.name, dataType: "SR Legacy" as const };
const page: UsdaSearchResult = { ok: true, items: [item], page: 1, totalPages: 2, totalHits: 30 };
const detail: UsdaDetailResult = { ok: true, status: "complete", food: f };
const dbs: MacroLensDB[] = [];
let online = true;
beforeEach(() => {
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  api.search.mockResolvedValue(page);
  api.details.mockResolvedValue(detail);
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  api.search.mockReset();
  api.details.mockReset();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});
function Probe() {
  const guest = useGuest();
  return (
    <>
      <p data-testid="status">{guest.status}</p>
      <p data-testid="saved">{guest.savedUsdaFoods.length}</p>
      <p data-testid="entries">{guest.entries.length}</p>
      <button onClick={() => guest.openAdd("search", { date: "2026-10-29", meal: "lunch" })}>
        Open diary search
      </button>
    </>
  );
}
function setup(recipe = true) {
  const factory = makeTestFactory();
  const db = factory.open();
  dbs.push(db);
  const close = vi.fn(),
    done = vi.fn();
  render(
    <GuestStoreProvider createDb={() => db}>
      <Probe />
      {recipe ? <RecipeEditor onClose={close} onSaved={done} /> : <AddFoodSheet />}
    </GuestStoreProvider>,
  );
  const other = () => {
    const value = factory.open();
    dbs.push(value);
    return value;
  };
  return { db, close, done, other };
}
async function ready() {
  await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
}
function tab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });
}
async function searchDetail() {
  tab("USDA");
  fireEvent.change(await screen.findByLabelText("Search USDA foods"), {
    target: { value: "  oats  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  fireEvent.click(await screen.findByRole("button", { name: /Disposable USDA oats/ }));
  await screen.findByLabelText("Amount");
}
function deferred<T>() {
  let resolve: (value: T) => void = () => {
    throw new Error("Uninitialized promise");
  };
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("USDA ingredients and explicit saved-food actions", () => {
  it("recipe search/filter/pagination and ingredient insertion change draft only with exact nutrition", async () => {
    const { db, done } = setup();
    await ready();
    fireEvent.change(screen.getByLabelText("Recipe name"), { target: { value: "USDA draft" } });
    tab("USDA");
    expect(api.search).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("USDA data type"), { target: { value: "SR Legacy" } });
    fireEvent.change(screen.getByLabelText("Search USDA foods"), { target: { value: " oats " } });
    fireEvent.keyDown(screen.getByLabelText("Search USDA foods"), { key: "Enter" });
    await screen.findByRole("list", { name: "USDA results" });
    expect(api.search).toHaveBeenLastCalledWith({
      data: { query: "oats", page: 1, dataType: "SR Legacy" },
    });
    api.search.mockResolvedValueOnce({ ...page, page: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2 of 2");
    expect(api.search).toHaveBeenLastCalledWith({
      data: { query: "oats", page: 2, dataType: "SR Legacy" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Disposable USDA oats/ }));
    fireEvent.change(await screen.findByLabelText("Amount"), { target: { value: "200" } });
    expect(await db.savedUsdaFoods.count()).toBe(0);
    expect(await db.diaryEntries.count()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Add ingredient" }));
    expect(screen.getByLabelText("Amount · ingredient 1")).toHaveValue(200);
    expect(await db.recipes.count()).toBe(0);
    expect(await db.savedUsdaFoods.count()).toBe(0);
    expect(await db.customFoods.count()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    const recipe = (await db.recipes.toArray())[0];
    expect(recipe && recipeTotal(recipe.ingredients)).toEqual({
      kcal: 760,
      protein: 26,
      carbs: 120,
      fat: 14,
    });
    expect(recipe?.ingredients[0]?.food).toEqual(f);
    expect(await db.savedUsdaFoods.count()).toBe(0);
  });
  it("explicit save succeeds without a diary/recipe; cancellation retains food and no recipe", async () => {
    const { db, close } = setup();
    await ready();
    fireEvent.change(screen.getByLabelText("Recipe name"), { target: { value: "Cancel me" } });
    await searchDetail();
    fireEvent.click(screen.getByRole("button", { name: "Save to My foods" }));
    expect(await screen.findByText("Saved to My foods.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Already saved" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(close).toHaveBeenCalledOnce();
    expect(await db.savedUsdaFoods.count()).toBe(1);
    expect(await db.diaryEntries.count()).toBe(0);
    expect(await db.recipes.count()).toBe(0);
  });
  it("save failure retains selected details, grams and dirty draft; pending/double-submit commits once", async () => {
    const { db } = setup();
    await ready();
    fireEvent.change(screen.getByLabelText("Recipe name"), { target: { value: "Retained draft" } });
    await searchDetail();
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "42.12345" } });
    vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("injected"));
    fireEvent.click(screen.getByRole("button", { name: "Save to My foods" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save to My foods");
    expect(screen.getByLabelText("Amount")).toHaveValue(42.12345);
    expect(screen.getByLabelText("Recipe name")).toHaveValue("Retained draft");
    expect(await db.savedUsdaFoods.count()).toBe(0);
    const save = screen.getByRole("button", { name: "Save to My foods" });
    const gate = deferred<void>();
    const put = db.meta.put.bind(db.meta);
    // Keep the real write transaction pending while asserting the transient UI state.
    // Waiting for a label alone races a fast IndexedDB commit and can return a stale node.
    const pendingPut = vi
      .spyOn(db.meta, "put")
      .mockClear()
      .mockImplementationOnce((...args) =>
        Dexie.Promise.resolve(Dexie.waitFor(gate.promise)).then(() => put(...args)),
      );
    fireEvent.click(save);
    fireEvent.click(save);
    try {
      await waitFor(() => expect(pendingPut).toHaveBeenCalledTimes(1));
      expect(screen.getByRole("button", { name: "Saving to My foods…" })).toBeDisabled();
    } finally {
      await act(async () => gate.resolve());
    }
    await screen.findByText("Saved to My foods.");
    expect(await db.savedUsdaFoods.count()).toBe(1);
    expect(await db.diaryEntries.count()).toBe(0);
    expect(await db.recipes.count()).toBe(0);
  });
  it("incomplete/loading/error details cannot add or save and back/tab invalidate stale responses", async () => {
    setup();
    await ready();
    tab("USDA");
    const pending = deferred<UsdaDetailResult>();
    api.details.mockReturnValueOnce(pending.promise);
    fireEvent.change(screen.getByLabelText("Search USDA foods"), { target: { value: "oats" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await screen.findByRole("button", { name: /Disposable USDA oats/ }));
    expect(screen.queryByRole("button", { name: "Add ingredient" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save to My foods" })).toBeNull();
    tab("Example foods");
    await act(async () => pending.resolve(detail));
    expect(screen.queryByLabelText("Amount")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add ingredient" })).toBeNull();
    api.details.mockResolvedValueOnce({
      ok: true,
      status: "incomplete",
      dataType: "SR Legacy",
      problems: ["fat missing"],
    });
    tab("USDA");
    fireEvent.change(screen.getByLabelText("Search USDA foods"), { target: { value: "oats" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await screen.findByRole("button", { name: /Disposable USDA oats/ }));
    expect(await screen.findByText("fat missing")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add ingredient" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save to My foods" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to results" }));
    const late = deferred<UsdaDetailResult>();
    api.details.mockReturnValueOnce(late.promise);
    fireEvent.click(screen.getByRole("button", { name: /Disposable USDA oats/ }));
    fireEvent.click(screen.getByRole("button", { name: "Back to results" }));
    await act(async () => late.resolve(detail));
    expect(screen.queryByLabelText("Amount")).toBeNull();
  });
  it("saved USDA selection adds recipe ingredients offline with no requests, snapshots survive deletion and late lookup", async () => {
    const { db, done, other } = setup();
    await ready();
    await searchDetail();
    fireEvent.click(screen.getByRole("button", { name: "Save to My foods" }));
    await screen.findByText("Saved to My foods.");
    tab("My foods");
    online = false;
    api.search.mockClear();
    api.details.mockClear();
    fireEvent.change(screen.getByLabelText("Recipe name"), { target: { value: "Offline recipe" } });
    fireEvent.click(screen.getByRole("button", { name: /Disposable USDA oats/ }));
    fireEvent.change(screen.getByLabelText("Amount · ingredient 1"), { target: { value: "200" } });
    const remote = other(),
      repo = createGuestRepository(remote);
    await repo.initializeGuest();
    await act(async () => {
      await repo.saveUsdaFood({
        food: { ...f, per100g: { kcal: 1, protein: 0, carbs: 0, fat: 0 } },
        operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
      });
    });
    await act(async () => {
      await repo.deleteUsdaFood({
        id: f.id,
        operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect((await db.recipes.toArray())[0]?.ingredients[0]?.food).toEqual(f);
    expect(api.search).not.toHaveBeenCalled();
    expect(api.details).not.toHaveBeenCalled();
    expect(await db.savedUsdaFoods.count()).toBe(0);
  });
  it("diary explicit save does not log; My foods reuse offline rereads first snapshot; deletion blocks stale logging", async () => {
    const { db, other } = setup(false);
    await ready();
    fireEvent.click(screen.getByText("Open diary search"));
    await searchDetail();
    expect(await db.savedUsdaFoods.count()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Save to My foods" }));
    await screen.findByText("Saved to My foods.");
    expect(await db.diaryEntries.count()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    online = false;
    api.search.mockClear();
    api.details.mockClear();
    fireEvent.click(screen.getByText("Open diary search"));
    tab("My foods");
    const list = await screen.findByRole("list", { name: "My foods results" });
    expect(within(list).getByText(/USDA · SR Legacy/)).toBeInTheDocument();
    fireEvent.click(within(list).getByText(f.name));
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    await waitFor(() => expect(screen.getByTestId("entries")).toHaveTextContent("1"));
    expect(asFood((await db.diaryEntries.toArray())[0]).food).toEqual(f);
    fireEvent.click(screen.getByText("Open diary search"));
    tab("My foods");
    fireEvent.click(
      within(await screen.findByRole("list", { name: "My foods results" })).getByText(f.name),
    );
    const remote = other(),
      repo = createGuestRepository(remote);
    await repo.initializeGuest();
    await act(async () => {
      await repo.deleteUsdaFood({
        id: f.id,
        operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
      });
    });
    expect(await screen.findByText(/This saved food was deleted/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to diary" })).toBeDisabled();
    expect(await db.savedUsdaFoods.count()).toBe(0);
    expect(await db.diaryEntries.count()).toBe(1);
    expect(api.search).not.toHaveBeenCalled();
    expect(api.details).not.toHaveBeenCalled();
  });
  it("USDA library deletion confirms, preserves diary snapshot, and retries failure without losing food", async () => {
    const { db } = setup(false);
    await ready();
    fireEvent.click(screen.getByText("Open diary search"));
    await searchDetail();
    fireEvent.click(screen.getByRole("button", { name: "Save to My foods" }));
    await screen.findByText("Saved to My foods.");
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    await waitFor(() => expect(screen.getByTestId("entries")).toHaveTextContent("1"));
    fireEvent.click(screen.getByText("Open diary search"));
    tab("My foods");
    fireEvent.click(await screen.findByRole("button", { name: `Delete ${f.name} from My foods` }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await db.savedUsdaFoods.count()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: `Delete ${f.name} from My foods` }));
    vi.spyOn(db.meta, "put").mockRejectedValueOnce(new Error("injected"));
    fireEvent.click(screen.getByRole("button", { name: "Delete saved food" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't delete this saved food");
    expect(await db.savedUsdaFoods.count()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Delete saved food" }));
    await waitFor(async () => expect(await db.savedUsdaFoods.count()).toBe(0));
    expect(asFood((await db.diaryEntries.toArray())[0]).food).toEqual(f);
  });
});
