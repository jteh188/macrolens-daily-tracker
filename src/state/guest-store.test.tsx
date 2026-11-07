import Dexie from "dexie";
import { historicalStorage } from "@/test/historical-storage";
import { SCHEMA_VERSION, SEED_VERSION } from "@/storage/db";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { asFood } from "@/test/entries";
import { renderToString } from "react-dom/server";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddFoodSheet } from "@/components/macro/AddFoodSheet";
import { GuestGate, GuestStatusBanner } from "@/components/macro/GuestGate";
import { DEFAULT_GOALS } from "@/data/fixtures";
import { SettingsPage } from "@/routes/settings";
import type { MacroLensDB } from "@/storage/db";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";
import { GuestStoreProvider } from "./guest-store";
import { useGuest, useLocalToday } from "./guest-context";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
import { toast } from "sonner";

const dbs: MacroLensDB[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.clearAllMocks();
  for (const db of dbs.splice(0)) await deleteTestDb(db).catch(() => undefined);
});

function harness(start = new Date(2026, 9, 26, 23, 50)) {
  const t = makeTestFactory();
  let now = start;
  const clock = () => now;
  const created: MacroLensDB[] = [];
  const createDb = () => {
    const db = t.open();
    dbs.push(db);
    created.push(db);
    return db;
  };
  const inspect = () => {
    const db = t.open();
    dbs.push(db);
    return db;
  };
  return { name: t.name, clock, createDb, created, inspect, setNow: (d: Date) => (now = d) };
}

function Probe() {
  const g = useGuest();
  return (
    <div>
      <p data-testid="status">{g.status}</p>
      <p data-testid="today">{g.today ?? "-"}</p>
      <p data-testid="count">{g.status === "ready" ? g.entries.length : "-"}</p>
      <button onClick={() => g.today && g.openAdd("manual", { date: g.today, meal: "lunch" })}>
        open manual
      </button>
    </div>
  );
}

