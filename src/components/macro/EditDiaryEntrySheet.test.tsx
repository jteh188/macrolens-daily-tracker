import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { asFood } from "@/test/entries";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FoodDiaryEntry } from "@/domain/types";
import { GuestStoreProvider } from "@/state/guest-store";
import { useGuest } from "@/state/guest-context";
import type { DiaryEntryRecord, MacroLensDB } from "@/storage/db";
import { createGuestRepository } from "@/storage/guest-repository";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";
import { EditDiaryEntrySheet } from "./EditDiaryEntrySheet";
import { validateEditDraft } from "./edit-validation";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
import { toast } from "sonner";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db).catch(() => undefined);
});

const mk = (over: Partial<FoodDiaryEntry> = {}): FoodDiaryEntry => ({
  id: crypto.randomUUID(),
  date: "2026-10-20",
  meal: "lunch",
  grams: 150,
  food: {
    id: "test-bar",
    name: "Test bar",
    per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
    defaultServingGrams: 50,
  },
  ...over,
});

function Harness() {
  const { entries, status } = useGuest();
  const [editing, setEditing] = useState<DiaryEntryRecord | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  if (status !== "ready") return <p>loading</p>;
  return (
    <div>
      <h1 ref={heading} tabIndex={-1}>
        Diary
      </h1>
      <p data-testid="grams">
        {entries
          .map(asFood)
          .map((e) => `${e.food.name}:${e.grams}:${e.meal}:${e.date}`)
          .join("|")}
      </p>
      {entries.map((e) => (
        <button
          key={e.id}
          onClick={(ev) => {
            opener.current = ev.currentTarget;
            setEditing(e);
          }}
        >
          Edit {asFood(e).food.name}
        </button>
      ))}
      <EditDiaryEntrySheet
        entry={editing}
        onClose={() => setEditing(null)}
        returnFocus={() => {
          const el = opener.current;
          if (el?.isConnected) el.focus();
          else heading.current?.focus();
        }}
      />
    </div>
  );
}

async function setup(...seed: FoodDiaryEntry[]) {
  const t = makeTestFactory();
  const createDb = () => {
    const db = t.open();
    dbs.push(db);
    return db;
  };
  const other = t.open();
  dbs.push(other);
  const otherRepo = createGuestRepository(other);
  await otherRepo.initializeGuest();
  for (const e of seed) await otherRepo.addEntry(e);
  const providerDbs: MacroLensDB[] = [];
  render(
    <GuestStoreProvider
      createDb={() => {
        const d = createDb();
        providerDbs.push(d);
        return d;
      }}
      clock={() => new Date(2026, 9, 28, 12)}
    >
      <Harness />
    </GuestStoreProvider>,
  );
  await screen.findByText("Diary");
  return { other, otherRepo, providerDbs };
}

const dialog = () => screen.getByRole("dialog");
const grams = () => within(dialog()).getByLabelText("Amount") as HTMLInputElement;
const save = () => within(dialog()).getByRole("button", { name: /Save changes|Saving/ });

const gd = (text: string) => ({ text, unit: "g" as const, anchor: null });
describe("validateEditDraft", () => {
  it("accepts positive decimals and real dates only", () => {
    expect(
      validateEditDraft({ amount: gd("12.5"), meal: "lunch", date: "2026-10-20" }, 40).changes,
    ).toEqual({
      grams: 12.5,
      measure: { quantity: 12.5, unit: "g" },
      meal: "lunch",
      date: "2026-10-20",
    });
    for (const g of ["", "0", "-1", "abc", "Infinity"])
      expect(
        validateEditDraft({ amount: gd(g), meal: "lunch", date: "2026-10-20" }, 40).errors.grams,
      ).toBeTruthy();
    expect(
      validateEditDraft({ amount: gd("1"), meal: "lunch", date: "2026-02-30" }, 40).errors.date,
    ).toBeTruthy();
  });
  it("portion uses the entry's own default grams; legacy grams omit the measure", () => {
    const portion = { text: "1.5", unit: "portion" as const, anchor: null };
    expect(
      validateEditDraft({ amount: portion, meal: "lunch", date: "2026-10-20" }, 40).changes,
    ).toMatchObject({ grams: 60, measure: { quantity: 1.5, unit: "portion" } });
    const legacy = validateEditDraft({ amount: gd("50"), meal: "lunch", date: "2026-10-20" }, 40, {
      omitDefaultMeasure: true,
    }).changes;
    expect(legacy).toEqual({ grams: 50, meal: "lunch", date: "2026-10-20" });
  });
});

