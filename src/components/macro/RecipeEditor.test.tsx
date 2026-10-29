import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecipeEditor } from "./RecipeEditor";
import { GuestStoreProvider } from "@/state/guest-store";
import { useGuest } from "@/state/guest-context";
import { makeTestFactory, deleteTestDb } from "@/test/test-db";
import type { MacroLensDB } from "@/storage/db";
import type { SavedRecipeRecord } from "@/domain/types";
import { createGuestRepository } from "@/storage/guest-repository";
import { FOODS } from "@/data/fixtures";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});
function Ready() {
  const guest = useGuest();
  return <p>{guest.status === "ready" ? "Ready" : "Waiting"}</p>;
}
function harness() {
  const h = makeTestFactory();
  const open = () => {
    const db = h.open();
    dbs.push(db);
    return db;
  };
  return { open };
}
function fill() {
  fireEvent.change(screen.getByLabelText("Recipe name"), {
    target: { value: "Disposable editor test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Rolled oats" }));
  fireEvent.change(screen.getByLabelText("Grams · ingredient 1"), {
    target: { value: "200.12345" },
  });
}
describe("recipe editor transactions and drafts", () => {
  it("preserves draft after failure, retries once and closes only after commit", async () => {
    const h = harness();
    const db = h.open();
    const done = vi.fn(),
      close = vi.fn();
    render(
      <GuestStoreProvider createDb={() => db}>
        <Ready />
        <RecipeEditor onClose={close} onSaved={done} />
      </GuestStoreProvider>,
    );
    await screen.findByText("Ready");
    fill();
    vi.spyOn(db.recipes, "put").mockRejectedValueOnce(new Error("injected"));
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save recipe");
    expect(screen.getByLabelText("Recipe name")).toHaveValue("Disposable editor test");
    expect(screen.getByLabelText("Grams · ingredient 1")).toHaveValue(200.12345);
    expect(done).not.toHaveBeenCalled();
    expect(await db.recipes.count()).toBe(0);
    const save = screen.getByRole("button", { name: "Save recipe" });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(await db.recipes.count()).toBe(1);
    expect((await db.recipes.toArray())[0]?.revision).toBe(1);
    expect(close).not.toHaveBeenCalled();
  });
  it("changed cancel confirms discard and never writes; unchanged cancel closes immediately", async () => {
    const h = harness();
    const db = h.open();
    const close = vi.fn();
    render(
      <GuestStoreProvider createDb={() => db}>
        <Ready />
        <RecipeEditor onClose={close} onSaved={vi.fn()} />
      </GuestStoreProvider>,
    );
    await screen.findByText("Ready");
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Cancel", exact: true }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.getByLabelText("Recipe name")).toHaveValue("Disposable editor test");
    fireEvent.click(screen.getByRole("button", { name: "Cancel", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(close).toHaveBeenCalledOnce();
    expect(await db.recipes.count()).toBe(0);
  });
  it("cross-tab edit keeps dirty draft, reload uses revision, deletion disables save", async () => {
    const h = harness(),
      db = h.open(),
      other = h.open(),
      repo = createGuestRepository(other);
    await repo.initializeGuest();
    const food = FOODS.find((f) => f.id === "oats");
    if (!food) throw new Error("Missing oats");
    const id = crypto.randomUUID();
    const content = {
      name: "Original",
      description: "",
      servings: 4,
      minutes: 0,
      ingredients: [{ id: crypto.randomUUID(), food, grams: 200 }],
      steps: [],
    };
    await repo.saveRecipe({
      id,
      expectedRevision: null,
      content,
      operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
    });
    const initial = await other.recipes.get(id);
    if (!initial) throw new Error("Missing recipe");
    render(
      <GuestStoreProvider createDb={() => db}>
        <Ready />
        <RecipeEditor initial={initial} onClose={vi.fn()} onSaved={vi.fn()} />
      </GuestStoreProvider>,
    );
    await screen.findByText("Ready");
    fireEvent.change(screen.getByLabelText("Recipe name"), { target: { value: "Unsaved draft" } });
    await act(async () => {
      await repo.saveRecipe({
        id,
        expectedRevision: 1,
        content: { ...content, name: "Other tab" },
        operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
      });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("changed in another tab");
    expect(screen.getByLabelText("Recipe name")).toHaveValue("Unsaved draft");
    expect(screen.getByRole("button", { name: "Save recipe" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reload saved recipe" }));
    expect(screen.getByLabelText("Recipe name")).toHaveValue("Other tab");
    await act(async () => {
      await repo.deleteRecipe({
        id,
        expectedRevision: 2,
        operation: { id: crypto.randomUUID(), issuedAt: Date.now() },
      });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");
    expect(screen.getByRole("button", { name: "Save recipe" })).toBeDisabled();
  });
  it("uses independent row IDs and copied My food snapshots even after source deletion", async () => {
    const h = harness(),
      db = h.open();
    const repo = createGuestRepository(db);
    await repo.initializeGuest();
    const f = {
      id: crypto.randomUUID(),
      name: "Disposable custom ingredient",
      brand: "Test",
      defaultServingGrams: 20,
      isCustom: true as const,
      per100g: { kcal: 10, protein: 0, carbs: 0, fat: 0 },
    };
    await repo.addEntry(
      { id: crypto.randomUUID(), food: f, grams: 10, date: "2026-10-26", meal: "lunch" },
      { saveToLibrary: true },
    );
    const done = vi.fn();
    render(
      <GuestStoreProvider createDb={() => db}>
        <Ready />
        <RecipeEditor onClose={vi.fn()} onSaved={done} />
      </GuestStoreProvider>,
    );
    await screen.findByText("Ready");
    fireEvent.change(screen.getByLabelText("Recipe name"), { target: { value: "Copies" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "My foods" }), {
      button: 0,
      ctrlKey: false,
    });
    const add = screen.getByRole("button", { name: /Disposable custom ingredient/ });
    fireEvent.click(add);
    fireEvent.click(add);
    await act(async () => {
      await repo.removeCustomFood(f.id);
    });
    fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    const record: SavedRecipeRecord | undefined = (await db.recipes.toArray())[0];
    expect(record?.ingredients).toHaveLength(2);
    expect(record?.ingredients[0]?.id).not.toBe(record?.ingredients[1]?.id);
    expect(record?.ingredients[0]?.food).toEqual(f);
  });
});
