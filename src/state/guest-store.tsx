import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { DEFAULT_GOALS } from "@/data/fixtures";
import { localDateKey, msUntilNextLocalMidnight, systemClock, type Clock } from "@/domain/dates";
import type { DiaryEntry, Goals, Meal } from "@/domain/types";
import { MacroLensDB, type CustomFoodRecord, type DiaryEntryRecord } from "@/storage/db";
import {
  createGuestRepository,
  describeStorageError,
  type GuestRepository,
  type LogSavedFoodInput,
  type StorageErrorKind,
  type UpdateEntryInput,
} from "@/storage/guest-repository";

export type AddMode = "search" | "manual" | "scan";
export type GuestStatus = "loading" | "ready" | "error";
export interface GuestError {
  kind: StorageErrorKind;
  message: string;
}
export interface SheetState {
  open: boolean;
  mode: AddMode;
  meal: Meal;
  /** Destination date captured when the sheet opened. */
  date: string | null;
}

interface GuestState {
  status: GuestStatus;
  error: GuestError | null;
  notice: string | null;
  entries: DiaryEntryRecord[];
  goals: Goals;
  customFoods: CustomFoodRecord[];
  /** Browser local date, null until mounted. */
  today: string | null;
  selectedDate: string | null;
  setSelectedDate: (d: string) => void;
  addEntry: (input: DiaryEntry, opts?: { saveToLibrary?: boolean }) => Promise<void>;
  logSavedFood: (input: LogSavedFoodInput) => Promise<void>;
  removeCustomFood: (id: string) => Promise<void>;
  removeEntry: (id: string) => Promise<void>;
  updateEntry: (input: UpdateEntryInput) => Promise<void>;
  saveGoals: (g: Goals) => Promise<void>;
  clearGuestData: () => Promise<void>;
  retry: () => void;
  sheet: SheetState;
  openAdd: (mode: AddMode, opts: { date: string; meal?: Meal }) => void;
  setSheetOpen: (o: boolean) => void;
  setSheetMode: (m: AddMode) => void;
}

const Ctx = createContext<GuestState | null>(null);

class NotReadyError extends Error {
  override name = "NotReadyError";
}

/** Local "today", computed only after mount; refreshes at local midnight and on focus/visibility. */
export function useLocalToday(clock: Clock): string | null {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const now = clock();
      setToday(localDateKey(now));
      clearTimeout(timer);
      timer = setTimeout(update, msUntilNextLocalMidnight(now) + 50);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") update();
    };
    update();
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [clock]);
  return today;
}

type Live =
  | { ok: true; entries: DiaryEntryRecord[]; goals: Goals; customFoods: CustomFoodRecord[] }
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
        if (!cancelled) setRepo(() => r);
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
      return { ok: true, entries: s.entries, goals: s.goals, customFoods: s.customFoods };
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
      today,
      selectedDate,
      setSelectedDate,
      addEntry: (input, opts) => guard((r) => r.addEntry(input, opts)),
      logSavedFood: (input) => guard((r) => r.logSavedFood(input)),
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

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useGuest() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useGuest must be used within GuestStoreProvider");
  return v;
}

/** Stable UUID for one logical operation; reused on retry, reset after success or when inputs change. */
export function useOperationId() {
  const ref = useRef<string | null>(null);
  return {
    get: () => (ref.current ??= crypto.randomUUID()),
    reset: () => {
      ref.current = null;
    },
  };
}
