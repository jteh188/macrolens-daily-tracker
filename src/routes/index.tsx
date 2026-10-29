import { createFileRoute, Link } from "@tanstack/react-router";
import { Camera, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { format, parseISO } from "date-fns";
import { GuestGate } from "@/components/macro/GuestGate";
import { GuestNotice, MacroBars, MacroInline } from "@/components/macro/MacroBits";
import { addDestination } from "@/domain/dates";
import { fmtKcal, totalForEntries } from "@/domain/nutrition";
import { MEALS, MEAL_LABELS } from "@/domain/types";
import { entryName } from "@/domain/recipe-entry";
import { useGuest } from "@/state/guest-context";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "MacroLens — Today" },
      {
        name: "description",
        content: "Your daily calories and macros at a glance. Guest data is saved in this browser.",
      },
      { property: "og:title", content: "MacroLens — Today" },
      {
        property: "og:description",
        content: "Your daily calories and macros at a glance. Guest data is saved in this browser.",
      },
    ],
  }),
  component: HomePage,
});

function HomePage() {
  return (
    <GuestGate>
      <HomeContent />
    </GuestGate>
  );
}

function HomeContent() {
  const { entries, goals, openAdd, today: todayKey, selectedDate } = useGuest();
  if (!todayKey) return null;
  // Home always logs to today, even after browsing a past day in the Diary.
  const dest = addDestination("home", todayKey, selectedDate ?? todayKey);
  const today = entries.filter((e) => e.date === todayKey);
  const total = totalForEntries(today);
  const remaining = goals.kcal - total.kcal;
  const pct = goals.kcal > 0 ? Math.min(100, (total.kcal / goals.kcal) * 100) : 0;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm font-medium text-muted-foreground" data-testid="home-date">
          Today · {format(parseISO(todayKey), "EEE d MMM")}
        </p>
        <h1 className="font-display text-3xl font-bold sm:text-4xl">Your day</h1>
      </div>

      <section
        aria-labelledby="sum"
        className="surface-hero rounded-3xl border border-border p-5 sm:p-7"
      >
        <h2 id="sum" className="sr-only">
          Calorie summary
        </h2>
        <div className="grid grid-cols-3 gap-2 text-center sm:text-left">
          <Stat label="Consumed" value={fmtKcal(total.kcal)} />
          <Stat label="Goal" value={fmtKcal(goals.kcal)} />
          <Stat
            label={remaining >= 0 ? "Remaining" : "Over"}
            value={fmtKcal(Math.abs(remaining))}
            highlight
          />
        </div>
        <div
          className="mt-5 h-3 overflow-hidden rounded-full bg-secondary"
          role="progressbar"
          aria-label="Calories progress"
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-primary shadow-glow transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-6">
          <MacroBars value={total} goal={goals} />
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3">
        <Button
          size="lg"
          className="h-14 rounded-2xl text-base font-bold shadow-glow"
          onClick={() => openAdd("search", { date: dest })}
        >
          <Plus className="size-5" /> Add food
        </Button>
        <Button
          size="lg"
          variant="secondary"
          className="h-14 rounded-2xl text-base font-bold"
          onClick={() => openAdd("scan", { date: dest })}
        >
          <Camera className="size-5" /> Scan meal
        </Button>
      </div>

      <section aria-labelledby="meals">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="meals" className="font-display text-lg font-bold">
            Today's meals
          </h2>
          <Link to="/diary" className="text-sm font-semibold text-primary hover:underline">
            Open diary
          </Link>
        </div>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {MEALS.map((m) => {
            const items = today.filter((e) => e.meal === m);
            const t = totalForEntries(items);
            return (
              <li
                key={m}
                className="flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-border bg-card p-4"
              >
                <div className="min-w-0">
                  <p className="font-semibold">{MEAL_LABELS[m]}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {items.length ? items.map(entryName).join(", ") : "Nothing logged yet"}
                  </p>
                  {items.length > 0 && <MacroInline n={t} className="mt-1" />}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="tabular font-display font-bold">
                    {fmtKcal(t.kcal)}
                    <span className="ml-0.5 text-xs font-medium text-muted-foreground">kcal</span>
                  </span>
                  <Button
                    size="icon"
                    variant="secondary"
                    className="rounded-full"
                    aria-label={`Add to ${MEAL_LABELS[m]}`}
                    onClick={() => openAdd("search", { date: dest, meal: m })}
                  >
                    <Plus />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <GuestNotice />
    </div>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p
        className={`tabular font-display text-2xl font-bold sm:text-4xl ${highlight ? "text-primary" : ""}`}
      >
        {value}
      </p>
      <p className="text-[11px] text-muted-foreground">kcal</p>
    </div>
  );
}
