import type React from "react";
import { cn } from "@/lib/utils";
import { fmtG, fmtKcal } from "@/domain/nutrition";
import type { Nutrients } from "@/domain/types";

const MACROS = [
  { key: "protein", label: "Protein", bar: "bg-protein", text: "text-protein" },
  { key: "carbs", label: "Carbs", bar: "bg-carbs", text: "text-carbs" },
  { key: "fat", label: "Fat", bar: "bg-fat", text: "text-fat" },
] as const;

export function MacroBars({ value, goal }: { value: Nutrients; goal: Nutrients }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      {MACROS.map((m) => {
        const pct = goal[m.key] > 0 ? Math.min(100, (value[m.key] / goal[m.key]) * 100) : 0;
        return (
          <div key={m.key}>
            <div className="mb-1.5 flex items-baseline justify-between text-sm">
              <span className={cn("font-semibold", m.text)}>{m.label}</span>
              <span className="tabular text-muted-foreground">
                <span className="font-semibold text-foreground">{Math.round(value[m.key])}</span> /{" "}
                {goal[m.key]}g
              </span>
            </div>
            <div
              className="h-2.5 overflow-hidden rounded-full bg-secondary"
              role="progressbar"
              aria-label={`${m.label} progress`}
              aria-valuenow={Math.round(pct)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={cn("h-full rounded-full transition-all", m.bar)}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function MacroInline({ n, className }: { n: Nutrients; className?: string }) {
  return (
    <span
      className={cn("tabular flex flex-wrap gap-x-2.5 text-xs text-muted-foreground", className)}
    >
      <span>
        <span className="text-protein">P</span> {fmtG(n.protein)}
      </span>
      <span>
        <span className="text-carbs">C</span> {fmtG(n.carbs)}
      </span>
      <span>
        <span className="text-fat">F</span> {fmtG(n.fat)}
      </span>
    </span>
  );
}

export function NutrientGrid({ n, className }: { n: Nutrients; className?: string }) {
  const items = [
    { l: "kcal", v: fmtKcal(n.kcal), c: "text-primary" },
    { l: "Protein", v: fmtG(n.protein), c: "text-protein" },
    { l: "Carbs", v: fmtG(n.carbs), c: "text-carbs" },
    { l: "Fat", v: fmtG(n.fat), c: "text-fat" },
  ];
  return (
    <dl className={cn("grid grid-cols-4 gap-2", className)}>
      {items.map((i) => (
        <div key={i.l} className="rounded-xl bg-secondary px-2 py-2.5 text-center">
          <dd className={cn("tabular font-display text-base font-bold sm:text-lg", i.c)}>{i.v}</dd>
          <dt className="text-[11px] font-medium text-muted-foreground">{i.l}</dt>
        </div>
      ))}
    </dl>
  );
}

export const GUEST_STORAGE_COPY =
  "Guest data is saved in this browser. It is not synced or backed up. Clearing site data removes it.";

export function GuestNotice({ className }: { className?: string }) {
  return (
    <p
      role="note"
      className={cn(
        "rounded-xl border border-dashed border-border bg-card px-3 py-2 text-xs text-muted-foreground",
        className,
      )}
    >
      <span className="font-semibold text-accent-foreground">Guest mode.</span> {GUEST_STORAGE_COPY}
    </p>
  );
}

export function ExampleNotice({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      role="note"
      className={cn(
        "rounded-xl border border-dashed border-border bg-card px-3 py-2 text-xs text-muted-foreground",
        className,
      )}
    >
      <span className="font-semibold text-accent-foreground">Examples.</span> {children}
    </p>
  );
}
