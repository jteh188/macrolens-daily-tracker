import { useId, useRef, useState } from "react";
import { format, parseISO } from "date-fns";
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
import { fmtKcal, scaleNutrients } from "@/domain/nutrition";
import { MEAL_LABELS, type Meal } from "@/domain/types";
import { useGuest } from "@/state/guest-context";
import type { DiaryEntryRecord, FoodEntryRecord } from "@/storage/db";
import { copyEntryRecord, describeStorageError, sameEntryRecord } from "@/storage/guest-repository";
import { EditRecipeEntryForm } from "./EditRecipeEntryForm";
import { MealPicker } from "./AddFoodSheet";
import { MacroInline, NutrientGrid } from "./MacroBits";
import { QuantityField } from "./QuantityField";
import {
  fmtQuantity,
  foodConverter,
  foodDraftFor,
  foodUnitLabel,
  gramsBasis,
  sameMeasure,
} from "@/domain/units";
import { validateEditDraft, type EditDraft } from "./edit-validation";

const copyRecord = (r: FoodEntryRecord): FoodEntryRecord => copyEntryRecord(r) as FoodEntryRecord;

const fmtDay = (d: string) => format(parseISO(d), "EEE d MMM yyyy");

/**
 * Edits one saved entry's grams, meal and date. The draft is local and never persisted;
 * Home/Diary totals change only after the repository commits.
 */
export function EditDiaryEntrySheet({
  entry,
  onClose,
  returnFocus,
}: {
  returnFocus?: () => void;
  /** Snapshot of the saved record when the edit opened; null when closed. */
  entry: DiaryEntryRecord | null;
  onClose: () => void;
}) {
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const close = () => {
    if (!pendingRef.current) onClose();
  };
  return (
    <Sheet open={!!entry} onOpenChange={(o) => !o && close()}>
      <SheetContent
        side="bottom"
        aria-busy={pending}
        onCloseAutoFocus={(e) => {
          if (!returnFocus) return;
          e.preventDefault();
          returnFocus();
        }}
        onEscapeKeyDown={(e) => pendingRef.current && e.preventDefault()}
        onPointerDownOutside={(e) => pendingRef.current && e.preventDefault()}
        onInteractOutside={(e) => pendingRef.current && e.preventDefault()}
        className="mx-auto flex max-h-[92vh] w-full max-w-xl flex-col gap-0 rounded-t-3xl border-border bg-popover p-0 sm:bottom-6 sm:rounded-3xl sm:border [&>button:last-child]:disabled:opacity-40"
      >
        {entry?.kind === "recipe" ? (
          <EditRecipeEntryForm
            key={`${entry.id}-${entry.createdAt}`}
            initial={entry}
            pendingRef={pendingRef}
            setPending={setPending}
            onClose={close}
            onDone={onClose}
          />
        ) : (
          entry && (
            <EditForm
              key={`${entry.id}-${entry.createdAt}`}
              initial={entry}
              pendingRef={pendingRef}
              setPending={setPending}
              onClose={close}
              onDone={onClose}
            />
          )
        )}
      </SheetContent>
    </Sheet>
  );
}

