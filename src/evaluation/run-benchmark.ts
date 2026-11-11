import { syntheticAdapter, syntheticDataset } from "./fixtures";
import { evaluateDataset } from "./runner";
import { readEvaluationJson, parseRecordedAdapter } from "./records";
// No endpoints, credentials, image loading, retries or provider activation options.
const args = process.argv.slice(2);
try {
  if (args.length === 0) {
    const results = [];
    for (const variant of ["reference", "stress"] as const)
      results.push(await evaluateDataset(syntheticDataset, syntheticAdapter(variant)));
    console.log(
      JSON.stringify({ notice: "SYNTHETIC ONLY — NOT REAL MODEL ACCURACY", results }, null, 2),
    );
  } else if (
    args.length === 6 &&
    args[0] === "--dataset" &&
    args[2] === "--records" &&
    args[4] === "--recorded-at" &&
    args[1] &&
    args[3] &&
    args[5]
  ) {
    console.log(
      JSON.stringify(
        await evaluateDataset(
          readEvaluationJson(args[1]),
          parseRecordedAdapter(readEvaluationJson(args[3])),
          { recordedAt: args[5] },
        ),
        null,
        2,
      ),
    );
  } else throw new Error();
} catch {
  console.error("evaluation-input-or-run-failed");
  process.exitCode = 1;
}
