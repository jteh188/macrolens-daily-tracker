import { createFileRoute } from "@tanstack/react-router";
import { addDays, format, parseISO } from "date-fns";
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useRef, useState } from "react";
import { EditDiaryEntrySheet } from "@/components/macro/EditDiaryEntrySheet";
import type { DiaryEntryRecord } from "@/storage/db";
import { GuestGate } from "@/components/macro/GuestGate";
import { GuestNotice, MacroInline, NutrientGrid } from "@/components/macro/MacroBits";
import { addDestination } from "@/domain/dates";
import { describeStorageError } from "@/storage/guest-repository";
import { entryNutrients, fmtKcal, totalForEntries } from "@/domain/nutrition";
import { MEALS, MEAL_LABELS } from "@/domain/types";
import { useGuest } from "@/state/guest-context";
import { entryName, servingsLabel } from "@/domain/recipe-entry";

export const Route = createFileRoute("/diary")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Diary — MacroLens" },
      {
        name: "description",
        content: "Log meals and review daily calorie and macro totals, saved in this browser.",
      },
      { property: "og:title", content: "Diary — MacroLens" },
      {
        property: "og:description",
        content: "Log meals and review daily calorie and macro totals, saved in this browser.",
      },
    ],
  }),
  component: DiaryPage,
});

function DiaryPage() {
  return (
    <GuestGate>
      <DiaryContent />
    </GuestGate>
  );
}

function DiaryContent() {
  const {
    entries,
    selectedDate: sel,
    setSelectedDate,
    removeEntry,
    openAdd,
    goals,
    today,
  } = useGuest();
  const [removing, setRemoving] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<DiaryEntryRecord | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const returnFocus = () => {
    const el = opener.current;
    opener.current = null;
    if (el && el.isConnected) el.focus();
    else heading.current?.focus();
  };
  if (!sel || !today) return null;
  const selectedDate = sel;
  const remove = async (id: string, name: string) => {
    if (removing.has(id)) return;
    setRemoving((s) => new Set(s).add(id));
    try {
      await removeEntry(id);
      toast(`Removed ${name}`);
    } catch (err) {
      toast.error(`Couldn't remove ${name}. ${describeStorageError(err).message}`);
    } finally {
      setRemoving((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    }
  };
  const day = entries.filter((e) => e.date === selectedDate);
  const total = totalForEntries(day);
  const d = parseISO(selectedDate);
  const shift = (n: number) => setSelectedDate(format(addDays(d, n), "yyyy-MM-dd"));

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <Button
          variant="secondary"
          size="icon"
          className="rounded-full"
          aria-label="Previous day"
          onClick={() => shift(-1)}
        >
          <ChevronLeft />
        </Button>
        <div className="text-center">
          <h1 ref={heading} tabIndex={-1} className="font-display text-2xl font-bold outline-none">
            {selectedDate === today ? "Today" : format(d, "EEEE")}
          </h1>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {format(d, "d MMMM yyyy")}
          </p>
        </div>
        <Button
          variant="secondary"
          size="icon"
          className="rounded-full"
          aria-label="Next day"
          onClick={() => shift(1)}
        >
          <ChevronRight />
        </Button>
      </div>

      <section aria-label="Day totals" className="rounded-3xl border border-border bg-card p-4">
        <div className="mb-3 flex items-baseline justify-between text-sm">
          <span className="font-semibold">Day total</span>
          <span className="tabular text-muted-foreground">
            {fmtKcal(total.kcal)} / {goals.kcal} kcal
          </span>
        </div>
        <NutrientGrid n={total} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {MEALS.map((m) => {
          const items = day.filter((e) => e.meal === m);
          const t = totalForEntries(items);
          return (
            <section
              key={m}
              aria-labelledby={`meal-${m}`}
              className="rounded-3xl border border-border bg-card"
            >
              <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div>
                  <h2 id={`meal-${m}`} className="font-display font-bold">
                    {MEAL_LABELS[m]}
                  </h2>
                  <MacroInline n={t} />
                </div>
                <div className="flex items-center gap-2">
                  <span className="tabular font-bold">
                    {fmtKcal(t.kcal)}{" "}
                    <span className="text-xs font-medium text-muted-foreground">kcal</span>
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="rounded-full"
                    onClick={() =>
                      openAdd("search", {
                        date: addDestination("diary", today, selectedDate),
                        meal: m,
                      })
                    }
                    aria-label={`Add food to ${MEAL_LABELS[m]}`}
                  >
                    <Plus /> Add
                  </Button>
                </div>
              </header>
              {items.length === 0 ? (
                <p className="px-4 py-5 text-sm text-muted-foreground">No items yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {items.map((e) => {
                    const n = entryNutrients(e);
                    const name = entryName(e);
                    return (
                      <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate font-semibold">
                            {name}
                            {e.kind === "recipe" && (
                              <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                recipe
                              </span>
                            )}
                            {e.kind !== "recipe" && e.food.isCustom && (
                              <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                manual
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {e.kind === "recipe" ? servingsLabel(e.servings) : `${e.grams}g`}
                          </p>
                          <MacroInline n={n} />
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <span className="tabular text-sm font-bold">{fmtKcal(n.kcal)}</span>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="text-muted-foreground hover:text-foreground"
                            aria-label={`Edit ${name}`}
                            onClick={(ev) => {
                              opener.current = ev.currentTarget;
                              setEditing(e);
                            }}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="text-muted-foreground hover:text-destructive"
                            aria-label={`Remove ${name}`}
                            disabled={removing.has(e.id)}
                            onClick={() => void remove(e.id, name)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
      <GuestNotice />
      <EditDiaryEntrySheet
        entry={editing}
        onClose={() => setEditing(null)}
        returnFocus={returnFocus}
      />
    </div>
  );
}
