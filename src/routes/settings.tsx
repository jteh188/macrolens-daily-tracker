import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DemoNotice } from "@/components/macro/MacroBits";
import type { Goals } from "@/domain/types";
import { useDemo } from "@/state/demo-store";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings — MacroLens" },
      { name: "description", content: "Adjust demo calorie and macro goals." },
      { property: "og:title", content: "Settings — MacroLens" },
      { property: "og:description", content: "Adjust demo calorie and macro goals." },
    ],
  }),
  component: SettingsPage,
});

const FIELDS: { k: keyof Goals; label: string }[] = [
  { k: "kcal", label: "Calories (kcal)" },
  { k: "protein", label: "Protein (g)" },
  { k: "carbs", label: "Carbs (g)" },
  { k: "fat", label: "Fat (g)" },
];

function SettingsPage() {
  const { goals, setGoals, resetDemo } = useDemo();
  const toForm = (g: Goals) => Object.fromEntries(FIELDS.map((f) => [f.k, String(g[f.k])])) as Record<keyof Goals, string>;
  const [form, setForm] = useState(toForm(goals));
  const [errors, setErrors] = useState<Partial<Record<keyof Goals, string>>>({});
  useEffect(() => setForm(toForm(goals)), [goals]);

  return (
    <div className="max-w-2xl space-y-5">
      <h1 className="font-display text-3xl font-bold">Settings</h1>
      <DemoNotice />
      <form
        noValidate
        className="space-y-4 rounded-3xl border border-border bg-card p-5"
        onSubmit={(e) => {
          e.preventDefault();
          const errs: typeof errors = {};
          const next = {} as Goals;
          for (const { k } of FIELDS) {
            const v = form[k].trim() === "" ? NaN : Number(form[k]);
            if (!Number.isFinite(v) || v < 0 || (k === "kcal" && v <= 0)) errs[k] = k === "kcal" ? "Enter calories above 0." : "Enter a number ≥ 0.";
            next[k] = v;
          }
          setErrors(errs);
          if (Object.keys(errs).length) return;
          setGoals(next);
          toast.success("Goals updated for this session");
        }}
      >
        <h2 className="font-display text-lg font-bold">Daily goals</h2>
        <div className="grid grid-cols-2 gap-3">
          {FIELDS.map(({ k, label }) => (
            <div key={k}>
              <Label htmlFor={`goal-${k}`} className="mb-1.5 block text-sm">{label}</Label>
              <Input id={`goal-${k}`} type="number" inputMode="decimal" min={0} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} aria-invalid={!!errors[k]} aria-describedby={errors[k] ? `goal-${k}-err` : undefined} className="h-11" />
              {errors[k] && <p id={`goal-${k}-err`} className="mt-1 text-xs text-destructive">{errors[k]}</p>}
            </div>
          ))}
        </div>
        <Button type="submit">Save goals</Button>
      </form>
      <section className="rounded-3xl border border-border bg-card p-5" aria-labelledby="reset">
        <h2 id="reset" className="font-display text-lg font-bold">Reset demo</h2>
        <p className="mt-1 text-sm text-muted-foreground">Restore the original fixture diary and goals. Refreshing the page does the same.</p>
        <Button variant="destructive" className="mt-4" onClick={() => { resetDemo(); setErrors({}); toast("Demo data restored"); }}>Reset demo data</Button>
      </section>
      <p className="text-xs text-muted-foreground">No account or sign-in — this prototype doesn't store anything.</p>
    </div>
  );
}
