import { createServerFn } from "@tanstack/react-start";
import {
  isFdcId,
  parseSearchInput,
  usdaFailure,
  type UsdaDetailResult,
  type UsdaSearchInput,
  type UsdaSearchResult,
} from "@/domain/usda";
import { usdaGateway } from "./usda.server";

/**
 * USDA search. Input is validated server-side; invalid input returns a typed failure
 * (validators never throw, so nothing reaches the error logger). Only the query, page and
 * data-type filter are sent upstream — never diary, goals or My foods.
 * Handlers never throw: an unexpected exception becomes the fixed diagnostic code "SRV"
 * (no exception text crosses the boundary or is logged).
 */
export const searchUsdaFoods = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown): UsdaSearchInput | null => parseSearchInput(raw))
  .handler(async ({ data }): Promise<UsdaSearchResult> => {
    if (!data) return usdaFailure("invalid-query", "INP");
    try {
      return await usdaGateway().search(process.env["USDA_API_KEY"], data);
    } catch {
      return usdaFailure("unavailable", "SRV");
    }
  });

export const getUsdaFood = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown): number | null => {
    const id = raw && typeof raw === "object" ? (raw as { fdcId?: unknown }).fdcId : undefined;
    return isFdcId(id) && id < 1e10 ? id : null;
  })
  .handler(async ({ data }): Promise<UsdaDetailResult> => {
    if (data === null) return usdaFailure("not-found", "INP");
    try {
      return await usdaGateway().details(process.env["USDA_API_KEY"], data);
    } catch {
      return usdaFailure("unavailable", "SRV");
    }
  });
