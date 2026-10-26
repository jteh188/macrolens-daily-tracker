import { createFileRoute } from "@tanstack/react-router";
import { addDays, format, parseISO } from "date-fns";
import { ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DemoNotice, MacroInline, NutrientGrid } from "@/components/macro/MacroBits";
import { DEMO_TODAY } from "@/data/fixtures";
import { entryNutrients, fmtKcal, totalForEntries } from "@/domain/nutrition";
import { MEALS, MEAL_LABELS } from "@/domain/types";
import { useDemo } from "@/state/demo-store";

export const Route = createFileRoute("/diary")({
  head: () => ({
    meta: [
      { title: "Diary — MacroLens" },
      { name: "description", content: "Log meals and review daily calorie and macro totals." },
      { property: "og:title", content: "Diary — MacroLens" },
      { property: "og:description", content: "Log meals and review daily calorie and macro totals." },
    ],
  }),
  component: DiaryPage,
});

function DiaryPage() {
  const { entries, selectedDate, setSelectedDate, removeEntry, openAdd, goals } = useDemo();
  const day = entries.filter((e) => e.date === selectedDate);
  const total = totalForEntries(day);
  const d = parseISO(selectedDate);
  const shift = (n: number) => setSelectedDate(format(addDays(d, n), "yyyy-MM-dd"));

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <Button variant="secondary" size="icon" className="rounded-full" aria-label="Previous day" onClick={() => shift(-1)}><ChevronLeft /></Button>
        <div className="text-center">
          <h1 className="font-display text-2xl font-bold">{selectedDate === DEMO_TODAY ? "Today" : format(d, "EEEE")}</h1>
          <p className="text-sm text-muted-foreground" aria-live="polite">{format(d, "d MMMM yyyy")}</p>
        </div>
        <Button variant="secondary" size="icon" className="rounded-full" aria-label="Next day" onClick={() => shift(1)}><ChevronRight /></Button>
      </div>

      <section aria-label="Day totals" className="rounded-3xl border border-border bg-card p-4">
        <div className="mb-3 flex items-baseline justify-between text-sm">
          <span className="font-semibold">Day total</span>
          <span className="tabular text-muted-foreground">{fmtKcal(total.kcal)} / {goals.kcal} kcal</span>
        </div>
        <NutrientGrid n={total} />
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {MEALS.map((m) => {
          const items = day.filter((e) => e.meal === m);
          const t = totalForEntries(items);
          return (
            <section key={m} aria-labelledby={`meal-${m}`} className="rounded-3xl border border-border bg-card">
              <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div>
                  <h2 id={`meal-${m}`} className="font-display font-bold">{MEAL_LABELS[m]}</h2>
                  <MacroInline n={t} />
                </div>
                <div className="flex items-center gap-2">
                  <span className="tabular font-bold">{fmtKcal(t.kcal)} <span className="text-xs font-medium text-muted-foreground">kcal</span></span>
                  <Button size="sm" variant="secondary" className="rounded-full" onClick={() => openAdd("search", m)} aria-label={`Add food to ${MEAL_LABELS[m]}`}><Plus /> Add</Button>
                </div>
              </header>
              {items.length === 0 ? (
                <p className="px-4 py-5 text-sm text-muted-foreground">No items yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {items.map((e) => {
                    const n = entryNutrients(e);
                    return (
                      <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{e.food.name}{e.food.isCustom && <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">manual</span>}</p>
                          <p className="text-xs text-muted-foreground">{e.grams}g</p>
                          <MacroInline n={n} />
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <span className="tabular text-sm font-bold">{fmtKcal(n.kcal)}</span>
                          <Button size="icon" variant="ghost" className="text-muted-foreground hover:text-destructive" aria-label={`Remove ${e.food.name}`} onClick={() => { removeEntry(e.id); toast(`Removed ${e.food.name}`); }}><Trash2 /></Button>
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
      <DemoNotice />
    </div>
  );
}
