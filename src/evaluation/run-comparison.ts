import { compareEvaluations } from "./comparison";
import { evaluateDataset } from "./runner";
import { readEvaluationJson, parseRecordedAdapter } from "./records";
import { syntheticDataset, syntheticAdapter } from "./fixtures";
// Offline replay only; no model transport, weights, image files or credentials.
try {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    const left = await evaluateDataset(syntheticDataset, syntheticAdapter("reference")),
      right = await evaluateDataset(syntheticDataset, syntheticAdapter("stress"));
    console.log(JSON.stringify(compareEvaluations(syntheticDataset, left, right), null, 2));
  } else if (
    args.length === 8 &&
    args[0] === "--dataset" &&
    args[2] === "--left" &&
    args[4] === "--right" &&
    args[6] === "--at" &&
    args[1] &&
    args[3] &&
    args[5] &&
    args[7]
  ) {
    const dataset = readEvaluationJson(args[1]);
    const left = await evaluateDataset(dataset, parseRecordedAdapter(readEvaluationJson(args[3])), {
        recordedAt: args[7],
      }),
      right = await evaluateDataset(dataset, parseRecordedAdapter(readEvaluationJson(args[5])), {
        recordedAt: args[7],
      });
    console.log(JSON.stringify(compareEvaluations(dataset, left, right), null, 2));
  } else throw Error();
} catch {
  console.error("paired-evaluation-failed");
  process.exitCode = 1;
}
