import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { DEFAULT_GOALS } from "@/data/fixtures";
import { systemClock, type Clock } from "@/domain/dates";
import type { Goals, SavedRecipeRecord } from "@/domain/types";
import {
  MacroLensDB,
  type CustomFoodRecord,
  type DiaryEntryRecord,
  type SavedUsdaFoodRecord,
} from "@/storage/db";
import {
  createGuestRepository,
  describeStorageError,
  type GuestRepository,
} from "@/storage/guest-repository";
import {
  GuestContext,
  NotReadyError,
  useLocalToday,
  type GuestError,
  type GuestStatus,
  type GuestState,
  type SheetState,
} from "./guest-context";

type Live =
  | {
      ok: true;
      entries: DiaryEntryRecord[];
      goals: Goals;
      customFoods: CustomFoodRecord[];
      recipes: SavedRecipeRecord[];
      savedUsdaFoods: SavedUsdaFoodRecord[];
    }
  | { ok: false; error: GuestError };

/**
 * IndexedDB is the source of truth. Nothing touches browser storage until after mount,
 * so server and first client render are the same neutral loading state.
 */
export function GuestStoreProvider({
  children,
  createDb = () => new MacroLensDB(),
  clock = systemClock,
}: {
  children: ReactNode;
  createDb?: () => MacroLensDB;
  clock?: Clock;
}) {
  const createDbRef = useRef(createDb);
  const [attempt, setAttempt] = useState(0);
  const [repo, setRepo] = useState<GuestRepository | null>(null);
  const [openError, setOpenError] = useState<GuestError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const today = useLocalToday(clock);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetState>({
    open: false,
    mode: "search",
    meal: "breakfast",
    date: null,
  });

  useEffect(() => {
    if (today && selectedDate === null) setSelectedDate(today);
  }, [today, selectedDate]);

  useEffect(() => {
    let cancelled = false;
    setOpenError(null);
    setNotice(null);
    let db: MacroLensDB;
    try {
      db = createDbRef.current();
    } catch (e) {
      setOpenError(describeStorageError(e));
      return;
    }
    db.on("versionchange", () => {
      db.close();
      if (!cancelled) {
        setRepo(null);
        setOpenError({
          kind: "version-change",
          message:
            "MacroLens was updated in another tab. Refresh this tab to continue. Nothing was deleted.",
        });
      }
      return false;
    });
    db.on("blocked", () => {
      if (!cancelled)
        setNotice(
          "Another MacroLens tab is blocking an update. Close other MacroLens tabs, then refresh.",
        );
    });
    const r = createGuestRepository(db);
    r.initializeGuest().then(
      () => {
        if (!cancelled) {
          setNotice(null);
          setRepo(() => r);
        }
      },
      (e) => {
        if (!cancelled) setOpenError(describeStorageError(e));
      },
    );
    return () => {
      cancelled = true;
      setRepo(null);
      db.close();
    };
  }, [attempt]);

  const live = useLiveQuery<Live | null>(async () => {
    if (!repo) return null;
    try {
      const s = await repo.readSnapshot();
      return {
        ok: true,
        entries: s.entries,
        goals: s.goals,
        customFoods: s.customFoods,
        recipes: s.recipes,
        savedUsdaFoods: s.savedUsdaFoods,
      };
    } catch (e) {
      return { ok: false, error: describeStorageError(e) };
    }
  }, [repo]);

  const error = openError ?? (live && !live.ok ? live.error : null);
  const status: GuestStatus = error ? "error" : repo && live && live.ok ? "ready" : "loading";
  const ready = status === "ready" ? repo : null;

  const guard = useCallback(
    <T,>(fn: (r: GuestRepository) => Promise<T>) =>
      ready ? fn(ready) : Promise.reject(new NotReadyError("Guest data is not ready.")),
    [ready],
  );

  const value = useMemo<GuestState>(
    () => ({
      status,
      error,
      notice,
      entries: live && live.ok ? live.entries : [],
      goals: live && live.ok ? live.goals : DEFAULT_GOALS,
      customFoods: live && live.ok ? live.customFoods : [],
      recipes: live && live.ok ? live.recipes : [],
      savedUsdaFoods: live && live.ok ? live.savedUsdaFoods : [],
      saveUsdaFood: (input) => guard((r) => r.saveUsdaFood(input)),
      deleteUsdaFood: (input) => guard((r) => r.deleteUsdaFood(input)),
      saveRecipe: (input) => guard((r) => r.saveRecipe(input)),
      deleteRecipe: (input) => guard((r) => r.deleteRecipe(input)),
      today,
      selectedDate,
      setSelectedDate,
      addEntry: (input, opts) => guard((r) => r.addEntry(input, opts)),
      addIngredientEntries: (inputs, opts) => guard((r) => r.addIngredientEntries(inputs, opts)),
      logSavedFood: (input) => guard((r) => r.logSavedFood(input)),
      logRecipe: (input) => guard((r) => r.logRecipe(input)),
      removeCustomFood: (id) => guard((r) => r.removeCustomFood(id)),
      removeEntry: (id) => guard((r) => r.removeEntry(id)),
      updateEntry: (input) => guard((r) => r.updateEntry(input)),
      saveGoals: (g) => guard((r) => r.saveGoals(g)),
      clearGuestData: () => guard((r) => r.clearGuestData()),
      retry: () => setAttempt((a) => a + 1),
      sheet,
      openAdd: (mode, { date, meal }) =>
        setSheet((s) => ({ open: true, mode, meal: meal ?? s.meal, date })),
      setSheetOpen: (open) => setSheet((s) => ({ ...s, open })),
      setSheetMode: (mode) => setSheet((s) => ({ ...s, mode })),
    }),
    [status, error, notice, live, today, selectedDate, guard, sheet],
  );

  return <GuestContext.Provider value={value}>{children}</GuestContext.Provider>;
}
