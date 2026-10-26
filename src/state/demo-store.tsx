import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { DEFAULT_GOALS, DEMO_TODAY, INITIAL_ENTRIES } from "@/data/fixtures";
import type { DiaryEntry, Food, Goals, Meal } from "@/domain/types";

export type AddMode = "search" | "manual" | "scan";

interface DemoState {
  entries: DiaryEntry[];
  goals: Goals;
  selectedDate: string;
  setSelectedDate: (d: string) => void;
  addEntry: (food: Food, grams: number, meal: Meal, date?: string) => void;
  removeEntry: (id: string) => void;
  setGoals: (g: Goals) => void;
  resetDemo: () => void;
  sheet: { open: boolean; mode: AddMode; meal: Meal };
  openAdd: (mode?: AddMode, meal?: Meal) => void;
  setSheetOpen: (o: boolean) => void;
  setSheetMode: (m: AddMode) => void;
}

const Ctx = createContext<DemoState | null>(null);

/** In-memory only. Everything resets on page refresh by design. */
export function DemoStoreProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<DiaryEntry[]>(INITIAL_ENTRIES);
  const [goals, setGoals] = useState<Goals>(DEFAULT_GOALS);
  const [selectedDate, setSelectedDate] = useState(DEMO_TODAY);
  const [sheet, setSheet] = useState<{ open: boolean; mode: AddMode; meal: Meal }>({
    open: false,
    mode: "search",
    meal: "breakfast",
  });
  const counter = useRef(0);

  const addEntry = useCallback(
    (food: Food, grams: number, meal: Meal, date?: string) => {
      counter.current += 1;
      setEntries((prev) => [
        ...prev,
        { id: `new-${counter.current}`, food, grams, meal, date: date ?? selectedDate },
      ]);
    },
    [selectedDate],
  );

  const value = useMemo<DemoState>(
    () => ({
      entries,
      goals,
      selectedDate,
      setSelectedDate,
      addEntry,
      removeEntry: (id) => setEntries((p) => p.filter((e) => e.id !== id)),
      setGoals,
      resetDemo: () => {
        setEntries(INITIAL_ENTRIES);
        setGoals(DEFAULT_GOALS);
        setSelectedDate(DEMO_TODAY);
      },
      sheet,
      openAdd: (mode = "search", meal) =>
        setSheet((s) => ({ open: true, mode, meal: meal ?? s.meal })),
      setSheetOpen: (open) => setSheet((s) => ({ ...s, open })),
      setSheetMode: (mode) => setSheet((s) => ({ ...s, mode })),
    }),
    [entries, goals, selectedDate, addEntry, sheet],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDemo() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDemo must be used within DemoStoreProvider");
  return v;
}
