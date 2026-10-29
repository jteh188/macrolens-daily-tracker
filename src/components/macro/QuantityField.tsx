import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { switchUnit, typeQuantity, type Converter, type QuantityDraft } from "@/domain/units";

/**
 * Shared quantity + unit control. Unit changes re-derive the text from the unrounded canonical
 * anchor (no drift); an invalid/blank amount stays invalid. The unit picker is a plain select
 * (type="button"-free), so changing it never submits the surrounding form.
 */
export function QuantityField<U extends string>({
  id,
  label,
  draft,
  converter,
  unitLabel,
  error,
  basis,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  draft: QuantityDraft<U>;
  converter: Converter<U>;
  unitLabel: (u: U) => string;
  error?: string | null | undefined;
  /** Converted canonical basis, e.g. "= 56.7 g". */
  basis?: string | null | undefined;
  disabled?: boolean;
  onChange: (d: QuantityDraft<U>) => void;
}) {
  const errId = `${id}-err`;
  const basisId = `${id}-basis`;
  const describedBy = [error ? errId : null, basis ? basisId : null].filter(Boolean).join(" ");
  return (
    <div>
      <Label htmlFor={id} className="mb-1.5 block text-sm">
        {label}
      </Label>
      <div className="flex gap-2">
        <Input
          id={id}
          inputMode="decimal"
          type="number"
          min={0}
          step="any"
          value={draft.text}
          disabled={disabled}
          onChange={(e) => onChange(typeQuantity(draft, e.target.value))}
          className="h-11 min-w-0 flex-1"
          aria-invalid={!!error}
          aria-describedby={describedBy || undefined}
        />
        {converter.units.length === 1 && converter.units[0] === draft.unit ? (
          <span className="flex h-11 shrink-0 items-center px-1 text-sm text-muted-foreground">
            {unitLabel(draft.unit)}
          </span>
        ) : (
          <select
            aria-label={`${label} unit`}
            value={draft.unit}
            disabled={disabled}
            onChange={(e) => onChange(switchUnit(draft, e.target.value as U, converter))}
            className="h-11 max-w-[55%] shrink-0 rounded-md border border-input bg-background px-2 text-sm text-foreground"
          >
            {!converter.units.includes(draft.unit) && (
              <option value={draft.unit} disabled>
                {unitLabel(draft.unit)} (unavailable)
              </option>
            )}
            {converter.units.map((u) => (
              <option key={u} value={u}>
                {unitLabel(u)}
              </option>
            ))}
          </select>
        )}
      </div>
      {basis && !error && (
        <p id={basisId} className="mt-1 text-xs text-muted-foreground">
          {basis}
        </p>
      )}
      {error && (
        <p id={errId} className="mt-1 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
