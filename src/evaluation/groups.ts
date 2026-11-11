import type { EvaluationMeal } from "./contracts";
/** Connected components, not individual rows: recipe/batch/session/near-duplicate linkage is transitive. */
export function mealClusters(meals: EvaluationMeal[]): string[][] {
  const sorted = [...meals].sort((a, b) => a.id.localeCompare(b.id));
  const remaining = new Set(sorted.map((m) => m.id)),
    keys = new Map(
      sorted.map((m) => [
        m.id,
        new Set([
          ...Object.entries(m.groups).map(([k, v]) => `${k}:${v}`),
          ...(m.asset.sha256 ? [`sha:${m.asset.sha256}`] : []),
        ]),
      ]),
    );
  const clusters: string[][] = [];
  while (remaining.size) {
    const start = [...remaining][0];
    if (start === undefined) break;
    const cluster = [start];
    remaining.delete(start);
    const linked = new Set(keys.get(start));
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of remaining) {
        const k = keys.get(id);
        if (k && [...k].some((x) => linked.has(x))) {
          remaining.delete(id);
          cluster.push(id);
          for (const value of k) linked.add(value);
          changed = true;
        }
      }
    }
    clusters.push(cluster.sort());
  }
  return clusters;
}
