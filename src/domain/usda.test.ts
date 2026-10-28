import { describe, expect, it } from "vitest";
import {
  sanitizeFailure,
  usdaReference,
  USDA_PAGE_SIZE,
  mapNutrients,
  normalizeDetail,
  normalizeSearch,
  parseSearchInput,
  searchRequestBody,
} from "./usda";
import foundation from "@/test/fixtures/usda/detail-328637.json";
import srLegacy from "@/test/fixtures/usda/detail-170899.json";
import branded from "@/test/fixtures/usda/detail-2057648.json";
import brandedSearch from "@/test/fixtures/usda/search-branded.json";

const T = 1_760_000_000_000;
const full = (id: number, unit: string, amount: unknown, number = "") => ({
  nutrient: { id, number, name: "x", unitName: unit },
  amount,
});
const macros = (extra: object[] = []) => [
  full(1003, "g", 10),
  full(1004, "g", 5),
  full(1005, "g", 20),
  ...extra,
];

describe("USDA query validation", () => {
  it("trims and accepts 2–100 characters; defaults page 1 and all types", () => {
    expect(parseSearchInput({ query: "  oat   milk " })).toEqual({
      query: "oat milk",
      page: 1,
      dataType: "all",
    });
    expect(parseSearchInput({ query: " a " })).toBeNull();
    expect(parseSearchInput({ query: "x".repeat(101) })).toBeNull();
    expect(parseSearchInput({ query: "x".repeat(100) })?.query).toHaveLength(100);
  });
  it("rejects bad pages and unsupported data types including Experimental", () => {
    for (const page of [0, -1, 1.5, 51, "2"])
      expect(parseSearchInput({ query: "oats", page })).toBeNull();
    expect(parseSearchInput({ query: "oats", dataType: "Experimental" })).toBeNull();
    expect(parseSearchInput({ query: "oats", dataType: "Branded", page: 3 })).toEqual({
      query: "oats",
      page: 3,
      dataType: "Branded",
    });
    expect(parseSearchInput(null)).toBeNull();
  });
  it("search body pages by 20 and never includes Experimental", () => {
    const b = searchRequestBody({ query: "oats", page: 2, dataType: "all" });
    expect(b).toEqual({
      query: "oats",
      pageSize: 20,
      pageNumber: 2,
      dataType: ["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"],
    });
    expect(searchRequestBody({ query: "oats", page: 1, dataType: "SR Legacy" }).dataType).toEqual([
      "SR Legacy",
    ]);
  });
});

describe("USDA search normalization (recorded Branded response)", () => {
  it("maps description, brand and data type; drops malformed and unsupported items", () => {
    const r = normalizeSearch(
      {
        ...brandedSearch,
        foods: [
          ...brandedSearch.foods,
          { fdcId: 5, description: "Lab", dataType: "Experimental" },
          { fdcId: -1, description: "Bad", dataType: "Branded" },
          { fdcId: 6, description: "  ", dataType: "Foundation" },
        ],
      },
      1,
    );
    if (!r.ok) throw new Error("expected ok");
    expect(r.items).toEqual([
      {
        fdcId: 2057648,
        description: "CHEDDAR CHEESE",
        brand: "GRAFTON VILLAGE",
        dataType: "Branded",
      },
      { fdcId: 2021597, description: "CHEDDAR CHEESE", brand: "WEIS", dataType: "Branded" },
    ]);
    expect(r.totalHits).toBe(59773);
    expect(r.totalPages).toBe(50); // capped
  });
  it("caps items at one page and rejects non-object payloads", () => {
    const foods = Array.from({ length: 30 }, (_, i) => ({
      fdcId: i + 1,
      description: `F${i}`,
      dataType: "Foundation",
    }));
    const r = normalizeSearch({ foods, totalHits: 30, totalPages: 2 }, 1);
    expect(r.ok && r.items.length).toBe(USDA_PAGE_SIZE);
    expect(normalizeSearch("<html>", 1)).toEqual({
      ok: false,
      kind: "bad-response",
      code: "SHP",
    });
  });
});

