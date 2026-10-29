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
import { recipeEntryNutrients, recipePerServing, ZERO } from "@/domain/nutrition";
import {
  servingsLabel,
  snapshotConverter,
  snapshotFromExample,
  snapshotFromSaved,
  validateRecipeLogDraft,
  type RecipeLogDraft,
} from "@/domain/recipe-entry";
import { MEAL_LABELS, type Recipe, type SavedRecipeRecord } from "@/domain/types";
import { useGuest } from "@/state/guest-context";
import type { RecipeOperation } from "@/storage/db";
import { describeStorageError } from "@/storage/guest-repository";
import { fmtQuantity, measureText, rebaseRecipeDraft, recipeDraftFor } from "@/domain/units";
import { MacroInline, NutrientGrid } from "./MacroBits";
import { RecipeLogFields } from "./RecipeLogFields";
import type { LogRecipeTarget } from "./log-recipe-target";

const fmtDay = (d: string) => format(parseISO(d), "EEE d MMM yyyy");
const amountText = (c: { servings: number; measure?: { quantity: number; unit: string } }) => {
  const s = servingsLabel(+fmtQuantity(c.servings));
  return c.measure && c.measure.unit !== "serving" ? `${measureText(c.measure)} (${s})` : s;
};

/** Log servings of a personal or example recipe. Nothing is written until "Add to diary". */
export function LogRecipeSheet({
  target,
  onClose,
}: {
  target: LogRecipeTarget | null;
  onClose: () => void;
}) {
  const pendingRef = useRef(false);
  const close = () => {
    if (!pendingRef.current) onClose();
  };
  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && close()}>
      <SheetContent
        side="bottom"
        onEscapeKeyDown={(e) => pendingRef.current && e.preventDefault()}
        onPointerDownOutside={(e) => pendingRef.current && e.preventDefault()}
        onInteractOutside={(e) => pendingRef.current && e.preventDefault()}
        className="mx-auto flex max-h-[92vh] w-full max-w-xl flex-col gap-0 rounded-t-3xl border-border bg-popover p-0 sm:bottom-6 sm:rounded-3xl sm:border"
      >
        {target && (
          <LogForm
            key={`${target.source}-${target.recipe.id}`}
            target={target}
            pendingRef={pendingRef}
            onClose={close}
            onDone={onClose}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

const snapshotOf = (t: LogRecipeTarget) =>
  t.source === "personal"
    ? snapshotFromSaved(t.recipe as SavedRecipeRecord)
    : snapshotFromExample(t.recipe as Recipe);

function LogForm({
  target,
  pendingRef,
  onClose,
  onDone,
}: {
  target: LogRecipeTarget;
  pendingRef: React.MutableRefObject<boolean>;
  onClose: () => void;
  onDone: () => void;
}) {
  const guest = useGuest();
  const [expected, setExpected] = useState(() => snapshotOf(target));
  // Destination captured when the sheet opens.
  const [draft, setDraft] = useState<RecipeLogDraft>(() => ({
    amount: recipeDraftFor(1, snapshotConverter(snapshotOf(target))),
    meal: guest.sheet.meal,
    date: guest.today ?? "",
  }));
  const [pending, setPendingState] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const op = useRef<RecipeOperation | null>(null);
  const id = useId();
  const setPending = (p: boolean) => {
    pendingRef.current = p;
    setPendingState(p);
  };
  const ready = guest.status === "ready";
  const live =
    target.source === "personal" && ready
      ? guest.recipes.find((r) => r.id === expected.recipeId)
      : undefined;
  const gone = target.source === "personal" && ready && !live;
  const changed = !!live && live.revision !== expected.revision && !pending;
  const { errors, changes } = validateRecipeLogDraft(draft, expected);
  const canLog = !!changes && ready && !pending && !gone && !changed;
  const preview = changes
    ? recipeEntryNutrients({ recipe: expected, servings: changes.servings })
    : ZERO;

  const reload = () => {
    if (!live) return;
    setExpected(snapshotFromSaved(live));
    // Keep the typed amount/unit and destination; it is re-validated against the new basis
    // (a mass amount needs the new snapshot's own cooked weight — never guessed).
    setDraft((d) => ({ ...d, amount: rebaseRecipeDraft(d.amount) }));
    op.current = null;
    setError(null);
  };
  const submit = async () => {
    if (pendingRef.current || !canLog || !changes) return;
    setPending(true);
    setError(null);
    const operation = (op.current ??= { id: crypto.randomUUID(), issuedAt: Date.now() });
    try {
      await guest.logRecipe(
        expected.source === "personal"
          ? {
              source: "personal",
              recipeId: expected.recipeId,
              expectedRevision: expected.revision as number,
              operation,
              ...changes,
            }
          : { source: "example", recipeId: expected.recipeId, operation, ...changes },
      );
      pendingRef.current = false;
      toast.success(
        `Logged ${amountText(changes)} of ${expected.name} to ${MEAL_LABELS[changes.meal]} · ${fmtDay(changes.date)}`,
      );
      onDone();
    } catch (e) {
      setError(`Couldn't add to diary. ${describeStorageError(e).message}`);
      setPending(false);
    }
  };

  return (
    <>
      <SheetHeader className="border-b border-border px-5 pb-4 pt-5 text-left">
        <SheetTitle className="font-display text-xl">Add {expected.name} to diary</SheetTitle>
        <SheetDescription className="text-xs">
          Log servings eaten, or weight when the recipe has a final cooked weight. The recipe as it
          is now is saved with the entry.
        </SheetDescription>
      </SheetHeader>
      <form
        className="flex-1 space-y-5 overflow-y-auto px-5 py-4"
        aria-busy={pending}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <section aria-label="Recipe" className="rounded-2xl border border-border bg-card px-4 py-3">
          <p className="font-semibold">{expected.name}</p>
          <p className="text-xs text-muted-foreground">
            Makes {servingsLabel(expected.servings)} · per serving
          </p>
          <MacroInline n={recipePerServing(expected) ?? ZERO} />
        </section>
        {gone && (
          <p
            role="alert"
            className="rounded-xl border border-destructive/60 px-3 py-2 text-sm text-destructive"
          >
            This recipe is no longer available, so it can't be logged.
          </p>
        )}
        {changed && (
          <div
            role="alert"
            className="space-y-2 rounded-xl border border-primary/60 px-3 py-2 text-sm"
          >
            <p>This recipe changed in another tab. Review the current recipe before logging.</p>
            <Button type="button" size="sm" variant="secondary" onClick={reload}>
              Reload current recipe
            </Button>
          </div>
        )}
        <RecipeLogFields
          idBase={id}
          draft={draft}
          snapshot={expected}
          errors={errors}
          disabled={pending || gone}
          onChange={(patch) => {
            op.current = null;
            setError(null);
            setDraft((d) => ({ ...d, ...patch }));
          }}
        />
        <div aria-live="polite">
          <p
            className="mb-2 text-sm font-medium text-muted-foreground"
            data-testid="log-destination"
          >
            {changes
              ? `Adds ${amountText(changes)} to ${MEAL_LABELS[changes.meal]} on ${fmtDay(changes.date)}`
              : "Fix the highlighted fields to see the preview."}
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
            <Button type="submit" className="flex-1" disabled={!canLog}>
              {pending ? "Adding…" : "Add to diary"}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
