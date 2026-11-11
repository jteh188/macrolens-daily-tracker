import { IngredientReview } from "./IngredientReview";
import { SYNTHETIC_SCAN } from "@/data/synthetic-scan";
import { QuantityField } from "./QuantityField";
import {
  fmtQuantity,
  foodConverter,
  foodUnitLabel,
  gramsBasis,
  newFoodDraft,
  resolveDraft,
} from "@/domain/units";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { ArrowLeft, Camera, PencilLine, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FOODS } from "@/data/fixtures";
import { fmtG, fmtKcal, scaleNutrients } from "@/domain/nutrition";
import { MEALS, MEAL_LABELS, type Food, type Meal } from "@/domain/types";
import { useGuest, useOperationId } from "@/state/guest-context";
import { describeStorageError } from "@/storage/guest-repository";
import { validateManual, type ManualForm } from "./manual-validation";
import { GUEST_STORAGE_COPY, MacroInline, NutrientGrid } from "./MacroBits";
import { UsdaAttribution, UsdaDetailStatus, UsdaSearchPanel } from "./UsdaSearch";
import { SaveUsdaFood } from "./SaveUsdaFood";
import type { RecipeOperation } from "@/storage/db";
import { useUsdaSearch, type UsdaSearchController } from "./use-usda-search";

export function AddFoodSheet() {
  const {
    sheet,
    setSheetOpen,
    setSheetMode,
    today,
    customFoods,
    savedUsdaFoods,
    addIngredientEntries,
  } = useGuest();
  const [review, setReview] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [discardReview, setDiscardReview] = useState(false);
  const [discardClosesSheet, setDiscardClosesSheet] = useState(false);
  const requestClose = (open: boolean) => {
    if (!open && review) {
      if (!reviewBusy) {
        setDiscardClosesSheet(true);
        setDiscardReview(true);
      }
      return;
    }
    setSheetOpen(open);
  };
  const [selected, setSelected] = useState<Food | null>(null);
  const [selectedLibrary, setSelectedLibrary] = useState<"manual" | "usda" | undefined>();
  const [tab, setTab] = useState<FoodTab>("examples");
  const usda = useUsdaSearch();
  const { reset: resetUsda } = usda;

  useEffect(() => {
    if (!sheet.open) {
      setReview(false);
      setDiscardReview(false);
      setSelected(null);
      setSelectedLibrary(undefined);
      setTab("examples");
      resetUsda();
    }
  }, [sheet.open, resetUsda]);
  const usdaFood = usda.detail.status === "ready" ? usda.detail.food : null;
  const usdaBusy = usda.detail.status !== "idle" && usda.detail.status !== "ready";

  const title =
    sheet.mode === "scan"
      ? "Scan meal"
      : sheet.mode === "manual"
        ? "Manual entry"
        : selected
          ? selected.name
          : usdaFood
            ? usdaFood.name
            : "Add food";

  return (
    <Sheet open={sheet.open} onOpenChange={requestClose}>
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
          {sheet.open &&
            sheet.mode === "scan" &&
            (review && sheet.date ? (
              <IngredientReview
                proposal={SYNTHETIC_SCAN}
                foods={[...FOODS, ...customFoods, ...savedUsdaFoods]}
                date={sheet.date}
                initialMeal={sheet.meal}
                libraryOrigins={Object.fromEntries([
                  ...customFoods.map((f) => [f.id, "manual"] as const),
                  ...savedUsdaFoods.map((f) => [f.id, "usda"] as const),
                ])}
                onSave={(entries, sources) =>
                  addIngredientEntries(entries, { sources: sources ?? {} })
                }
                onSaved={() => {
                  setReview(false);
                  setSheetOpen(false);
                  toast.success("Ingredients added to diary");
                }}
                onCancel={() => {
                  setDiscardClosesSheet(false);
                  setDiscardReview(true);
                }}
                onBusyChange={setReviewBusy}
              />
            ) : (
              <ScanPlaceholder
                onReview={() => setReview(true)}
                onManual={() => setSheetMode("manual")}
                onBack={() => setSheetMode("search")}
              />
            ))}
          {sheet.mode === "manual" && <ManualEntry onBack={() => setSheetMode("search")} />}
          {sheet.mode === "search" &&
            (selected ? (
              <FoodDetail
                key={selected.id}
                food={selected}
                library={selectedLibrary}
                onBack={() => {
                  setSelected(null);
                  setSelectedLibrary(undefined);
                }}
              />
            ) : usdaFood ? (
              <FoodDetail key={usdaFood.id} food={usdaFood} onBack={usda.closeDetail} />
            ) : usdaBusy ? (
              <UsdaDetailStatus ctl={usda} onManual={() => setSheetMode("manual")} />
            ) : (
              <FoodSearch
                tab={tab}
                setTab={(value) => {
                  usda.reset();
                  setTab(value);
                }}
                usda={usda}
                onPick={(food, library) => {
                  setSelected(food);
                  setSelectedLibrary(library);
                }}
                onManual={() => setSheetMode("manual")}
                onScan={() => setSheetMode("scan")}
              />
            ))}
        </div>
      </SheetContent>
      <AlertDialog open={discardReview} onOpenChange={setDiscardReview}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard ingredient review?</AlertDialogTitle>
            <AlertDialogDescription>
              Unsaved corrections will be lost. If a save reported an error, retry the same
              submission before starting another log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep reviewing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setReview(false);
                setDiscardReview(false);
                if (discardClosesSheet) setSheetOpen(false);
              }}
            >
              Discard review
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  );
}

