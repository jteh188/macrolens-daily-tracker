/** Explicit CLI only. Never imported by product routes. No network/model transport. */
import { createHash } from "node:crypto";
import { SYNTHETIC_EVALUATION } from "../data/synthetic-evaluation";
import { scoreSyntheticMeals } from "../domain/synthetic-evaluation";

process.stdout.write(
  JSON.stringify(
    {
      protocol: "synthetic-v1",
      fixtureSha256: createHash("sha256")
        .update(JSON.stringify(SYNTHETIC_EVALUATION))
        .digest("hex"),
      ...scoreSyntheticMeals(SYNTHETIC_EVALUATION),
    },
    null,
    2,
  ) + "\n",
);
