import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { asFood } from "@/test/entries";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddFoodSheet } from "@/components/macro/AddFoodSheet";
import { GuestStoreProvider } from "@/state/guest-store";
import { useGuest } from "@/state/guest-context";
import type { MacroLensDB } from "@/storage/db";
import { normalizeDetail, type UsdaDetailResult, type UsdaSearchResult } from "@/domain/usda";
import { deleteTestDb, makeTestFactory } from "@/test/test-db";
import srLegacy from "@/test/fixtures/usda/detail-170899.json";
import branded from "@/test/fixtures/usda/detail-2057648.json";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
const api = vi.hoisted(() => ({ search: vi.fn(), details: vi.fn() }));
vi.mock("@/lib/usda.functions", () => ({ searchUsdaFoods: api.search, getUsdaFood: api.details }));

const RETRIEVED = 1_760_000_000_000;
const item = (fdcId: number, description: string, dataType = "SR Legacy", brand?: string) => ({
  fdcId,
  description,
  dataType,
  ...(brand ? { brand } : {}),
});
const page = (items: ReturnType<typeof item>[], p = 1, totalPages = 1): UsdaSearchResult =>
  ({
    ok: true,
    items,
    page: p,
    totalPages,
    totalHits: items.length * totalPages,
  }) as UsdaSearchResult;
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

const dbs: MacroLensDB[] = [];
let online = true;
beforeEach(() => {
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
});
afterEach(async () => {
  vi.restoreAllMocks();
  api.search.mockReset();
  api.details.mockReset();
  for (const db of dbs.splice(0)) await deleteTestDb(db).catch(() => undefined);
});

function setup() {
  const t = makeTestFactory();
  const createDb = () => {
    const db = t.open();
    dbs.push(db);
    return db;
  };
  render(
    <GuestStoreProvider createDb={createDb} clock={() => new Date(2026, 9, 26, 12, 0)}>
      <Probe />
      <AddFoodSheet />
    </GuestStoreProvider>,
  );
  return { db: () => dbs[0]! };
}
function Probe() {
  const g = useGuest();
  return (
    <div>
      <p data-testid="status">{g.status}</p>
      <p data-testid="entries">
        {g.entries
          .map(asFood)
          .map((e) => `${e.food.id}:${e.grams}:${e.date}:${e.meal}`)
          .join("|")}
      </p>
      <button onClick={() => g.openAdd("search", { date: "2026-10-21", meal: "dinner" })}>
        open search
      </button>
    </div>
  );
}

