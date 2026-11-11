import type { SaveRecipeInput, DeleteRecipeInput } from "@/storage/recipe-repository";
import type { LogRecipeInput } from "@/storage/recipe-log-repository";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { localDateKey, msUntilNextLocalMidnight, type Clock } from "@/domain/dates";
import type {
  FoodDiaryEntry,
  Goals,
  Meal,
  SavedRecipeRecord,
  IngredientEntrySources,
} from "@/domain/types";
import type {
  SaveUsdaFoodInput,
  DeleteUsdaFoodInput,
  SaveUsdaFoodResult,
} from "@/storage/saved-usda-repository";
import type { CustomFoodRecord, DiaryEntryRecord, SavedUsdaFoodRecord } from "@/storage/db";
import type {
  LogSavedFoodInput,
  StorageErrorKind,
  UpdateEntryInput,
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

export interface GuestState {
  status: GuestStatus;
  error: GuestError | null;
  notice: string | null;
  entries: DiaryEntryRecord[];
  goals: Goals;
  customFoods: CustomFoodRecord[];
  recipes: SavedRecipeRecord[];
  savedUsdaFoods: SavedUsdaFoodRecord[];
  saveUsdaFood: (input: SaveUsdaFoodInput) => Promise<SaveUsdaFoodResult>;
  deleteUsdaFood: (input: DeleteUsdaFoodInput) => Promise<void>;
  saveRecipe: (input: SaveRecipeInput) => Promise<void>;
  deleteRecipe: (input: DeleteRecipeInput) => Promise<void>;
  /** Browser local date, null until mounted. */
  today: string | null;
  selectedDate: string | null;
  setSelectedDate: (d: string) => void;
  addEntry: (input: FoodDiaryEntry, opts?: { saveToLibrary?: boolean }) => Promise<void>;
  addIngredientEntries: (
    inputs: FoodDiaryEntry[],
    opts?: { sources?: IngredientEntrySources },
  ) => Promise<void>;
  logSavedFood: (input: LogSavedFoodInput) => Promise<void>;
  logRecipe: (input: LogRecipeInput) => Promise<void>;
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

export const GuestContext = createContext<GuestState | null>(null);

export class NotReadyError extends Error {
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

export function useGuest() {
  const v = useContext(GuestContext);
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
