import { useEffect, useId, useMemo, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { ArrowLeft, Camera, PencilLine, Search } from "lucide-react";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FOODS } from "@/data/fixtures";
import { fmtKcal, scaleNutrients } from "@/domain/nutrition";
import { MEALS, MEAL_LABELS, type Food, type Meal } from "@/domain/types";
import { useGuest, useOperationId } from "@/state/guest-store";
import { describeStorageError } from "@/storage/guest-repository";
import { validateManual, type ManualForm } from "./manual-validation";
import { GUEST_STORAGE_COPY, MacroInline, NutrientGrid } from "./MacroBits";

export function AddFoodSheet() {
  const { sheet, setSheetOpen, setSheetMode, today } = useGuest();
  const [selected, setSelected] = useState<Food | null>(null);

  useEffect(() => {
    if (!sheet.open) setSelected(null);
  }, [sheet.open]);

  const title =
    sheet.mode === "scan"
      ? "Scan meal"
      : sheet.mode === "manual"
        ? "Manual entry"
        : selected
          ? selected.name
          : "Add food";

  return (
    <Sheet open={sheet.open} onOpenChange={setSheetOpen}>
      <SheetContent
        side="bottom"
        className="mx-auto flex max-h-[92vh] w-full max-w-xl flex-col gap-0 rounded-t-3xl border-border bg-popover p-0 sm:bottom-6 sm:rounded-3xl sm:border"
      >
        <SheetHeader className="border-b border-border px-5 pb-4 pt-5 text-left">
          <SheetTitle className="font-display text-xl">{title}</SheetTitle>
          <SheetDescription className="text-xs">
            {sheet.date && (
              <span className="block font-semibold text-foreground" data-testid="sheet-destination">
                Adding to {sheet.date === today ? "Today" : ""}
                {sheet.date === today ? " · " : ""}
                {format(parseISO(sheet.date), "EEE d MMM yyyy")}
              </span>
            )}
            {GUEST_STORAGE_COPY}
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {sheet.mode === "scan" && (
            <ScanPlaceholder
              onManual={() => setSheetMode("manual")}
              onBack={() => setSheetMode("search")}
            />
          )}
          {sheet.mode === "manual" && <ManualEntry onBack={() => setSheetMode("search")} />}
          {sheet.mode === "search" &&
            (selected ? (
              <FoodDetail food={selected} onBack={() => setSelected(null)} />
            ) : (
              <FoodSearch
                onPick={setSelected}
                onManual={() => setSheetMode("manual")}
                onScan={() => setSheetMode("scan")}
              />
            ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function FoodSearch({
  onPick,
  onManual,
  onScan,
}: {
  onPick: (f: Food) => void;
  onManual: () => void;
  onScan: () => void;
}) {
  const [q, setQ] = useState("");
  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? FOODS.filter((f) => f.name.toLowerCase().includes(t)) : FOODS;
  }, [q]);
  return (
    <div className="space-y-4">
      <div>
        <Label htmlFor="food-search" className="mb-1.5 block text-sm">
          Search example foods
        </Label>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="food-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="e.g. oats, salmon…"
            className="h-11 pl-9"
            autoComplete="off"
          />
        </div>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={onManual}>
          <PencilLine /> Manual entry
        </Button>
        <Button variant="secondary" size="sm" onClick={onScan}>
          <Camera /> Scan meal
        </Button>
      </div>
      {results.length === 0 ? (
        <div
          className="rounded-2xl border border-dashed border-border p-6 text-center"
          role="status"
        >
          <p className="font-semibold">No foods match “{q}”</p>
          <p className="mt-1 text-sm text-muted-foreground">Try another term or add it manually.</p>
          <Button className="mt-4" size="sm" onClick={onManual}>
            Add manually
          </Button>
        </div>
      ) : (
        <ul
          className="divide-y divide-border overflow-hidden rounded-2xl border border-border"
          aria-label="Search results"
        >
          {results.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                onClick={() => onPick(f)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-secondary focus-visible:bg-secondary"
              >
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{f.name}</span>
                  <MacroInline n={f.per100g} />
                </span>
                <span className="tabular shrink-0 text-right text-sm">
                  <span className="font-bold">{fmtKcal(f.per100g.kcal)}</span>
                  <span className="block text-[11px] text-muted-foreground">kcal/100g</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MealPicker({
  value,
  onChange,
  name = "meal",
  disabled,
}: {
  value: Meal;
  onChange: (m: Meal) => void;
  name?: string;
  disabled?: boolean;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">Meal</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {MEALS.map((m) => (
          <label
            key={m}
            className="cursor-pointer rounded-xl border border-border px-3 py-2 text-center text-sm font-semibold has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:text-accent-foreground has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name={name}
              value={m}
              checked={value === m}
              onChange={() => onChange(m)}
              className="sr-only"
            />
            {MEAL_LABELS[m]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Await commit before success; keep form on failure; one in-flight submission at a time. */
function useSubmit() {
  const { addEntry, setSheetOpen, sheet, status } = useGuest();
  const op = useOperationId();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (food: Food, grams: number, meal: Meal) => {
    if (inFlight.current || !sheet.date) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await addEntry({ id: op.get(), date: sheet.date, meal, grams, food });
      op.reset();
      toast.success(`Added ${food.name} to ${MEAL_LABELS[meal]}`);
      setSheetOpen(false);
    } catch (e) {
      setError(`Couldn't save this entry. ${describeStorageError(e).message}`);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return {
    submit,
    pending,
    error,
    disabled: pending || status !== "ready" || !sheet.date,
    resetOp: op.reset,
  };
}

function SubmitError({ error }: { error: string | null }) {
  return error ? (
    <p
      role="alert"
      className="rounded-xl border border-destructive/60 px-3 py-2 text-sm text-destructive"
    >
      {error}
    </p>
  ) : null;
}

function FoodDetail({ food, onBack }: { food: Food; onBack: () => void }) {
  const { sheet, setSheetOpen } = useGuest();
  const { submit, pending, error, disabled, resetOp } = useSubmit();
  const [grams, setGrams] = useState(String(food.defaultServingGrams));
  const [meal, setMeal] = useState<Meal>(sheet.meal);
  const id = useId();
  const g = Number(grams);
  const valid = grams.trim() !== "" && Number.isFinite(g) && g > 0;
  const preview = scaleNutrients(food.per100g, valid ? g : 0);

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        void submit(food, g, meal);
      }}
      aria-busy={pending}
    >
      <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
        <ArrowLeft /> Back to search
      </Button>
      <div>
        <Label htmlFor={`${id}-g`} className="mb-1.5 block text-sm">
          Amount (grams)
        </Label>
        <Input
          id={`${id}-g`}
          inputMode="decimal"
          type="number"
          min={0}
          step="any"
          value={grams}
          onChange={(e) => {
            resetOp();
            setGrams(e.target.value);
          }}
          className="h-11"
          aria-invalid={!valid}
          aria-describedby={`${id}-err`}
        />
        {!valid && (
          <p id={`${id}-err`} className="mt-1 text-sm text-destructive">
            Enter a positive amount in grams.
          </p>
        )}
      </div>
      <MealPicker
        value={meal}
        onChange={(m) => {
          resetOp();
          setMeal(m);
        }}
      />
      <div aria-live="polite">
        <p className="mb-2 text-sm font-medium text-muted-foreground">
          Nutrients for {valid ? g : 0}g
        </p>
        <NutrientGrid n={preview} />
      </div>
      <SubmitError error={error} />
      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          className="flex-1"
          onClick={() => setSheetOpen(false)}
        >
          Cancel
        </Button>
        <Button type="submit" className="flex-1" disabled={!valid || disabled}>
          {pending ? "Saving…" : "Add to diary"}
        </Button>
      </div>
    </form>
  );
}

function ManualEntry({ onBack }: { onBack: () => void }) {
  const { sheet, setSheetOpen } = useGuest();
  const { submit, pending, error, disabled, resetOp } = useSubmit();
  const foodId = useRef<string | null>(null);
  const [form, setForm] = useState<ManualForm>({
    name: "",
    grams: "100",
    kcal: "",
    protein: "",
    carbs: "",
    fat: "",
  });
  const [meal, setMeal] = useState<Meal>(sheet.meal);
  const [touched, setTouched] = useState(false);
  const { errors, food, grams } = validateManual(form);
  const id = useId();

  const field = (k: keyof ManualForm, label: string, props: Record<string, unknown> = {}) => (
    <div>
      <Label htmlFor={`${id}-${k}`} className="mb-1.5 block text-sm">
        {label}
      </Label>
      <Input
        id={`${id}-${k}`}
        value={form[k]}
        onChange={(e) => {
          resetOp();
          foodId.current = null;
          setForm({ ...form, [k]: e.target.value });
        }}
        aria-invalid={touched && !!errors[k]}
        aria-describedby={errors[k] ? `${id}-${k}-err` : undefined}
        className="h-11"
        {...props}
      />
      {touched && errors[k] && (
        <p id={`${id}-${k}-err`} className="mt-1 text-xs text-destructive">
          {errors[k]}
        </p>
      )}
    </div>
  );
  const num = { type: "number", inputMode: "decimal", step: "any", min: 0 };

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (!food || grams === null) return;
        // UUID assigned once at submission and kept for retries of this same entry.
        void submit({ ...food, id: (foodId.current ??= crypto.randomUUID()) }, grams, meal);
      }}
      aria-busy={pending}
    >
      <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
        <ArrowLeft /> Back to search
      </Button>
      {field("name", "Food name", { autoComplete: "off" })}
      {field("grams", "Serving (grams)", num)}
      <p className="text-sm font-medium text-muted-foreground">Per 100g</p>
      <div className="grid grid-cols-2 gap-3">
        {field("kcal", "Calories (kcal)", num)}
        {field("protein", "Protein (g)", num)}
        {field("carbs", "Carbs (g)", num)}
        {field("fat", "Fat (g)", num)}
      </div>
      <MealPicker
        value={meal}
        onChange={(m) => {
          resetOp();
          setMeal(m);
        }}
      />
      {food && grams !== null && (
        <div aria-live="polite">
          <p className="mb-2 text-sm font-medium text-muted-foreground">Nutrients for {grams}g</p>
          <NutrientGrid n={scaleNutrients(food.per100g, grams)} />
        </div>
      )}
      <SubmitError error={error} />
      <div className="flex gap-2">
        <Button
          type="button"
          variant="secondary"
          className="flex-1"
          onClick={() => setSheetOpen(false)}
        >
          Cancel
        </Button>
        <Button type="submit" className="flex-1" disabled={disabled}>
          {pending ? "Saving…" : "Add entry"}
        </Button>
      </div>
    </form>
  );
}

function ScanPlaceholder({ onManual, onBack }: { onManual: () => void; onBack: () => void }) {
  return (
    <div className="space-y-5 pb-2 text-center">
      <div className="mx-auto grid h-20 w-20 place-items-center rounded-3xl border border-dashed border-primary/60 bg-accent">
        <Camera className="h-9 w-9 text-accent-foreground" aria-hidden />
      </div>
      <div>
        <p className="inline-block rounded-full bg-accent px-3 py-1 text-xs font-bold uppercase tracking-wider text-accent-foreground">
          Coming soon
        </p>
        <p className="mx-auto mt-3 max-w-sm text-sm text-muted-foreground">
          Meal scanning isn't available yet. No camera access, photo upload or AI analysis happens
          here.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="secondary" className="flex-1" onClick={onBack}>
          <ArrowLeft /> Back
        </Button>
        <Button className="flex-1" onClick={onManual}>
          <PencilLine /> Enter manually
        </Button>
      </div>
    </div>
  );
}
