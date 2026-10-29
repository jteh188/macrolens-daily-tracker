import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { asFood } from "@/test/entries";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddFoodSheet } from "@/components/macro/AddFoodSheet";
import { GuestStoreProvider } from "@/state/guest-store";
import { useGuest } from "@/state/guest-context";
import type { MacroLensDB } from "@/storage/db";
import { createGuestRepository } from "@/storage/guest-repository";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db).catch(() => undefined);
});

function setup() {
  const t = makeTestFactory();
  const createDb = () => {
    const db = t.open();
    dbs.push(db);
    return db;
  };
  const clock = () => new Date(2026, 9, 26, 12, 0);
  render(
    <GuestStoreProvider createDb={createDb} clock={clock}>
      <Probe />
      <AddFoodSheet />
    </GuestStoreProvider>,
  );
  return { createDb };
}

function Probe() {
  const g = useGuest();
  return (
    <div>
      <p data-testid="status">{g.status}</p>
      <p data-testid="entries">
        {g.entries
          .map(asFood)
          .map((e) => `${e.food.name}:${e.grams}:${e.date}`)
          .join("|")}
      </p>
      <p data-testid="foods">{g.customFoods.length}</p>
      <button onClick={() => g.openAdd("manual", { date: "2026-10-20", meal: "lunch" })}>
        open manual
      </button>
      <button onClick={() => g.openAdd("search", { date: "2026-10-21", meal: "dinner" })}>
        open search
      </button>
    </div>
  );
}

const ready = () => waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
const fillManual = (name: string) => {
  const set = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  set("Food name", name);
  set("Serving (grams)", "80");
  set("Calories (kcal)", "200");
  set("Protein (g)", "10");
  set("Carbs (g)", "20");
  set("Fat (g)", "5");
};
const openMyFoods = async () => {
  fireEvent.click(screen.getByText("open search"));
  const tab = await screen.findByRole("tab", { name: "My foods" });
  fireEvent.mouseDown(tab, { button: 0 });
  await waitFor(() => expect(tab).toHaveAttribute("aria-selected", "true"));
};

describe("My foods", () => {
  it("unchecked manual entry saves nothing to My foods; empty state offers manual add", async () => {
    setup();
    await ready();
    fireEvent.click(screen.getByText("open manual"));
    fillManual("Plain");
    expect(screen.getByLabelText("Save to My foods for reuse")).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Add entry" }));
    await waitFor(() => expect(screen.getByTestId("entries")).toHaveTextContent("Plain:80"));
    expect(screen.getByTestId("foods")).toHaveTextContent("0");
    await openMyFoods();
    expect(await screen.findByText("No saved foods yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add manually" })).toBeInTheDocument();
  });

  it("saves a manual food, then searches, scales and logs it to the captured date", async () => {
    setup();
    await ready();
    fireEvent.click(screen.getByText("open manual"));
    fillManual("Flapjack");
    fireEvent.click(screen.getByLabelText("Save to My foods for reuse"));
    fireEvent.click(screen.getByRole("button", { name: "Add entry" }));
    await waitFor(() => expect(screen.getByTestId("foods")).toHaveTextContent("1"));
    await openMyFoods();
    fireEvent.change(screen.getByLabelText("Search foods"), { target: { value: "FLAP" } });
    const list = await screen.findByRole("list", { name: "My foods results" });
    expect(within(list).getByText("Default serving 80g")).toBeInTheDocument();
    fireEvent.click(within(list).getByText("Flapjack"));
    fireEvent.change(await screen.findByLabelText("Amount (grams)"), { target: { value: "150" } });
    expect(screen.getByText("Nutrients for 150g")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    await waitFor(() =>
      expect(screen.getByTestId("entries")).toHaveTextContent(
        "Flapjack:80:2026-10-20|Flapjack:150:2026-10-21",
      ),
    );
  });

  it("a selected food deleted elsewhere blocks logging and is not recreated", async () => {
    const { createDb } = setup();
    await ready();
    fireEvent.click(screen.getByText("open manual"));
    fillManual("Gone");
    fireEvent.click(screen.getByLabelText("Save to My foods for reuse"));
    fireEvent.click(screen.getByRole("button", { name: "Add entry" }));
    await waitFor(() => expect(screen.getByTestId("foods")).toHaveTextContent("1"));
    await openMyFoods();
    fireEvent.click(
      within(await screen.findByRole("list", { name: "My foods results" })).getByText("Gone"),
    );
    await screen.findByLabelText("Amount (grams)");
    const other = createDb();
    const repo = createGuestRepository(other);
    await repo.initializeGuest();
    const id = (await other.customFoods.toArray())[0]!.id;
    await repo.removeCustomFood(id);
    expect(await screen.findByText(/This saved food was deleted/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add to diary" })).toBeDisabled();
    expect(await other.customFoods.count()).toBe(0);
    expect(await other.diaryEntries.count()).toBe(1);
  });

  it("delete asks for confirmation; cancel keeps the food, confirm removes only the food", async () => {
    setup();
    await ready();
    fireEvent.click(screen.getByText("open manual"));
    fillManual("Temp");
    fireEvent.click(screen.getByLabelText("Save to My foods for reuse"));
    fireEvent.click(screen.getByRole("button", { name: "Add entry" }));
    await waitFor(() => expect(screen.getByTestId("foods")).toHaveTextContent("1"));
    await openMyFoods();
    fireEvent.click(await screen.findByRole("button", { name: "Delete Temp from My foods" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("foods")).toHaveTextContent("1");
    fireEvent.click(screen.getByRole("button", { name: "Delete Temp from My foods" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete saved food" }));
    await waitFor(() => expect(screen.getByTestId("foods")).toHaveTextContent("0"));
    expect(screen.getByTestId("entries")).toHaveTextContent("Temp:80");
  });

  it("a storage error while My foods is open shows an error with retry, not loading or empty", async () => {
    const { createDb } = setup();
    await ready();
    fireEvent.click(screen.getByText("open manual"));
    fillManual("Kept");
    fireEvent.click(screen.getByLabelText("Save to My foods for reuse"));
    fireEvent.click(screen.getByRole("button", { name: "Add entry" }));
    await waitFor(() => expect(screen.getByTestId("foods")).toHaveTextContent("1"));
    await openMyFoods();
    fireEvent.change(screen.getByLabelText("Search foods"), { target: { value: "kep" } });
    await screen.findByRole("list", { name: "My foods results" });
    const other = createDb();
    await other.customFoods.put({
      id: "bad",
      name: "",
      isCustom: true,
      defaultServingGrams: 1,
      per100g: { kcal: 1, protein: 0, carbs: 0, fat: 0 },
      createdAt: 1,
    });
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("error"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load My foods.");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("Loading My foods…")).toBeNull();
    expect(screen.queryByText("No saved foods yet")).toBeNull();
    expect(screen.queryByRole("list", { name: "My foods results" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete .* from My foods/ })).toBeNull();
    expect(screen.getByLabelText("Search foods")).toHaveValue("kep");
    expect(await other.customFoods.count()).toBe(2);
  });
});
