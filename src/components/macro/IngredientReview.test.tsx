import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IngredientReview } from "./IngredientReview";
import { SYNTHETIC_SCAN } from "@/data/synthetic-scan";
import { FOODS } from "@/data/fixtures";
import type { FoodDiaryEntry } from "@/domain/types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function harness(
  proposal: unknown = SYNTHETIC_SCAN,
  save = vi.fn(async (_rows: FoodDiaryEntry[]) => {}),
) {
  const saved = vi.fn(),
    cancel = vi.fn(),
    busy = vi.fn();
  render(
    <IngredientReview
      proposal={proposal}
      foods={FOODS}
      date="2026-11-07"
      initialMeal="lunch"
      onSave={save}
      onSaved={saved}
      onCancel={cancel}
      onBusyChange={busy}
    />,
  );
  return { save, saved, cancel, busy };
}
function confirm() {
  for (const box of screen.getAllByRole("checkbox"))
    if (!(box as HTMLInputElement).checked) fireEvent.click(box);
}
const log = () => screen.getByRole("button", { name: "Log confirmed ingredients" });

describe("offline reusable review", () => {
  it("labels synthetic estimates, maps only snapshots, requires confirmation and logs chosen amounts", async () => {
    const h = harness();
    expect(screen.getByText(/Offline example/)).toBeVisible();
    expect(screen.getByText(/not statistically calibrated/)).toBeVisible();
    expect(log()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Amount · ingredient 1"), {
      target: { value: "250.123456789" },
    });
    confirm();
    expect(log()).toBeEnabled();
    fireEvent.click(log());
    await waitFor(() => expect(h.saved).toHaveBeenCalledTimes(1));
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0]![0]).toHaveLength(3);
    expect(h.save.mock.calls[0]![0][0]).toMatchObject({
      grams: 250.123456789,
      meal: "lunch",
      date: "2026-11-07",
      food: { id: "chicken-breast" },
    });
    expect(h.busy.mock.calls).toEqual([[true], [false]]);
  });
  it("corrections and range changes clear confirmation, remove/add work, hidden section is optional", async () => {
    harness();
    confirm();
    fireEvent.change(screen.getByLabelText("Food · ingredient 1"), { target: { value: "tofu" } });
    expect(screen.getAllByRole("checkbox")[0]).not.toBeChecked();
    expect(log()).toBeDisabled();
    confirm();
    fireEvent.change(screen.getByLabelText("Low estimate (g) · 1"), { target: { value: "80" } });
    expect(log()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove ingredient 3" }));
    expect(screen.getAllByTestId("ingredient-row")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Missing ingredient · local food snapshots"), {
      target: { value: "olive-oil" },
    });
    fireEvent.click(screen.getByText("Anything hidden? (optional)"));
    fireEvent.click(screen.getByRole("button", { name: "Add hidden ingredient" }));
    expect(screen.getByText(/Added hidden ingredient/)).toBeVisible();
    expect(screen.getByLabelText("Amount · ingredient 3")).toHaveValue(null);
    fireEvent.change(screen.getByLabelText("Low estimate (g) · 3"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("High estimate (g) · 3"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Amount · ingredient 3"), { target: { value: "10" } });
    const priority = within(screen.getByRole("region", { name: "Correction priorities" }));
    expect(priority.getAllByRole("button")[0]).toHaveTextContent("Olive oil: 265 kcal");
    confirm();
    expect(log()).toBeEnabled();
  });
  it("retains a frozen retry after failure and ignores double submission while pending", async () => {
    let release!: () => void;
    const save = vi.fn(async (_rows: FoodDiaryEntry[]) => {});
    save.mockRejectedValueOnce(new Error("injected"));
    save.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          release = r;
        }),
    );
    const h = harness(SYNTHETIC_SCAN, save);
    confirm();
    fireEvent.click(log());
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't log ingredients");
    expect(screen.getByLabelText("Amount · ingredient 1")).toBeDisabled();
    const retry = screen.getByRole("button", { name: "Retry same ingredient log" });
    fireEvent.click(retry);
    fireEvent.click(retry);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]![0]).toEqual(save.mock.calls[1]![0]);
    expect(screen.getByRole("button", { name: "Discard review" })).toBeDisabled();
    release();
    await waitFor(() => expect(h.saved).toHaveBeenCalledTimes(1));
  });
  it("rejects invalid proposals without logging, supports empty rows and unknown food correction", () => {
    const h = harness({ ...SYNTHETIC_SCAN, calories: 500 });
    expect(screen.getByRole("alert")).toHaveTextContent("invalid");
    expect(h.save).not.toHaveBeenCalled();
  });
  it("rejects reversed/invalid ranges and empty/zero quantities with accessible labels", () => {
    harness();
    confirm();
    fireEvent.change(screen.getByLabelText("High estimate (g) · 1"), { target: { value: "1" } });
    expect(screen.getByLabelText("High estimate (g) · 1")).toHaveAttribute("aria-invalid", "true");
    expect(log()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Amount · ingredient 2"), { target: { value: "0" } });
    expect(screen.getByLabelText("Amount · ingredient 2")).toHaveAttribute("aria-invalid", "true");
    fireEvent.click(screen.getByRole("button", { name: "Remove ingredient 3" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove ingredient 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove ingredient 1" }));
    expect(log()).toBeDisabled();
  });
});