describe("USDA detail normalization (recorded fixtures)", () => {
  it("Foundation: Energy 1008 kcal, total lipid 1004 over NLEA 1085, kJ ignored, 100 g serving", () => {
    const r = normalizeDetail(foundation, 328637, T);
    if (!r.ok || r.status !== "complete") throw new Error("expected complete");
    expect(r.food).toEqual({
      id: "usda:328637",
      name: "Cheese, cheddar",
      per100g: { kcal: 408, protein: 23.3, carbs: 2.44, fat: 34 },
      defaultServingGrams: 100,
      source: { provider: "usda", fdcId: 328637, dataType: "Foundation", retrievedAt: T },
    });
  });
  it("SR Legacy: per-100 g values; portions in slices are not used as grams default", () => {
    const r = normalizeDetail(srLegacy, 170899, T);
    if (!r.ok || r.status !== "complete") throw new Error("expected complete");
    expect(r.food.per100g).toEqual({ kcal: 410, protein: 24.25, carbs: 2.13, fat: 33.82 });
    expect(r.food.defaultServingGrams).toBe(100);
    expect(r.food.source?.dataType).toBe("SR Legacy");
  });
  it("Branded: uses per-100 g foodNutrients, not per-serving labelNutrients; gram serving default", () => {
    const r = normalizeDetail(branded, 2057648, T);
    if (!r.ok || r.status !== "complete") throw new Error("expected complete");
    expect(r.food.per100g).toEqual({ kcal: 393, protein: 21.43, carbs: 3.57, fat: 28.57 });
    expect(r.food.defaultServingGrams).toBe(28);
    expect(r.food.brand).toBe("GRAFTON VILLAGE");
  });
  it("Survey (FNDDS) synthetic record: Atwater/energy precedence and 100 g default", () => {
    const fndds = {
      fdcId: 2705000,
      description: "Cheddar cheese",
      dataType: "Survey (FNDDS)",
      foodPortions: [{ gramWeight: 28, portionDescription: "1 slice" }],
      foodNutrients: macros([full(1008, "kcal", 403), full(1062, "kJ", 1686)]),
    };
    const r = normalizeDetail(fndds, 2705000, T);
    expect(r.ok && r.status === "complete" && r.food.per100g.kcal).toBe(403);
    expect(r.ok && r.status === "complete" && r.food.defaultServingGrams).toBe(100);
  });
  it("Branded in millilitres or with no stated basis is incomplete (ml never assumed g)", () => {
    for (const unit of ["ml", "MLT", undefined]) {
      const r = normalizeDetail(
        { ...branded, servingSizeUnit: unit, servingSize: 240 },
        2057648,
        T,
      );
      expect(r.ok && r.status).toBe("incomplete");
    }
  });
  it("Branded with an implausible serving keeps 100 g", () => {
    const r = normalizeDetail({ ...branded, servingSize: 0 }, 2057648, T);
    expect(r.ok && r.status === "complete" && r.food.defaultServingGrams).toBe(100);
  });
  it("rejects mismatched ids, Experimental and malformed payloads", () => {
    expect(normalizeDetail(foundation, 1, T)).toEqual({
      ok: false,
      kind: "bad-response",
      code: "IDM",
    });
    expect(normalizeDetail({ ...foundation, dataType: "Experimental" }, 328637, T)).toEqual({
      ok: false,
      kind: "not-found",
      code: "TYP",
    });
    expect(normalizeDetail(null, 1, T).ok).toBe(false);
  });
});

