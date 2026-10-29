import { useRef, useState } from "react";
import { BookmarkPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Food } from "@/domain/types";
import { useGuest } from "@/state/guest-context";
import type { RecipeOperation } from "@/storage/db";
import { describeStorageError } from "@/storage/guest-repository";

/** Deliberate library action, independent of any recipe or diary submission. */
export function SaveUsdaFood({ food }: { food: Food }) {
  const guest = useGuest();
  const operation = useRef<RecipeOperation | null>(null);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const exists = guest.savedUsdaFoods.some((f) => f.id === food.id);
  const save = async () => {
    if (inFlight.current || exists || guest.status !== "ready") return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await guest.saveUsdaFood({
        food,
        operation: (operation.current ??= { id: crypto.randomUUID(), issuedAt: Date.now() }),
      });
      operation.current = null;
      setSaved(true);
    } catch (e) {
      setError(`Couldn't save to My foods. ${describeStorageError(e).message}`);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="secondary"
        disabled={pending || exists || guest.status !== "ready"}
        onClick={() => void save()}
      >
        <BookmarkPlus />{" "}
        {pending ? "Saving to My foods…" : exists ? "Already saved" : "Save to My foods"}
      </Button>
      {saved && exists && (
        <p role="status" className="text-sm text-muted-foreground">
          Saved to My foods.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