describe("EditDiaryEntrySheet", () => {
  it("loads saved values incl. historical date; draft affects preview only; unchanged/invalid disable Save", async () => {
    await setup(mk());
    fireEvent.click(await screen.findByRole("button", { name: "Edit Test bar" }));
    expect(grams().value).toBe("150");
    expect((within(dialog()).getByLabelText("Date") as HTMLInputElement).value).toBe("2026-10-20");
    expect(within(dialog()).getByRole("radio", { name: "Lunch" })).toBeChecked();
    expect(save()).toBeDisabled();
    fireEvent.change(grams(), { target: { value: "100" } });
    expect(within(dialog()).getByText("Preview for 100g")).toBeInTheDocument();
    expect(screen.getByTestId("grams")).toHaveTextContent("Test bar:150:");
    expect(save()).toBeEnabled();
    fireEvent.change(grams(), { target: { value: "0" } });
    expect(save()).toBeDisabled();
    expect(
      within(dialog()).getByText("Enter a positive amount (at most 100000 in the chosen unit)."),
    ).toBeInTheDocument();
    expect(grams()).toHaveAttribute("aria-invalid", "true");
  });

  it("unit-only change (same grams) is a real edit; unit switch never submits", async () => {
    const { providerDbs } = await setup(
      mk({ grams: 56.69904625, measure: { quantity: 2, unit: "oz" } }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit Test bar" }));
    expect(grams().value).toBe("2");
    const unit = within(dialog()).getByLabelText("Amount unit");
    expect(unit).toHaveValue("oz");
    expect(
      within(unit).getByRole("option", { name: "Default portion (50 g)" }),
    ).toBeInTheDocument();
    expect(save()).toBeDisabled();
    const db = providerDbs.at(-1)!;
    const spy = vi.spyOn(db.diaryEntries, "put");
    fireEvent.change(unit, { target: { value: "g" } });
    fireEvent.change(unit, { target: { value: "lb" } });
    fireEvent.change(unit, { target: { value: "g" } });
    expect(grams().value).toBe("56.69904625");
    expect(spy).not.toHaveBeenCalled();
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const stored = asFood(await db.diaryEntries.toCollection().first());
    expect(stored.grams).toBe(56.69904625);
    expect(stored.measure).toEqual({ quantity: 56.69904625, unit: "g" });
  });

  it("Cancel and Escape discard without writing; reopening shows saved data", async () => {
    const { other } = await setup(mk());
    const spy = vi.spyOn(other.diaryEntries, "put");
    fireEvent.click(await screen.findByRole("button", { name: "Edit Test bar" }));
    fireEvent.change(grams(), { target: { value: "99" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Edit Test bar" }));
    expect(grams().value).toBe("150");
    fireEvent.change(grams(), { target: { value: "98" } });
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByTestId("grams")).toHaveTextContent("Test bar:150:");
  });

  it("double Save writes once, disables fields while pending, succeeds after commit and returns focus", async () => {
    const { providerDbs } = await setup(mk());
    fireEvent.click(await screen.findByRole("button", { name: "Edit Test bar" }));
    fireEvent.change(grams(), { target: { value: "100" } });
    fireEvent.click(within(dialog()).getByRole("radio", { name: "Dinner" }));
    const db = providerDbs.at(-1)!;
    const spy = vi.spyOn(db.diaryEntries, "put");
    fireEvent.click(save());
    fireEvent.click(save());
    expect(save()).toHaveTextContent("Saving…");
    expect(grams()).toBeDisabled();
    expect(within(dialog()).getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.success).mock.calls[0]![0]).toMatch(/Dinner · Tue 20 Oct 2026/);
    await waitFor(() =>
      expect(screen.getByTestId("grams")).toHaveTextContent("Test bar:100:dinner:2026-10-20"),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Edit Test bar" })).toHaveFocus(),
    );
  });

  it("failure keeps the draft, shows a retryable error and no success", async () => {
    const { providerDbs } = await setup(mk());
    fireEvent.click(await screen.findByRole("button", { name: "Edit Test bar" }));
    fireEvent.change(grams(), { target: { value: "120" } });
    vi.spyOn(providerDbs.at(-1)!.diaryEntries, "put").mockRejectedValueOnce(new Error("x"));
    fireEvent.click(save());
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Couldn't save changes.");
    expect(grams().value).toBe("120");
    expect(save()).toBeEnabled();
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(save());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("grams")).toHaveTextContent("Test bar:120:"));
  });

  it("change in another tab keeps the draft; Reload replaces draft and expected", async () => {
    const e = mk();
    const { other, otherRepo } = await setup(e);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Test bar" }));
    fireEvent.change(grams(), { target: { value: "111" } });
    const saved = (await other.diaryEntries.get(e.id))!;
    await act(() =>
      otherRepo.updateEntry({
        id: e.id,
        expected: saved,
        changes: { grams: 200, meal: "snacks", date: e.date },
      }),
    );
    expect(
      await within(dialog()).findByText("This entry changed in another tab."),
    ).toBeInTheDocument();
    expect(grams().value).toBe("111");
    expect(save()).toBeDisabled();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Reload saved entry" }));
    expect(grams().value).toBe("200");
    expect(within(dialog()).getByRole("radio", { name: "Snacks" })).toBeChecked();
    fireEvent.change(grams(), { target: { value: "50" } });
    fireEvent.click(save());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(asFood(await other.diaryEntries.get(e.id)).grams).toBe(50);
  });

  it("deleted entry cannot be saved or recreated; Close focuses heading when opener is gone", async () => {
    const e = mk();
    const { other, otherRepo } = await setup(e);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Test bar" }));
    fireEvent.change(grams(), { target: { value: "111" } });
    await act(() => otherRepo.removeEntry(e.id));
    expect(
      await within(dialog()).findByText("This entry is no longer available."),
    ).toBeInTheDocument();
    expect(within(dialog()).queryByRole("button", { name: "Save changes" })).toBeNull();
    fireEvent.click(within(dialog()).getByText("Close", { selector: "button" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await other.diaryEntries.count()).toBe(0);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Diary" })).toHaveFocus());
  });

  it("opening another entry shows its own saved values (no draft leakage)", async () => {
    await setup(mk(), mk({ grams: 30, meal: "breakfast", food: { ...mk().food, name: "Oats" } }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit Test bar" }));
    fireEvent.change(grams(), { target: { value: "77" } });
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Edit Oats" }));
    expect(grams().value).toBe("30");
    expect(within(dialog()).getByRole("radio", { name: "Breakfast" })).toBeChecked();
  });
});