type FoodTab = "examples" | "mine" | "usda";

function FoodSearch({
  tab,
  setTab,
  usda,
  onPick,
  onManual,
  onScan,
}: {
  tab: FoodTab;
  setTab: (t: FoodTab) => void;
  usda: UsdaSearchController;
  onPick: (f: Food, library?: "manual" | "usda") => void;
  onManual: () => void;
  onScan: () => void;
}) {
  const { customFoods: manualFoods, savedUsdaFoods, status, error, retry } = useGuest();
  const customFoods = useMemo(
    () =>
      [...manualFoods, ...savedUsdaFoods].sort(
        (a, b) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id),
      ),
    [manualFoods, savedUsdaFoods],
  );
  const [q, setQ] = useState("");
  const t = q.trim().toLowerCase();
  const examples = useMemo(
    () => (t ? FOODS.filter((f) => f.name.toLowerCase().includes(t)) : FOODS),
    [t],
  );
  const mine = useMemo(
    () => (t ? customFoods.filter((f) => f.name.toLowerCase().includes(t)) : customFoods),
    [t, customFoods],
  );
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={onManual}>
          <PencilLine /> Manual entry
        </Button>
        <Button variant="secondary" size="sm" onClick={onScan}>
          <Camera /> Scan meal
        </Button>
      </div>
      <Tabs value={tab} onValueChange={(v) => setTab(v as FoodTab)}>
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="examples">Example foods</TabsTrigger>
          <TabsTrigger value="mine">My foods</TabsTrigger>
          <TabsTrigger value="usda">USDA</TabsTrigger>
        </TabsList>
        <TabsContent value="usda" className="mt-3">
          <UsdaSearchPanel ctl={usda} onManual={onManual} />
        </TabsContent>
        {tab !== "usda" && (
          <div className="mt-3">
            <Label htmlFor="food-search" className="mb-1.5 block text-sm">
              Search foods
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
        )}
        <TabsContent value="examples" className="mt-3">
          {examples.length === 0 ? (
            <EmptyFoods q={q} onManual={onManual} />
          ) : (
            <ul
              className="divide-y divide-border overflow-hidden rounded-2xl border border-border"
              aria-label="Example food results"
            >
              {examples.map((f) => (
                <li key={f.id}>
                  <FoodRow food={f} onPick={onPick} />
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="mine" className="mt-3">
          {status === "error" ? (
            <div
              role="alert"
              className="rounded-2xl border border-destructive/60 p-4 text-sm text-destructive"
            >
              <p className="font-semibold">Couldn&apos;t load My foods.</p>
              <p className="mt-1">{error?.message}</p>
              <Button className="mt-3" size="sm" variant="secondary" onClick={retry}>
                Try again
              </Button>
            </div>
          ) : status !== "ready" ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading My foods…
            </p>
          ) : mine.length === 0 ? (
            <EmptyFoods q={q} onManual={onManual} mine={customFoods.length === 0} />
          ) : (
            <ul
              className="divide-y divide-border overflow-hidden rounded-2xl border border-border"
              aria-label="My foods results"
            >
              {mine.map((f) => (
                <li key={f.id} className="flex items-stretch">
                  <div className="min-w-0 flex-1">
                    <FoodRow
                      food={f}
                      onPick={(food) => onPick(food, food.source ? "usda" : "manual")}
                      serving
                    />
                  </div>
                  <DeleteSavedFood food={f} />
                  {f.source && <span className="sr-only">USDA record {f.source.fdcId}</span>}
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function EmptyFoods({ q, onManual, mine }: { q: string; onManual: () => void; mine?: boolean }) {
  return (
    <div className="rounded-2xl border border-dashed border-border p-6 text-center" role="status">
      <p className="font-semibold">{mine ? "No saved foods yet" : `No foods match “${q}”`}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {mine ? "No manual or USDA foods saved." : "Try another term or add it manually."}
      </p>
      <Button className="mt-4" size="sm" onClick={onManual}>
        Add manually
      </Button>
    </div>
  );
}

function FoodRow({
  food: f,
  onPick,
  serving,
}: {
  food: Food;
  onPick: (f: Food) => void;
  serving?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={() => onPick(f)}
      className="flex h-auto w-full items-center justify-between gap-3 whitespace-normal px-4 py-3 text-left transition-colors hover:bg-secondary focus-visible:bg-secondary"
    >
      <span className="min-w-0">
        <span className="block truncate font-semibold">{f.name}</span>
        {serving && (
          <span className="block text-[11px] text-muted-foreground">
            Default portion {fmtG(f.defaultServingGrams)}
          </span>
        )}
        {f.source && (
          <span className="block text-xs text-muted-foreground">
            USDA · {f.source.dataType} · record {f.source.fdcId}
          </span>
        )}
        <MacroInline n={f.per100g} />
      </span>
      <span className="tabular shrink-0 text-right text-sm">
        <span className="font-bold">{fmtKcal(f.per100g.kcal)}</span>
        <span className="block text-[11px] text-muted-foreground">kcal/100g</span>
      </span>
    </Button>
  );
}

function DeleteSavedFood({ food }: { food: Food }) {
  const { removeCustomFood, deleteUsdaFood, status } = useGuest();
  const operation = useRef<RecipeOperation | null>(null);
  const inFlight = useRef(false);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (inFlight.current || status !== "ready") return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      if (food.source)
        await deleteUsdaFood({
          id: food.id,
          operation: (operation.current ??= { id: crypto.randomUUID(), issuedAt: Date.now() }),
        });
      else await removeCustomFood(food.id);
      operation.current = null;
      toast.success(`Deleted ${food.name} from My foods`);
      setOpen(false);
    } catch (e) {
      setError(`Couldn't delete this saved food. ${describeStorageError(e).message}`);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return (
    <AlertDialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
      <Button
        type="button"
        variant="ghost"
        className="h-auto shrink-0 rounded-none px-3"
        aria-label={`Delete ${food.name} from My foods`}
        disabled={status !== "ready"}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        <Trash2 />
      </Button>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete saved food?</AlertDialogTitle>
          <AlertDialogDescription>
            “{food.name}” will be removed from My foods. Diary entries and recipe ingredients
            already saved with it stay unchanged.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <SubmitError error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              void run();
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {pending ? "Deleting…" : "Delete saved food"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
  const { setSheetOpen, sheet, status } = useGuest();
  const op = useOperationId();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (
    write: (entryId: string, date: string) => Promise<void>,
    success: string,
  ) => {
    if (inFlight.current || !sheet.date) return;
    const date = sheet.date;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await write(op.get(), date);
      op.reset();
      toast.success(success);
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

function FoodDetail({
  food,
  onBack,
  library,
}: {
  food: Food;
  onBack: () => void;
  library?: "manual" | "usda" | undefined;
}) {
  const { sheet, setSheetOpen, addEntry, logSavedFood, customFoods, savedUsdaFoods } = useGuest();
  const saved = library !== undefined;
  // A saved food deleted in this or another tab must not be logged.
  const deleted =
    saved && !(library === "usda" ? savedUsdaFoods : customFoods).some((f) => f.id === food.id);
  const { submit, pending, error, disabled, resetOp } = useSubmit();
  const [amount, setAmount] = useState(() => newFoodDraft(food.defaultServingGrams));
  const [meal, setMeal] = useState<Meal>(sheet.meal);
  const id = useId();
  const conv = foodConverter(food.defaultServingGrams);
  const resolved = resolveDraft(amount, conv);
  const g = resolved?.base ?? 0;
  const valid =
    resolved !== null && Object.values(scaleNutrients(food.per100g, g)).every(Number.isFinite);
  const preview = scaleNutrients(food.per100g, valid ? g : 0);
  const measure = resolved?.measure;

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || deleted) return;
        const msg = `Added ${food.name} to ${MEAL_LABELS[meal]}`;
        void submit(
          (id, date) =>
            saved
              ? logSavedFood({
                  entryId: id,
                  foodId: food.id,
                  library: library ?? "manual",
                  date,
                  meal,
                  grams: g,
                  ...(measure ? { measure } : {}),
                })
              : addEntry({ id, date, meal, grams: g, food, ...(measure ? { measure } : {}) }),
          msg,
        );
      }}
      aria-busy={pending}
    >
      <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
        <ArrowLeft /> {food.source ? "Back to results" : "Back to search"}
      </Button>
      <QuantityField
        id={`${id}-g`}
        label="Amount"
        draft={amount}
        converter={conv}
        unitLabel={foodUnitLabel(food.defaultServingGrams)}
        error={valid ? null : "Enter a positive amount (at most 100000 in the chosen unit)."}
        basis={valid && amount.unit !== "g" ? gramsBasis(g) : null}
        onChange={(d) => {
          resetOp();
          setAmount(d);
        }}
      />
      <MealPicker
        value={meal}
        onChange={(m) => {
          resetOp();
          setMeal(m);
        }}
      />
      <div aria-live="polite">
        <p className="mb-2 text-sm font-medium text-muted-foreground">
          Nutrients for {valid ? fmtQuantity(g) : 0}g
        </p>
        <NutrientGrid n={preview} />
      </div>
      {food.source && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            {food.source.dataType} · values per 100 g · default portion{" "}
            {fmtG(food.defaultServingGrams)}
          </p>
          <UsdaAttribution fdcId={food.source.fdcId} />
        </div>
      )}
      {food.source && !saved && <SaveUsdaFood key={food.id} food={food} />}
      {deleted && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/60 px-3 py-2 text-sm text-destructive"
        >
          This saved food was deleted, so it can&apos;t be logged. Go back and pick another food.
        </p>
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
        <Button type="submit" className="flex-1" disabled={!valid || disabled || deleted}>
          {pending ? "Saving…" : "Add to diary"}
        </Button>
      </div>
    </form>
  );
}

function ManualEntry({ onBack }: { onBack: () => void }) {
  const { sheet, setSheetOpen, addEntry } = useGuest();
  const [saveToLibrary, setSaveToLibrary] = useState(false);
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
        const f: Food = { ...food, id: (foodId.current ??= crypto.randomUUID()) };
        const save = saveToLibrary;
        void submit(
          (id, date) => addEntry({ id, date, meal, grams, food: f }, { saveToLibrary: save }),
          save
            ? `Added ${f.name} to ${MEAL_LABELS[meal]} and saved to My foods`
            : `Added ${f.name} to ${MEAL_LABELS[meal]}`,
        );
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
      <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border px-3 py-2.5 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <input
          type="checkbox"
          checked={saveToLibrary}
          onChange={(e) => {
            resetOp();
            foodId.current = null;
            setSaveToLibrary(e.target.checked);
          }}
          className="h-4 w-4 accent-primary"
        />
        Save to My foods for reuse
      </label>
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

function ScanPlaceholder({
  onManual,
  onBack,
  onReview,
}: {
  onManual: () => void;
  onBack: () => void;
  onReview: () => void;
}) {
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
      <Button className="w-full" variant="outline" onClick={onReview}>
        Try offline ingredient review
      </Button>
      <p className="text-xs text-muted-foreground">
        Uses hand-authored synthetic predictions and local example foods. No camera, photos or model
        calls.
      </p>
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
