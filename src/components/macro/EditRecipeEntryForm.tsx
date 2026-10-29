import { useId, useState } from "react";
import { format, parseISO } from "date-fns";
import { toast } from "sonner";
import { SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { recipeEntryNutrients, recipePerServing, ZERO } from "@/domain/nutrition";
import {
  servingsLabel,
  snapshotConverter,
  validateRecipeLogDraft,
  type RecipeLogDraft,
} from "@/domain/recipe-entry";
import { fmtQuantity, measureText, recipeDraftFor, sameMeasure } from "@/domain/units";
import { MEAL_LABELS } from "@/domain/types";
import { useGuest } from "@/state/guest-context";
import type { RecipeEntryRecord } from "@/storage/db";
import { copyEntryRecord, describeStorageError, sameEntryRecord } from "@/storage/guest-repository";
import { MacroInline, NutrientGrid } from "./MacroBits";
import { RecipeLogFields } from "./RecipeLogFields";

const copy = (r: RecipeEntryRecord) => copyEntryRecord(r) as RecipeEntryRecord;
const fmtDay = (d: string) => format(parseISO(d), "EEE d MMM yyyy");

/** Edits servings/meal/date of a recipe entry. The frozen recipe snapshot is read-only. */
export function EditRecipeEntryForm({
  initial,
  pendingRef,
  setPending: setOuterPending,
  onClose,
  onDone,
}: {
  initial: RecipeEntryRecord;
  pendingRef: React.MutableRefObject<boolean>;
  setPending: (p: boolean) => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const { entries, status, updateEntry } = useGuest();
  const [expected, setExpected] = useState(() => copy(initial));
  const [draft, setDraft] = useState<RecipeLogDraft>({
    amount: recipeDraftFor(initial.servings, snapshotConverter(initial.recipe), initial.measure),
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
  const snap = expected.recipe;
  // Units/factors come only from the logged snapshot, never the current source recipe.
  const { errors, changes } = validateRecipeLogDraft(draft, snap, {
    omitDefaultMeasure: expected.measure === undefined,
  });
  const unchanged =
    !!changes &&
    changes.servings === expected.servings &&
    sameMeasure(changes.measure, expected.measure) &&
    changes.meal === expected.meal &&
    changes.date === expected.date;
  const canSave =
    !!changes && !unchanged && !pending && !gone && !changedElsewhere && status === "ready";
  const preview = changes
    ? recipeEntryNutrients({ recipe: snap, servings: changes.servings })
    : ZERO;

  const reload = () => {
    if (!live || live.kind !== "recipe") return;
    setExpected(copy(live));
    setDraft({
      amount: recipeDraftFor(live.servings, snapshotConverter(live.recipe), live.measure),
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
      toast.success(`Saved ${snap.name} in ${MEAL_LABELS[changes.meal]} · ${fmtDay(changes.date)}`);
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
        <SheetTitle className="font-display text-xl">Edit {snap.name}</SheetTitle>
        <SheetDescription className="text-xs">
          Change servings, meal or date. The recipe as logged can't be changed here.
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
          aria-label="Logged recipe"
          className="rounded-2xl border border-border bg-card px-4 py-3"
        >
          <p className="font-semibold" data-testid="edit-recipe-name">
            {snap.name}
            <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
              recipe
            </span>
          </p>
          <p className="text-xs text-muted-foreground">
            As logged: makes {servingsLabel(snap.servings)} · {snap.ingredients.length} ingredients
            {snap.cookedWeightGrams !== undefined
              ? ` · final cooked weight ${fmtQuantity(snap.cookedWeightGrams)} g`
              : ""}
            {snap.source === "example" ? " · example recipe" : ""}
          </p>
          <MacroInline n={recipePerServing(snap) ?? ZERO} />
          <p className="text-xs text-muted-foreground">per serving</p>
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
        <RecipeLogFields
          idBase={id}
          draft={draft}
          snapshot={snap}
          errors={errors}
          disabled={pending || gone}
          onChange={(patch) => {
            setError(null);
            setDraft((d) => ({ ...d, ...patch }));
          }}
        />
        <div aria-live="polite">
          <p className="mb-2 text-sm font-medium text-muted-foreground">
            Preview for{" "}
            {changes
              ? changes.measure && changes.measure.unit !== "serving"
                ? `${measureText(changes.measure)} (${servingsLabel(+fmtQuantity(changes.servings))})`
                : servingsLabel(+fmtQuantity(changes.servings))
              : "0 servings"}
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
