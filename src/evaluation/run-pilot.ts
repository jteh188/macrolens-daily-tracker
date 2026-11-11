import { syntheticPilotPacket, rehearseSyntheticPilot } from "./pilot-sample";
import { freezePilot, inspectPilot } from "./pilot";
import { readEvaluationJson } from "./records";
try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--template")
    console.log(JSON.stringify(syntheticPilotPacket(), null, 2));
  else if (args.length === 4 && args[0] === "--check" && args[2] === "--at" && args[1] && args[3]) {
    const checked = inspectPilot(readEvaluationJson(args[1]), args[3]);
    console.log(
      JSON.stringify(
        {
          notice: checked.notice,
          ready: checked.ready,
          collectionAuthorized: false,
          issues: checked.issues,
          freeze: checked.ready ? freezePilot(checked.packet, args[3]) : null,
        },
        null,
        2,
      ),
    );
    if (!checked.ready) process.exitCode = 1;
  } else if (args.length === 0) {
    console.log(JSON.stringify(await rehearseSyntheticPilot(), null, 2));
  } else throw Error();
} catch {
  console.error("pilot-preparation-failed");
  process.exitCode = 1;
}