const fillManual = (name = "Bar") => {
  fireEvent.change(screen.getByLabelText("Food name"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("Serving (grams)"), { target: { value: "150" } });
  fireEvent.change(screen.getByLabelText("Calories (kcal)"), { target: { value: "380" } });
  fireEvent.change(screen.getByLabelText("Protein (g)"), { target: { value: "13" } });
  fireEvent.change(screen.getByLabelText("Carbs (g)"), { target: { value: "60" } });
  fireEvent.change(screen.getByLabelText("Fat (g)"), { target: { value: "7" } });
};

describe("GuestStoreProvider", () => {
  it("first render matches the server's neutral loading markup, then becomes ready with an empty diary", async () => {
    const h = harness();
    const tree = (
      <GuestStoreProvider createDb={h.createDb} clock={h.clock}>
        <GuestGate>
          <p>READY</p>
        </GuestGate>
      </GuestStoreProvider>
    );
    const ssr = renderToString(tree);
    expect(ssr).toContain("guest-loading");
    expect(ssr).not.toContain("READY");
    render(tree);
    expect(screen.getByTestId("guest-loading")).toBeInTheDocument();
    await screen.findByText("READY");
    const db = h.inspect();
    expect(await db.diaryEntries.count()).toBe(0);
    expect((await db.settings.get("guest"))!.goals).toEqual(DEFAULT_GOALS);
  });

  it("StrictMode double-mount initializes once without duplication", async () => {
    const h = harness();
    render(
      <StrictMode>
        <GuestStoreProvider createDb={h.createDb} clock={h.clock}>
          <Probe />
        </GuestStoreProvider>
      </StrictMode>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    const db = h.inspect();
    expect([
      await db.settings.count(),
      await db.meta.count(),
      await db.diaryEntries.count(),
    ]).toEqual([1, 1, 0]);
  });

  it("keeps the captured sheet date across midnight and saves once on double submit", async () => {
    const h = harness(new Date(2026, 9, 26, 23, 50));
    render(
      <GuestStoreProvider createDb={h.createDb} clock={h.clock}>
        <Probe />
        <AddFoodSheet />
      </GuestStoreProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    fireEvent.click(screen.getByText("open manual"));
    expect(await screen.findByTestId("sheet-destination")).toHaveTextContent("26 Oct 2026");
    fillManual();
    h.setNow(new Date(2026, 9, 27, 0, 5));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(screen.getByTestId("today")).toHaveTextContent("2026-10-27");
    const submit = screen.getByRole("button", { name: "Add entry" });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("1"));
    const rec = (await h.inspect().diaryEntries.toArray())[0]!;
    expect(rec.date).toBe("2026-10-26");
    expect(asFood(rec).food.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(asFood(rec).food.per100g).toEqual({ kcal: 380, protein: 13, carbs: 60, fat: 7 });
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it("add failure shows an error, keeps form values and reports no success", async () => {
    const h = harness();
    render(
      <GuestStoreProvider createDb={h.createDb} clock={h.clock}>
        <Probe />
        <AddFoodSheet />
      </GuestStoreProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
    vi.spyOn(h.created.at(-1)!.diaryEntries, "add").mockRejectedValueOnce(
      Object.assign(new Error("x"), { name: "QuotaExceededError" }),
    );
    fireEvent.click(screen.getByText("open manual"));
    await screen.findByLabelText("Food name");
    fillManual("Keep me");
    fireEvent.click(screen.getByRole("button", { name: "Add entry" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/storage is full/i);
    expect(screen.getByLabelText("Food name")).toHaveValue("Keep me");
    expect(toast.success).not.toHaveBeenCalled();
    expect(await h.inspect().diaryEntries.count()).toBe(0);
  });

  it("open failure blocks mutations; retry loads existing data without reseeding", async () => {
    const h = harness();
    let fail = true;
    const createDb = () => {
      if (fail) throw Object.assign(new Error("denied"), { name: "SecurityError" });
      return h.createDb();
    };
    const seed = h.inspect();
    await seed.open();
    await seed.settings.put({
      id: "guest",
      goals: { kcal: 1700, protein: 1, carbs: 1, fat: 1 },
      updatedAt: 1,
    });
    await seed.meta.put({ key: "initialization", seedVersion: SEED_VERSION, initializedAt: 1 });
    let api: ReturnType<typeof useGuest> | null = null;
    const Grab = () => {
      api = useGuest();
      return null;
    };
    render(
      <GuestStoreProvider createDb={createDb} clock={h.clock}>
        <Grab />
        <GuestGate>
          <p>READY</p>
        </GuestGate>
      </GuestStoreProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/blocked local storage/i);
    await expect(api!.saveGoals(DEFAULT_GOALS)).rejects.toThrow();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await screen.findByText("READY");
    expect(api!.goals.kcal).toBe(1700);
  });

  it("integrity error is shown and nothing is deleted", async () => {
    const h = harness();
    const seed = h.inspect();
    await seed.open();
    await seed.meta.put({ key: "initialization", seedVersion: SEED_VERSION, initializedAt: 1 });
    await seed.diaryEntries.put({
      id: "x",
      date: "2026-10-26",
      meal: "lunch",
      grams: 10,
      food: {
        id: "f",
        name: "",
        per100g: { kcal: 1, protein: 1, carbs: 1, fat: 1 },
        defaultServingGrams: 1,
      },
      createdAt: 1,
    });
    render(
      <GuestStoreProvider createDb={h.createDb} clock={h.clock}>
        <GuestGate>
          <p>READY</p>
        </GuestGate>
      </GuestStoreProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/damaged or incomplete/i);
    expect(await seed.diaryEntries.count()).toBe(1);
    expect(await seed.settings.count()).toBe(0);
  });

  it("settings: save failure keeps old goals and typed value; clear cancel changes nothing; confirm restores defaults", async () => {
    const h = harness();
    render(
      <GuestStoreProvider createDb={h.createDb} clock={h.clock}>
        <SettingsPage />
      </GuestStoreProvider>,
    );
    const kcal = await screen.findByLabelText("Calories (kcal)");
    const db = h.created.at(-1)!;
    vi.spyOn(db.settings, "put").mockRejectedValueOnce(new Error("x"));
    fireEvent.change(kcal, { target: { value: "1800" } });
    fireEvent.click(screen.getByRole("button", { name: "Save goals" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't save goals/i);
    expect(kcal).toHaveValue(1800);
    expect((await h.inspect().settings.get("guest"))!.goals.kcal).toBe(2200);

    fireEvent.click(screen.getByRole("button", { name: "Save goals" }));
    await waitFor(async () =>
      expect((await h.inspect().settings.get("guest"))!.goals.kcal).toBe(1800),
    );

    fireEvent.click(screen.getByRole("button", { name: /clear guest data/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect((await h.inspect().settings.get("guest"))!.goals.kcal).toBe(1800);

    fireEvent.click(screen.getByRole("button", { name: /clear guest data/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete and restore defaults" }));
    await waitFor(async () =>
      expect((await h.inspect().settings.get("guest"))!.goals).toEqual(DEFAULT_GOALS),
    );
    await waitFor(() => expect(screen.getByLabelText("Calories (kcal)")).toHaveValue(2200));
    expect(await h.inspect().meta.count()).toBe(4);
  });
});

describe("useLocalToday", () => {
  it("computes today after mount, then updates at local midnight and on focus", () => {
    vi.useFakeTimers();
    let now = new Date(2026, 9, 26, 23, 59, 30);
    const { result } = renderHook(() => useLocalToday(() => now));
    expect(result.current).toBe("2026-10-26");
    now = new Date(2026, 9, 27, 0, 0, 1);
    act(() => {
      vi.advanceTimersByTime(31_000);
    });
    expect(result.current).toBe("2026-10-27");
    now = new Date(2026, 9, 28, 9, 0);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(result.current).toBe("2026-10-28");
  });
});

describe("compatibility upgrade lifecycle", () => {
  it("shows blocked-upgrade guidance, prevents writes and clears the notice after the old tab closes", async () => {
    const h = harness();
    const historical = historicalStorage("m28");
    const old = new historical.MacroLensDB(h.name);
    dbs.push(old);
    await historical.createGuestRepository(old).initializeGuest();
    old.on("versionchange", () => false);
    const hook = renderHook(() => useGuest(), {
      wrapper: ({ children }) => (
        <GuestStoreProvider createDb={h.createDb} clock={h.clock}>
          <GuestStatusBanner />
          <GuestGate>
            <span>Data available</span>
          </GuestGate>
          {children}
        </GuestStoreProvider>
      ),
    });
    try {
      expect(
        await screen.findByText(/Another MacroLens tab is blocking an update/),
      ).toBeInTheDocument();
      expect(hook.result.current.status).toBe("loading");
      await expect(hook.result.current.clearGuestData()).rejects.toMatchObject({
        name: "NotReadyError",
      });
      await act(async () => {
        old.close();
      });
      await waitFor(() => expect(hook.result.current.status).toBe("ready"));
      expect(screen.queryByText(/Another MacroLens tab is blocking/)).not.toBeInTheDocument();
      expect(await h.inspect().diaryEntries.count()).toBe(0);
    } finally {
      old.close();
      hook.unmount();
    }
  });

  it("closes an already-open UI connection and requests refresh when a newer version takes over", async () => {
    const h = harness();
    const hook = renderHook(() => useGuest(), {
      wrapper: ({ children }) => (
        <GuestStoreProvider createDb={h.createDb} clock={h.clock}>
          <GuestGate>
            <span>Data available</span>
          </GuestGate>
          {children}
        </GuestStoreProvider>
      ),
    });
    const future = new Dexie(h.name);
    try {
      await waitFor(() => expect(hook.result.current.status).toBe("ready"));
      future.version(SCHEMA_VERSION + 1).stores({
        diaryEntries: "id, date, [date+meal]",
        settings: "id",
        meta: "key",
        customFoods: "id",
        recipes: "id",
        savedUsdaFoods: "id",
      });
      await act(async () => {
        await future.open();
      });
      await waitFor(() => expect(hook.result.current.status).toBe("error"));
      expect(screen.getByRole("alert")).toHaveTextContent(/updated in another tab/);
      expect(screen.getByRole("button", { name: "Refresh page" })).toBeInTheDocument();
      expect(h.created[0]!.isOpen()).toBe(false);
      await expect(hook.result.current.clearGuestData()).rejects.toMatchObject({
        name: "NotReadyError",
      });
      expect(await future.table("diaryEntries").count()).toBe(0);
    } finally {
      future.close();
      hook.unmount();
    }
  });
});