async function openUsda() {
  await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("ready"));
  fireEvent.click(screen.getByText("open search"));
  const tab = await screen.findByRole("tab", { name: "USDA" });
  fireEvent.mouseDown(tab, { button: 0 });
  await screen.findByLabelText("Search USDA foods");
}
const searchFor = (q: string) => {
  fireEvent.change(screen.getByLabelText("Search USDA foods"), { target: { value: q } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
};
const detailOk = (fixture: unknown, id: number) => normalizeDetail(fixture, id, RETRIEVED);

describe("USDA search tab", () => {
  it("makes no request on open; validates length before calling the server", async () => {
    setup();
    await openUsda();
    expect(api.search).not.toHaveBeenCalled();
    searchFor(" a ");
    expect(await screen.findByText(/Enter 2–100 characters/)).toBeInTheDocument();
    expect(api.search).not.toHaveBeenCalled();
  });

  it("shows description/brand/type, paginates, and ignores a stale earlier response", async () => {
    setup();
    await openUsda();
    const slow = deferred<UsdaSearchResult>();
    api.search.mockReturnValueOnce(slow.promise);
    api.search.mockResolvedValueOnce(
      page([item(2057648, "CHEDDAR CHEESE", "Branded", "WEIS")], 1, 3),
    );
    searchFor("cheese");
    expect(screen.getByRole("status")).toHaveTextContent("Searching USDA…");
    searchFor("cheddar");
    const list = await screen.findByRole("list", { name: "USDA results" });
    expect(within(list).getByText("WEIS · Branded")).toBeInTheDocument();
    await act(async () => slow.resolve(page([item(1, "Stale old result")])));
    expect(screen.queryByText("Stale old result")).toBeNull();
    expect(api.search).toHaveBeenLastCalledWith({
      data: { query: "cheddar", page: 1, dataType: "all" },
    });
    api.search.mockResolvedValueOnce(page([item(3, "Page two food")], 2, 3));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Page two food")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
    expect(api.search).toHaveBeenLastCalledWith({
      data: { query: "cheddar", page: 2, dataType: "all" },
    });
  });

  it("distinct no-results, missing key, rate limit and offline states", async () => {
    setup();
    await openUsda();
    api.search.mockResolvedValueOnce(page([]));
    searchFor("zzzz");
    expect(await screen.findByText("No USDA foods match “zzzz”")).toBeInTheDocument();
    api.search.mockResolvedValueOnce({ ok: false, kind: "missing-key" });
    searchFor("oats");
    expect(await screen.findByRole("alert")).toHaveTextContent(/needs to add a USDA API key/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    api.search.mockResolvedValueOnce({ ok: false, kind: "rate-limited" });
    searchFor("oats");
    expect(await screen.findByText(/Too many USDA searches/)).toBeInTheDocument();
    online = false;
    searchFor("oats");
    expect(await screen.findByText(/You're offline/)).toBeInTheDocument();
    expect(api.search).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("tab", { name: "My foods" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Enter manually/ })).toBeInTheDocument();
  });

  it("loads full details before logging, then logs the snapshot with provenance offline", async () => {
    const { db } = setup();
    await openUsda();
    api.search.mockResolvedValueOnce(page([item(170899, "Cheese, cheddar, sharp, sliced")]));
    searchFor("cheddar");
    const d = deferred<UsdaDetailResult>();
    api.details.mockReturnValueOnce(d.promise);
    fireEvent.click(await screen.findByText("Cheese, cheddar, sharp, sliced"));
    expect(screen.getByRole("status")).toHaveTextContent("Loading full USDA details…");
    expect(screen.queryByRole("button", { name: "Add to diary" })).toBeNull();
    await act(async () => d.resolve(detailOk(srLegacy, 170899)));
    const amount = await screen.findByLabelText("Amount (grams)");
    expect(amount).toHaveValue(100);
    expect(screen.getByRole("link", { name: /View USDA record 170899/ })).toHaveAttribute(
      "href",
      "https://fdc.nal.usda.gov/food-details/170899/nutrients",
    );
    fireEvent.change(amount, { target: { value: "42.5" } });
    online = false; // already-loaded snapshot logs locally without any request
    const add = screen.getByRole("button", { name: "Add to diary" });
    fireEvent.click(add);
    fireEvent.click(add); // double submit
    await waitFor(() =>
      expect(screen.getByTestId("entries")).toHaveTextContent("usda:170899:42.5:2026-10-21:dinner"),
    );
    expect(api.details).toHaveBeenCalledTimes(1);
    const rows = await db().diaryEntries.toArray();
    expect(rows).toHaveLength(1);
    expect(asFood(rows[0]).food).toEqual({
      id: "usda:170899",
      name: "Cheese, cheddar, sharp, sliced",
      per100g: { kcal: 410, protein: 24.25, carbs: 2.13, fat: 33.82 },
      defaultServingGrams: 100,
      source: { provider: "usda", fdcId: 170899, dataType: "SR Legacy", retrievedAt: RETRIEVED },
    });
    expect(await db().customFoods.count()).toBe(0);
  });

  it("ignores a stale detail response after going back and picking another food", async () => {
    setup();
    await openUsda();
    api.search.mockResolvedValue(
      page([item(170899, "Sharp cheddar"), item(2057648, "CHEDDAR CHEESE", "Branded")]),
    );
    searchFor("cheddar");
    const first = deferred<UsdaDetailResult>();
    api.details.mockReturnValueOnce(first.promise);
    fireEvent.click(await screen.findByText("Sharp cheddar"));
    fireEvent.click(screen.getByRole("button", { name: /Back to results/ }));
    api.details.mockResolvedValueOnce(detailOk(branded, 2057648));
    fireEvent.click(await screen.findByText("CHEDDAR CHEESE"));
    expect(await screen.findByLabelText("Amount (grams)")).toHaveValue(28);
    await act(async () => first.resolve(detailOk(srLegacy, 170899)));
    expect(screen.getByLabelText("Amount (grams)")).toHaveValue(28);
    expect(screen.queryByText(/View USDA record 170899/)).toBeNull();
  });

  it("incomplete record explains why and offers manual entry; no log button", async () => {
    setup();
    await openUsda();
    api.search.mockResolvedValueOnce(page([item(9, "Oat drink", "Branded")]));
    searchFor("oat drink");
    api.details.mockResolvedValueOnce({
      ok: true,
      status: "incomplete",
      fdcId: 9,
      description: "Oat drink",
      dataType: "Branded",
      problems: ["values are per 100 ml (a volume or non-gram basis), not per 100 g"],
    });
    fireEvent.click(await screen.findByText("Oat drink"));
    expect(await screen.findByText(/per 100 ml/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add to diary" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Enter manually instead/ }));
    expect(await screen.findByLabelText("Food name")).toBeInTheDocument();
  });

  it("a failed local save keeps the selected USDA food and amount", async () => {
    const { db } = setup();
    await openUsda();
    api.search.mockResolvedValueOnce(page([item(170899, "Sharp cheddar")]));
    searchFor("cheddar");
    api.details.mockResolvedValueOnce(detailOk(srLegacy, 170899));
    fireEvent.click(await screen.findByText("Sharp cheddar"));
    fireEvent.change(await screen.findByLabelText("Amount (grams)"), { target: { value: "30" } });
    const spy = vi
      .spyOn(db().diaryEntries, "add")
      .mockRejectedValueOnce(Object.assign(new Error("full"), { name: "QuotaExceededError" }));
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    expect(await screen.findByText(/storage is full/)).toBeInTheDocument();
    expect(screen.getByLabelText("Amount (grams)")).toHaveValue(30);
    spy.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "Add to diary" }));
    await waitFor(() =>
      expect(screen.getByTestId("entries")).toHaveTextContent("usda:170899:30:2026-10-21"),
    );
  });

  it("detail failures show a safe reference that separates transport, upstream and parsing", async () => {
    setup();
    await openUsda();
    api.search.mockResolvedValue(page([item(172177, "Cheese, brie")]));
    searchFor("brie");
    const reference = async () => {
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("USDA");
      return alert.querySelector("code")?.textContent;
    };
    // Server-function call throws (transport / uncaught server error).
    api.details.mockRejectedValueOnce(new Error("network detail with secret-key-123"));
    fireEvent.click(await screen.findByText("Cheese, brie"));
    expect(await reference()).toBe("D-TRN");
    expect(screen.getByRole("alert")).not.toHaveTextContent("secret-key-123");
    // Gateway saw an upstream HTTP status.
    api.details.mockResolvedValueOnce({ ok: false, kind: "unavailable", code: "UPS", status: 502 });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(async () => expect(await reference()).toBe("D-UPS-502"));
    // Response parsed but body was oversized.
    api.details.mockResolvedValueOnce({
      ok: false,
      kind: "bad-response",
      code: "BIG",
      status: 200,
    });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(async () => expect(await reference()).toBe("D-BIG-200"));
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't read/);
    // Non-result value and smuggled fields never reach the UI.
    api.details.mockResolvedValueOnce("<html>proxy error</html>");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(async () => expect(await reference()).toBe("D-RES"));
    api.details.mockResolvedValueOnce({
      ok: false,
      kind: "unavailable",
      code: "https://api.nal.usda.gov/?api_key=x",
      status: "leak",
    });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(async () => expect(await reference()).toBe("D-UNK"));
    expect(screen.getByRole("alert")).not.toHaveTextContent("api_key");
    expect(api.details).toHaveBeenCalledTimes(5);
    expect(screen.getByRole("button", { name: /Enter manually/ })).toBeInTheDocument();
  });
});
