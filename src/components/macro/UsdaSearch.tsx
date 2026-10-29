import { useId } from "react";
import { ArrowLeft, ExternalLink, PencilLine, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { USDA_DATA_TYPES } from "@/domain/types";
import { USDA_QUERY_MAX, usdaRecordUrl, type UsdaTypeFilter } from "@/domain/usda";
import type { UsdaSearchController } from "./use-usda-search";

export function UsdaAttribution({ fdcId }: { fdcId?: number | undefined }) {
  return (
    <p className="text-xs text-muted-foreground" data-testid="usda-attribution">
      Data: U.S. Department of Agriculture, Agricultural Research Service.{" "}
      <a
        href={fdcId ? usdaRecordUrl(fdcId) : "https://fdc.nal.usda.gov/"}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 hover:underline"
      >
        {fdcId ? `View USDA record ${fdcId}` : "FoodData Central"}
        <ExternalLink className="h-3 w-3" aria-hidden />
      </a>
    </p>
  );
}

function Problem({
  message,
  reference,
  children,
}: {
  message: string;
  reference?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      role="alert"
      className="rounded-2xl border border-destructive/60 p-4 text-sm text-destructive"
    >
      <p>{message}</p>
      {reference && (
        <p className="mt-2 text-xs text-muted-foreground">
          If this keeps happening, mention reference{" "}
          <code className="font-mono text-foreground">{reference}</code>. It contains no personal
          data.
        </p>
      )}
      {children && <div className="mt-3 flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function UsdaSearchPanel({
  ctl,
  onManual,
  embedded = false,
}: {
  ctl: UsdaSearchController;
  onManual: () => void;
  embedded?: boolean;
}) {
  const id = useId();
  const s = ctl.search;
  return (
    <div className="space-y-4">
      <div
        role="search"
        aria-label="USDA food search"
        className="space-y-3"
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
          e.preventDefault();
          void ctl.submit();
        }}
      >
        <div>
          <Label htmlFor={`${id}-q`} className="mb-1.5 block text-sm">
            Search USDA foods
          </Label>
          <Input
            id={`${id}-q`}
            value={ctl.query}
            onChange={(e) => ctl.setQuery(e.target.value)}
            maxLength={USDA_QUERY_MAX + 20}
            placeholder="e.g. cheddar cheese"
            className="h-11"
            autoComplete="off"
            aria-invalid={!!ctl.inputError}
            aria-describedby={ctl.inputError ? `${id}-qerr` : undefined}
          />
          {ctl.inputError && (
            <p id={`${id}-qerr`} className="mt-1 text-sm text-destructive">
              {ctl.inputError}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <div className="flex-1">
            <Label htmlFor={`${id}-t`} className="sr-only">
              USDA data type
            </Label>
            <select
              id={`${id}-t`}
              value={ctl.dataType}
              onChange={(e) => ctl.setDataType(e.target.value as UsdaTypeFilter)}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="all">All data types</option>
              {USDA_DATA_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" onClick={() => void ctl.submit()}>
            <Search /> Search
          </Button>
        </div>
      </div>

      {s.status === "idle" && (
        <p className="text-sm text-muted-foreground">
          Search the USDA FoodData Central database. Needs an internet connection; only your search
          words are sent.
        </p>
      )}
      {s.status === "loading" && (
        <p role="status" className="text-sm text-muted-foreground">
          Searching USDA…
        </p>
      )}
      {s.status === "error" && (
        <Problem message={s.message} reference={s.reference}>
          {s.kind !== "missing-key" && s.kind !== "key-rejected" && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => ctl.goToPage(s.page)}
            >
              Try again
            </Button>
          )}
          <Button type="button" size="sm" variant="secondary" onClick={onManual}>
            <PencilLine /> {embedded ? "My foods" : "Enter manually"}
          </Button>
        </Problem>
      )}
      {s.status === "done" && s.items.length === 0 && (
        <div
          className="rounded-2xl border border-dashed border-border p-6 text-center"
          role="status"
        >
          <p className="font-semibold">No USDA foods match “{s.query}”</p>
          <p className="mt-1 text-sm text-muted-foreground">Try other words or add it manually.</p>
          <Button type="button" className="mt-4" size="sm" onClick={onManual}>
            {embedded ? "My foods" : "Add manually"}
          </Button>
        </div>
      )}
      {s.status === "done" && s.items.length > 0 && (
        <>
          <ul
            className="divide-y divide-border overflow-hidden rounded-2xl border border-border"
            aria-label="USDA results"
          >
            {s.items.map((f) => (
              <li key={f.fdcId}>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void ctl.openDetail(f)}
                  className="block h-auto w-full whitespace-normal px-4 py-3 text-left"
                >
                  <span className="block font-semibold">{f.description}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {f.brand ? `${f.brand} · ` : ""}
                    {f.dataType}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
          <nav aria-label="USDA result pages" className="flex items-center justify-between gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={s.page <= 1}
              onClick={() => ctl.goToPage(s.page - 1)}
            >
              Previous
            </Button>
            <span className="tabular text-xs text-muted-foreground">
              Page {s.page} of {s.totalPages}
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={s.page >= s.totalPages}
              onClick={() => ctl.goToPage(s.page + 1)}
            >
              Next
            </Button>
          </nav>
        </>
      )}
      <UsdaAttribution />
    </div>
  );
}

/** Loading / error / incomplete states for a selected USDA result (complete foods render FoodDetail). */
export function UsdaDetailStatus({
  ctl,
  onManual,
}: {
  ctl: UsdaSearchController;
  onManual: () => void;
}) {
  const d = ctl.detail;
  if (d.status === "idle" || d.status === "ready") return null;
  return (
    <div className="space-y-4">
      <Button type="button" variant="ghost" size="sm" onClick={ctl.closeDetail} className="-ml-2">
        <ArrowLeft /> Back to results
      </Button>
      <p className="font-semibold">{d.item.description}</p>
      {d.status === "loading" && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading full USDA details…
        </p>
      )}
      {d.status === "error" && (
        <Problem message={d.message} reference={d.reference}>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void ctl.openDetail(d.item)}
          >
            Try again
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={onManual}>
            <PencilLine /> Enter manually
          </Button>
        </Problem>
      )}
      {d.status === "incomplete" && (
        <Problem message="This USDA record can't be logged automatically because calories, protein, carbs and fat per 100 g aren't all usable:">
          <ul className="w-full list-disc pl-5 text-foreground">
            {d.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <Button type="button" size="sm" onClick={onManual}>
            <PencilLine /> Enter manually instead
          </Button>
        </Problem>
      )}
      <UsdaAttribution fdcId={d.item.fdcId} />
    </div>
  );
}
