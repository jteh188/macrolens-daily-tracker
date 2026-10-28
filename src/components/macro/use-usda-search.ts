import { useCallback, useRef, useState } from "react";
import {
  USDA_ERROR_MESSAGES,
  parseSearchInput,
  type UsdaDetailResult,
  type UsdaErrorKind,
  type UsdaSearchItem,
  type UsdaSearchResult,
  type UsdaTypeFilter,
} from "@/domain/usda";
import type { Food, UsdaDataType } from "@/domain/types";
import { getUsdaFood, searchUsdaFoods } from "@/lib/usda.functions";

export interface UsdaApi {
  search: (a: {
    data: { query: string; page: number; dataType: UsdaTypeFilter };
  }) => Promise<UsdaSearchResult>;
  details: (a: { data: { fdcId: number } }) => Promise<UsdaDetailResult>;
}
const defaultApi: UsdaApi = { search: searchUsdaFoods, details: getUsdaFood };

export type UsdaSearchState =
  | { status: "idle" }
  | { status: "loading"; query: string; dataType: UsdaTypeFilter; page: number }
  | {
      status: "done";
      query: string;
      dataType: UsdaTypeFilter;
      page: number;
      totalPages: number;
      totalHits: number;
      items: UsdaSearchItem[];
    }
  | {
      status: "error";
      kind: UsdaErrorKind;
      message: string;
      query: string;
      dataType: UsdaTypeFilter;
      page: number;
    };

export type UsdaDetailState =
  | { status: "idle" }
  | { status: "loading"; item: UsdaSearchItem }
  | { status: "ready"; item: UsdaSearchItem; food: Food }
  | { status: "incomplete"; item: UsdaSearchItem; problems: string[]; dataType: UsdaDataType }
  | { status: "error"; item: UsdaSearchItem; kind: UsdaErrorKind; message: string };

const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
const fail = (kind: UsdaErrorKind) => ({ kind, message: USDA_ERROR_MESSAGES[kind] });

/**
 * USDA search/detail state. Every new action bumps a sequence number, so a response that
 * arrives after a newer search, page change, selection or back is ignored.
 * Requests happen only on explicit user actions — never on mount or render.
 */
export function useUsdaSearch(api: UsdaApi = defaultApi) {
  const [query, setQuery] = useState("");
  const [dataType, setDataType] = useState<UsdaTypeFilter>("all");
  const [inputError, setInputError] = useState<string | null>(null);
  const [search, setSearch] = useState<UsdaSearchState>({ status: "idle" });
  const [detail, setDetail] = useState<UsdaDetailState>({ status: "idle" });
  const searchSeq = useRef(0);
  const detailSeq = useRef(0);

  const run = useCallback(
    async (q: string, t: UsdaTypeFilter, page: number) => {
      const input = parseSearchInput({ query: q, page, dataType: t });
      if (!input) {
        setInputError(USDA_ERROR_MESSAGES["invalid-query"]);
        return;
      }
      setInputError(null);
      const seq = ++searchSeq.current;
      detailSeq.current++;
      setDetail({ status: "idle" });
      const base = { query: input.query, dataType: input.dataType, page: input.page };
      if (isOffline()) {
        setSearch({ status: "error", ...base, ...fail("offline") });
        return;
      }
      setSearch({ status: "loading", ...base });
      let r: UsdaSearchResult;
      try {
        r = await api.search({ data: input });
      } catch {
        r = { ok: false, kind: isOffline() ? "offline" : "unavailable" };
      }
      if (seq !== searchSeq.current) return;
      if (!r.ok) setSearch({ status: "error", ...base, ...fail(r.kind) });
      else
        setSearch({
          status: "done",
          ...base,
          page: r.page,
          totalPages: r.totalPages,
          totalHits: r.totalHits,
          items: r.items,
        });
    },
    [api],
  );

  const submit = useCallback(() => run(query, dataType, 1), [run, query, dataType]);
  const goToPage = useCallback(
    (page: number) => {
      if (search.status === "done" || search.status === "error")
        void run(search.query, search.dataType, page);
    },
    [run, search],
  );

  const openDetail = useCallback(
    async (item: UsdaSearchItem) => {
      const seq = ++detailSeq.current;
      if (isOffline()) {
        setDetail({ status: "error", item, ...fail("offline") });
        return;
      }
      setDetail({ status: "loading", item });
      let r: UsdaDetailResult;
      try {
        r = await api.details({ data: { fdcId: item.fdcId } });
      } catch {
        r = { ok: false, kind: isOffline() ? "offline" : "unavailable" };
      }
      if (seq !== detailSeq.current) return;
      if (!r.ok) setDetail({ status: "error", item, ...fail(r.kind) });
      else if (r.status === "incomplete")
        setDetail({ status: "incomplete", item, problems: r.problems, dataType: r.dataType });
      else if (r.food.source?.fdcId !== item.fdcId)
        setDetail({ status: "error", item, ...fail("bad-response") });
      else setDetail({ status: "ready", item, food: r.food });
    },
    [api],
  );

  const closeDetail = useCallback(() => {
    detailSeq.current++;
    setDetail({ status: "idle" });
  }, []);

  const reset = useCallback(() => {
    searchSeq.current++;
    detailSeq.current++;
    setQuery("");
    setDataType("all");
    setInputError(null);
    setSearch({ status: "idle" });
    setDetail({ status: "idle" });
  }, []);

  return {
    query,
    setQuery,
    dataType,
    setDataType,
    inputError,
    search,
    detail,
    submit,
    goToPage,
    openDetail,
    closeDetail,
    reset,
  };
}

export type UsdaSearchController = ReturnType<typeof useUsdaSearch>;
