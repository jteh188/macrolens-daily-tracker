import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GuestStoreProvider } from "@/state/guest-store";
import { useGuest } from "@/state/guest-context";
import { AddFoodSheet } from "./AddFoodSheet";
import { makeTestFactory, deleteTestDb } from "@/test/test-db";
import type { MacroLensDB } from "@/storage/db";
import { totalForEntries } from "@/domain/nutrition";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db);
});
function Launch() {
  const guest = useGuest();
  return (
    <>
      <button
        disabled={guest.status !== "ready"}
        onClick={() => guest.openAdd("scan", { date: "2026-11-07", meal: "dinner" })}
      >
        Open scan
      </button>
      <output data-testid="saved-food-count">{guest.customFoods.length}</output>
      <AddFoodSheet />
    </>
  );
}
function harness() {
  const db = makeTestFactory().open();
  dbs.push(db);
  render(
    <GuestStoreProvider createDb={() => db}>
      <Launch />
    </GuestStoreProvider>,
  );
  return db;
}
it("opens synthetic review without network or camera and commits ordinary snapshot entries", async () => {
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Network forbidden"));
  const db = harness();
  await waitFor(() => expect(screen.getByRole("button", { name: "Open scan" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Open scan" }));
  expect(screen.getByText(/Meal scanning isn't available/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Try offline ingredient review" }));
  expect(screen.getByText(/No photo or AI was used/)).toBeVisible();
  for (const checkbox of screen.getAllByRole("checkbox")) fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole("button", { name: "Log confirmed ingredients" }));
  await waitFor(async () => expect(await db.diaryEntries.count()).toBe(3));
  const entries = await db.diaryEntries.toArray();
  expect(
    entries.every((e) => e.date === "2026-11-07" && e.meal === "dinner" && e.kind !== "recipe"),
  ).toBe(true);
  expect(totalForEntries(entries).kcal).toBeCloseTo(502.5);
  await waitFor(() => expect(screen.queryByTestId("ingredient-review")).not.toBeInTheDocument());
  expect(network).not.toHaveBeenCalled();
});
it("discards drafts only after confirmation and leaves the database empty", async () => {
  const db = harness();
  await waitFor(() => expect(screen.getByRole("button", { name: "Open scan" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Open scan" }));
  fireEvent.click(screen.getByRole("button", { name: "Try offline ingredient review" }));
  fireEvent.change(screen.getByLabelText("Amount · ingredient 1"), { target: { value: "280" } });
  fireEvent.click(screen.getByRole("button", { name: "Discard review" }));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Keep reviewing" }),
  );
  expect(screen.getByLabelText("Amount · ingredient 1")).toHaveValue(280);
  fireEvent.click(screen.getByRole("button", { name: "Discard review" }));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard review" }),
  );
  await waitFor(() => expect(screen.queryByTestId("ingredient-review")).not.toBeInTheDocument());
  expect(await db.diaryEntries.count()).toBe(0);
});

it("keeps a selected hidden My foods ingredient tied to its library origin across live deletion", async () => {
  const db = harness();
  await waitFor(() => expect(screen.getByRole("button", { name: "Open scan" })).toBeEnabled());
  const id = crypto.randomUUID();
  await db.customFoods.add({
    id,
    name: "Synthetic test sugar",
    isCustom: true,
    defaultServingGrams: 5,
    per100g: { kcal: 400, protein: 0, carbs: 100, fat: 0 },
    createdAt: 1,
  });
  await waitFor(() => expect(screen.getByTestId("saved-food-count")).toHaveTextContent("1"));
  fireEvent.click(screen.getByRole("button", { name: "Open scan" }));
  fireEvent.click(screen.getByRole("button", { name: "Try offline ingredient review" }));
  fireEvent.change(screen.getByLabelText("Missing ingredient · local food snapshots"), {
    target: { value: id },
  });
  fireEvent.click(screen.getByText("Anything hidden? (optional)"));
  fireEvent.click(screen.getByRole("button", { name: "Add hidden ingredient" }));
  fireEvent.change(screen.getByLabelText("Amount · ingredient 4"), { target: { value: "5" } });
  await db.customFoods.delete(id);
  for (const checkbox of screen.getAllByRole("checkbox")) fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole("button", { name: "Log confirmed ingredients" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("This saved food was deleted");
  expect(await db.diaryEntries.count()).toBe(0);
  expect(await db.customFoods.count()).toBe(0);
});

it("closes the whole sheet after confirming a close request during review", async () => {
  const db = harness();
  await waitFor(() => expect(screen.getByRole("button", { name: "Open scan" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Open scan" }));
  fireEvent.click(screen.getByRole("button", { name: "Try offline ingredient review" }));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard review" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(await db.diaryEntries.count()).toBe(0);
});
