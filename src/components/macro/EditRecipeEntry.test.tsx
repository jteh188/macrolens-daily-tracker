import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { EditDiaryEntrySheet } from "./EditDiaryEntrySheet";
import { GuestStoreProvider } from "@/state/guest-store";
import { useGuest } from "@/state/guest-context";
import { makeTestFactory, deleteTestDb } from "@/test/test-db";
import type { DiaryEntryRecord, MacroLensDB, RecipeEntryRecord } from "@/storage/db";
import { createGuestRepository } from "@/storage/guest-repository";
import { RECIPES } from "@/data/fixtures";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  cleanup();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});

function Harness() {
  const g = useGuest();
  const [e, setE] = useState<DiaryEntryRecord | null>(null);
  return (
    <>
      <button disabled={!g.entries[0]} onClick={() => setE(g.entries[0] ?? null)}>
        Open edit
      </button>
      <EditDiaryEntrySheet entry={e} onClose={() => setE(null)} />
    </>
  );
}

describe("editing a recipe diary entry", () => {
  it("shows servings (never grams) and saves servings/meal/date with the snapshot unchanged", async () => {
    const db = makeTestFactory().open();
    dbs.push(db);
    const repo = createGuestRepository(db);
    await repo.initializeGuest();
    const op = { id: crypto.randomUUID(), issuedAt: Date.now() };
    await repo.logRecipe({
      source: "example",
      recipeId: RECIPES[0]!.id,
      operation: op,
      date: "2026-10-29",
      meal: "lunch",
      servings: 1.5,
    });
    const before = (await db.diaryEntries.get(op.id)) as RecipeEntryRecord;
    render(
      <GuestStoreProvider createDb={() => db}>
        <Harness />
      </GuestStoreProvider>,
    );
    const b = await screen.findByRole("button", { name: "Open edit" });
    await waitFor(() => expect(b).toBeEnabled());
    fireEvent.click(b);
    expect(screen.getByTestId("edit-recipe-name")).toHaveTextContent(RECIPES[0]!.name);
    expect(screen.queryByLabelText(/grams/i)).toBeNull();
    const input = screen.getByLabelText("Servings eaten");
    expect(input).toHaveValue(1.5);
    fireEvent.change(input, { target: { value: "0.5" } });
    fireEvent.click(screen.getByRole("radio", { name: "Breakfast" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(async () =>
      expect(((await db.diaryEntries.get(op.id)) as RecipeEntryRecord).servings).toBe(0.5),
    );
    const after = (await db.diaryEntries.get(op.id)) as RecipeEntryRecord;
    expect(after).toEqual({ ...before, servings: 0.5, meal: "breakfast" });
  });
});