describe("nutrient mapping rules", () => {
  it("energy precedence 1008 → 2048 → 2047, never summed", () => {
    const all = mapNutrients(
      macros([full(2047, "kcal", 300), full(2048, "kcal", 310), full(1008, "kcal", 320)]),
    );
    expect(all.ok && all.per100g.kcal).toBe(320);
    const atwater = mapNutrients(macros([full(2047, "kcal", 300), full(2048, "kcal", 310)]));
    expect(atwater.ok && atwater.per100g.kcal).toBe(310);
    const general = mapNutrients(macros([full(2047, "kcal", 300)]));
    expect(general.ok && general.per100g.kcal).toBe(300);
  });
  it("kJ alone is not usable energy", () => {
    const r = mapNutrients(macros([full(1062, "kJ", 1700)]));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problems).toContain("calories is missing");
  });
  it("missing falls through, explicit zero is valid", () => {
    const r = mapNutrients([
      full(1008, "kcal", 0),
      full(1003, "g", 0),
      full(1005, "g", null),
      full(1050, "g", 4),
      full(1085, "g", 1),
    ]);
    expect(r).toEqual({ ok: true, per100g: { kcal: 0, protein: 0, carbs: 4, fat: 1 } });
  });
  it("rejects unsupported unit, negative, non-finite and conflicting duplicates", () => {
    const bad = (x: object) => mapNutrients(macros([x]));
    expect(bad(full(1008, "kJ", 400)).ok).toBe(false);
    expect(bad(full(1008, "kcal", -1)).ok).toBe(false);
    expect(bad(full(1008, "kcal", "400")).ok).toBe(false);
    expect(mapNutrients([...macros([full(1008, "kcal", 1)]), full(1003, "g", 11)]).ok).toBe(false);
    expect(mapNutrients([...macros([full(1008, "kcal", 1)]), full(1003, "G", 10)]).ok).toBe(true);
    expect(mapNutrients([full(1003, "mg", 10)]).ok).toBe(false);
  });
  it("matches abridged/search shapes by nutrient number, not name or position", () => {
    const r = mapNutrients([
      { number: "205", name: "Energy", amount: 2, unitName: "G" },
      { number: "208", name: "Protein", amount: 100, unitName: "KCAL" },
      { nutrientNumber: "203", value: 3, unitName: "G" },
      { number: "204", amount: 4, unitName: "G" },
    ]);
    expect(r).toEqual({ ok: true, per100g: { kcal: 100, protein: 3, carbs: 2, fat: 4 } });
  });
  it("names every missing macro so the user can fall back to manual entry", () => {
    const r = mapNutrients([]);
    expect(!r.ok && r.problems).toEqual([
      "calories is missing",
      "protein is missing",
      "carbohydrate is missing",
      "fat is missing",
    ]);
  });
});

describe("USDA diagnostic references", () => {
  it("formats fixed codes with an optional numeric HTTP status", () => {
    expect(usdaReference("D", { code: "UPS", status: 502 })).toBe("D-UPS-502");
    expect(usdaReference("S", { code: "TRN" })).toBe("S-TRN");
    expect(usdaReference("D", {})).toBe("D-UNK");
  });
  it("drops anything that isn't an allowlisted code or an integer HTTP status", () => {
    expect(
      sanitizeFailure({ ok: false, kind: "unavailable", code: "secret-abc", status: 502 }),
    ).toEqual({ ok: false, kind: "unavailable" });
    expect(
      sanitizeFailure({ ok: false, kind: "unavailable", code: "UPS", status: "502 key=abc" }),
    ).toEqual({ ok: false, kind: "unavailable", code: "UPS" });
    expect(sanitizeFailure({ ok: false, kind: "unavailable", code: "UPS", status: 99999 })).toEqual(
      {
        ok: false,
        kind: "unavailable",
        code: "UPS",
      },
    );
    expect(sanitizeFailure({ ok: false, kind: "whatever", message: "leak" })).toEqual({
      ok: false,
      kind: "unavailable",
      code: "RES",
    });
    expect(sanitizeFailure(null)).toEqual({ ok: false, kind: "unavailable", code: "RES" });
    expect(usdaReference("D", { code: "toString" as never })).toBe("D-UNK");
  });
});
