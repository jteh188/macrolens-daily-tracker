import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GuestGate } from "@/components/macro/GuestGate";
import { GuestNotice } from "@/components/macro/MacroBits";
import { DEFAULT_GOALS } from "@/data/fixtures";
import type { Goals } from "@/domain/types";
import { useGuest } from "@/state/guest-context";
import { describeStorageError } from "@/storage/guest-repository";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Settings — MacroLens" },
      {
        name: "description",
        content:
          "Adjust daily calorie and macro goals and manage guest data saved in this browser.",
      },
      { property: "og:title", content: "Settings — MacroLens" },
      {
        property: "og:description",
        content:
          "Adjust daily calorie and macro goals and manage guest data saved in this browser.",
      },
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

const toForm = (g: Goals) =>
  Object.fromEntries(FIELDS.map((f) => [f.k, String(g[f.k])])) as Record<keyof Goals, string>;

export function SettingsPage() {
  return (
    <div className="max-w-2xl space-y-5">
      <h1 className="font-display text-3xl font-bold">Settings</h1>
      <GuestNotice />
      <GuestGate>
        <SettingsContent />
      </GuestGate>
    </div>
  );
}

function SettingsContent() {
  const { goals, saveGoals, clearGuestData, status } = useGuest();
  const [form, setForm] = useState(() => toForm(goals));
  const [errors, setErrors] = useState<Partial<Record<keyof Goals, string>>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  // Reflect committed goals (incl. other tabs) unless the user is mid-edit.
  useEffect(() => {
    if (!dirty) setForm(toForm(goals));
  }, [goals, dirty]);

  const clear = async () => {
    setClearing(true);
    try {
      await clearGuestData();
      setConfirmOpen(false);
      setDirty(false);
      setErrors({});
      toast.success("Diary, My foods and My recipes cleared, default goals restored");
    } catch (e) {
      setConfirmOpen(false);
      toast.error(`Couldn't clear guest data. ${describeStorageError(e).message}`);
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-5">
      <form
        noValidate
        aria-busy={saving}
        className="space-y-4 rounded-3xl border border-border bg-card p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (saving) return;
          const errs: typeof errors = {};
          const next = {} as Goals;
          for (const { k } of FIELDS) {
            const v = form[k].trim() === "" ? NaN : Number(form[k]);
            if (!Number.isFinite(v) || v < 0 || (k === "kcal" && v <= 0))
              errs[k] = k === "kcal" ? "Enter calories above 0." : "Enter a number ≥ 0.";
            next[k] = v;
          }
          setErrors(errs);
          setSaveError(null);
          if (Object.keys(errs).length) return;
          setSaving(true);
          try {
            await saveGoals(next);
            setDirty(false);
            toast.success("Goals saved in this browser");
          } catch (err) {
            setSaveError(`Couldn't save goals. ${describeStorageError(err).message}`);
          } finally {
            setSaving(false);
          }
        }}
      >
        <h2 className="font-display text-lg font-bold">Daily goals</h2>
        <div className="grid grid-cols-2 gap-3">
          {FIELDS.map(({ k, label }) => (
            <div key={k}>
              <Label htmlFor={`goal-${k}`} className="mb-1.5 block text-sm">
                {label}
              </Label>
              <Input
                id={`goal-${k}`}
                type="number"
                inputMode="decimal"
                min={0}
                value={form[k]}
                onChange={(e) => {
                  setDirty(true);
                  setForm({ ...form, [k]: e.target.value });
                }}
                aria-invalid={!!errors[k]}
                aria-describedby={errors[k] ? `goal-${k}-err` : undefined}
                className="h-11"
              />
              {errors[k] && (
                <p id={`goal-${k}-err`} className="mt-1 text-xs text-destructive">
                  {errors[k]}
                </p>
              )}
            </div>
          ))}
        </div>
        {saveError && (
          <p role="alert" className="text-sm text-destructive">
            {saveError}
          </p>
        )}
        <Button type="submit" disabled={saving || status !== "ready"}>
          {saving ? "Saving…" : "Save goals"}
        </Button>
      </form>
      <section className="rounded-3xl border border-border bg-card p-5" aria-labelledby="clear">
        <h2 id="clear" className="font-display text-lg font-bold">
          Clear guest data
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Delete every diary entry, manual or USDA My foods item and personal recipe saved in this
          browser and restore the default goals.
        </p>
        <AlertDialog open={confirmOpen} onOpenChange={(o) => !clearing && setConfirmOpen(o)}>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" className="mt-4" disabled={status !== "ready"}>
              Clear guest data…
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Clear guest data?</AlertDialogTitle>
              <AlertDialogDescription>
                This permanently deletes your diary entries, saved manual and USDA My foods and My
                recipes in this browser and restores the default goals ({DEFAULT_GOALS.kcal} kcal,{" "}
                {DEFAULT_GOALS.protein}g protein, {DEFAULT_GOALS.carbs}g carbs, {DEFAULT_GOALS.fat}g
                fat). It can't be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={clearing}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={clearing}
                onClick={(e) => {
                  e.preventDefault();
                  void clear();
                }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {clearing ? "Clearing…" : "Delete and restore defaults"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </section>
      <p className="text-xs text-muted-foreground">
        No account or sign-in. Data stays on this device.
      </p>
    </div>
  );
}