function EditForm({
  initial,
  pendingRef,
  setPending: setOuterPending,
  onClose,
  onDone,
}: {
  initial: FoodEntryRecord;
  pendingRef: React.MutableRefObject<boolean>;
  setPending: (p: boolean) => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const { entries, status, updateEntry } = useGuest();
  const [expected, setExpected] = useState(() => copyRecord(initial));
  const [draft, setDraft] = useState<EditDraft>({
    amount: foodDraftFor(initial.grams, initial.food.defaultServingGrams, initial.measure),
    meal: initial.meal,
    date: initial.date,
  });
  const [pending, setPendingState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const setPending = (p: boolean) => {
    pendingRef.current = p;
    setPendingState(p);
    setOuterPending(p);
  };

  const live = status === "ready" ? entries.find((e) => e.id === expected.id) : undefined;
  const gone = status === "ready" && !live;
  const changedElsewhere = !!live && !sameEntryRecord(live, expected) && !pending;

  const { errors, changes } = validateEditDraft(draft, expected.food.defaultServingGrams, {
    omitDefaultMeasure: expected.measure === undefined,
  });
  // A unit-only change (same grams, different entered unit) is a real edit.
  const unchanged =
    !!changes &&
    changes.grams === expected.grams &&
    sameMeasure(changes.measure, expected.measure) &&
    changes.meal === expected.meal &&
    changes.date === expected.date;
  const canSave =
    !!changes && !unchanged && !pending && !gone && !changedElsewhere && status === "ready";
  const food = expected.food;
  const preview = scaleNutrients(food.per100g, changes ? changes.grams : 0);

  const edit = (patch: Partial<EditDraft>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  const reload = () => {
    if (!live || live.kind === "recipe") return;
    setExpected(copyRecord(live));
    setDraft({
      amount: foodDraftFor(live.grams, live.food.defaultServingGrams, live.measure),
      meal: live.meal,
      date: live.date,
    });
    setError(null);
  };

  const save = async () => {
    if (pendingRef.current || !canSave || !changes) return;
    setPending(true);
    setError(null);
    try {
      await updateEntry({ id: expected.id, expected, changes });
      pendingRef.current = false;
      toast.success(`Saved ${food.name} in ${MEAL_LABELS[changes.meal]} · ${fmtDay(changes.date)}`);
      setOuterPending(false);
      onDone();
    } catch (e) {
      setError(`Couldn't save changes. ${describeStorageError(e).message}`);
      setPending(false);
    }
  };

  return (
    <>
      <SheetHeader className="border-b border-border px-5 pb-4 pt-5 text-left">
        <SheetTitle className="font-display text-xl">Edit {food.name}</SheetTitle>
        <SheetDescription className="text-xs">
          Change the amount, meal or date. The food itself can't be changed here.
        </SheetDescription>
      </SheetHeader>
      <form
        className="flex-1 space-y-5 overflow-y-auto px-5 py-4"
        aria-busy={pending}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <section
          aria-label="Saved food"
          className="rounded-2xl border border-border bg-card px-4 py-3"
        >
          <p className="font-semibold" data-testid="edit-food-name">
            {food.name}
            {food.brand && (
              <span className="ml-2 text-xs font-medium text-muted-foreground">{food.brand}</span>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            Per 100g: {fmtKcal(food.per100g.kcal)} kcal · default portion{" "}
            {fmtQuantity(food.defaultServingGrams)}g
          </p>
          <MacroInline n={food.per100g} />
        </section>

        {gone && (
          <p
            role="alert"
            className="rounded-xl border border-destructive/60 px-3 py-2 text-sm text-destructive"
          >
            This entry is no longer available.
          </p>
        )}
        {changedElsewhere && (
          <div
            role="alert"
            className="space-y-2 rounded-xl border border-primary/60 px-3 py-2 text-sm"
          >
            <p>This entry changed in another tab.</p>
            <Button type="button" size="sm" variant="secondary" onClick={reload}>
              Reload saved entry
            </Button>
          </div>
        )}

        <fieldset disabled={pending || gone} className="space-y-5">
          <QuantityField
            id={`${id}-g`}
            label="Amount"
            draft={draft.amount}
            converter={foodConverter(food.defaultServingGrams)}
            unitLabel={foodUnitLabel(food.defaultServingGrams)}
            error={errors.grams}
            basis={changes && draft.amount.unit !== "g" ? gramsBasis(changes.grams) : null}
            onChange={(amount) => edit({ amount })}
          />
          <MealPicker name={`${id}-meal`} value={draft.meal} onChange={(meal) => edit({ meal })} />
          <div>
            <Label htmlFor={`${id}-d`} className="mb-1.5 block text-sm">
              Date
            </Label>
            <Input
              id={`${id}-d`}
              type="date"
              required
              value={draft.date}
              onChange={(e) => edit({ date: e.target.value })}
              className="h-11"
              aria-invalid={!!errors.date}
              aria-describedby={errors.date ? `${id}-d-err` : undefined}
            />
            {errors.date && (
              <p id={`${id}-d-err`} className="mt-1 text-sm text-destructive">
                {errors.date}
              </p>
            )}
          </div>
        </fieldset>

        <div aria-live="polite">
          <p className="mb-2 text-sm font-medium text-muted-foreground">
            Preview for {changes ? fmtQuantity(changes.grams) : 0}g
          </p>
          <NutrientGrid n={preview} />
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-destructive/60 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            className="flex-1"
            disabled={pending}
            onClick={onClose}
          >
            {gone ? "Close" : "Cancel"}
          </Button>
          {!gone && (
            <Button type="submit" className="flex-1" disabled={!canSave}>
              {pending ? "Saving…" : "Save changes"}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
