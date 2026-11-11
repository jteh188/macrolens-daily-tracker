import type { ManagedImagesBinding } from "../src/gateway/managed-images.server";
import type { processImageFixture } from "../src/gateway/image-trial.server";
import type { runImageTrial } from "../src/gateway/image-trial-runner.server";
/** Compile-time compatibility only. No Images binding is configured or instantiated. */
type Compatible<T extends ManagedImagesBinding> = T;
export type ImageTrialPlatformContract = Compatible<ImagesBinding>;
export type ImageTrialProcessorContract = typeof processImageFixture;
export type ImageTrialRunnerContract = typeof runImageTrial;
