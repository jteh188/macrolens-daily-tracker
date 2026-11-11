export const repository: string;
export function checkTools(): void;
export function tooling(name: "esbuild"): {
  build(options: {
    stdin: { contents: string; resolveDir: string };
    bundle: true;
    platform: "node";
    format: "esm";
    write: false;
  }): Promise<{ outputFiles: [{ text: string }, ...{ text: string }[]] }>;
};
