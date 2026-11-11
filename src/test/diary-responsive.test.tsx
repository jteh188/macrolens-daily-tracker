// @vitest-environment node
import ts from "typescript";
import { IngredientReview } from "@/components/macro/IngredientReview";
import { FOODS } from "@/data/fixtures";
import { SYNTHETIC_SCAN } from "@/data/synthetic-scan";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import type { ReactNode } from "react";
import { createServer, type Server } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GuestContext, type GuestState } from "@/state/guest-context";
import { AppShell } from "@/components/macro/AppShell";
import { Route } from "@/routes/diary";

// Keep actual page/shell layout; only navigation is inert in this server-rendered fixture.
vi.mock("@tanstack/react-router", async (original) => {
  const router = await original<typeof import("@tanstack/react-router")>();
  const { createElement } = await import("react");
  return {
    ...router,
    Link: ({
      to,
      children,
      activeOptions: _active,
      ...props
    }: {
      to: string;
      children?: ReactNode;
      activeOptions?: unknown;
    }) => createElement("a", { ...props, href: to }, children),
  };
});

const notUsed = (): never => {
  throw new Error("Layout fixtures never invoke guest mutations");
};
const oats = {
  id: "oats",
  name: "Rolled oats",
  defaultServingGrams: 40,
  per100g: { kcal: 379, protein: 13.2, carbs: 67.7, fat: 6.5 },
};
const food = {
  id: "bar",
  name: "Integration bar",
  isCustom: true,
  defaultServingGrams: 50,
  per100g: { kcal: 380, protein: 13, carbs: 60, fat: 7 },
};
const usda = {
  id: "usda:170899",
  name: "USDA fixture oats",
  defaultServingGrams: 100,
  per100g: { kcal: 389, protein: 16.9, carbs: 66.3, fat: 6.9 },
  source: {
    provider: "usda" as const,
    fdcId: 170899,
    dataType: "SR Legacy" as const,
    retrievedAt: 1,
  },
};
const recipe = {
  source: "example" as const,
  recipeId: "layout-recipe",
  revision: null,
  name: "Integration oats",
  servings: 4,
  cookedWeightGrams: 600,
  ingredients: [{ food: oats, grams: 60 }],
};
const state: GuestState = {
  status: "ready",
  error: null,
  notice: null,
  today: "2026-11-07",
  selectedDate: "2026-11-07",
  goals: { kcal: 2150, protein: 150, carbs: 240, fat: 70 },
  customFoods: [],
  savedUsdaFoods: [],
  recipes: [],
  sheet: { open: false, mode: "search", meal: "breakfast", date: null },
  saveUsdaFood: notUsed,
  deleteUsdaFood: notUsed,
  saveRecipe: notUsed,
  deleteRecipe: notUsed,
  addEntry: notUsed,
  addIngredientEntries: notUsed,
  logSavedFood: notUsed,
  logRecipe: notUsed,
  removeCustomFood: notUsed,
  removeEntry: notUsed,
  updateEntry: notUsed,
  saveGoals: notUsed,
  clearGuestData: notUsed,
  retry: notUsed,
  openAdd: notUsed,
  setSheetOpen: notUsed,
  setSheetMode: notUsed,
  setSelectedDate: notUsed,
  entries: [
    {
      id: "lunch",
      date: "2026-11-07",
      meal: "lunch",
      food,
      grams: 56.69904625,
      measure: { quantity: 2, unit: "oz" },
      createdAt: 1,
    },
    {
      id: "historical",
      kind: "recipe",
      date: "2026-11-07",
      meal: "breakfast",
      servings: 0.5,
      measure: { quantity: 75, unit: "g" },
      createdAt: 1,
      recipe,
    },
    { id: "usda", date: "2026-11-07", meal: "breakfast", food: usda, grams: 100, createdAt: 1 },
    {
      id: "portion",
      date: "2026-11-07",
      meal: "breakfast",
      food: usda,
      grams: 150,
      measure: { quantity: 1.5, unit: "portion" },
      createdAt: 1,
    },
    {
      id: "revised",
      kind: "recipe",
      date: "2026-11-07",
      meal: "breakfast",
      servings: 0.5,
      measure: { quantity: 0.5, unit: "serving" },
      createdAt: 1,
      recipe: { ...recipe, name: "Integration oats revised" },
    },
  ],
};
interface LayoutResult {
  viewportWidth: number;
  clientWidth: number;
  scrollWidth: number;
  mealCount: number;
  addCount: number;
  editCount: number;
  removeCount: number;
  breakfast: string;
  clipped: string[];
}
interface Evaluation {
  exceptionDetails?: unknown;
  result: { value: LayoutResult };
}

const publicDir = path.resolve(".output/public");
let server: Server, chrome: ChildProcess, socket: WebSocket, profile: string, origin: string;
let sequence = 0;
const pending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: unknown) => void }
>();
const events = new Map<string, () => void>();
function call<T = unknown>(method: string, params: object = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve: (value) => resolve(value as T), reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

beforeAll(async () => {
  const Diary = Route.options.component;
  if (!Diary) throw new Error("Diary route component missing");
  const styles = readdirSync(path.join(publicDir, "assets")).filter((f) => f.endsWith(".css"));
  if (!styles.length)
    throw new Error("Build production CSS before responsive tests: bun run build");
  const html = (longNames: boolean) =>
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles.map((f) => `<link rel="stylesheet" href="/assets/${f}">`).join("")}</head><body>${renderToString(
      <GuestContext.Provider
        value={
          longNames
            ? {
                ...state,
                entries: state.entries.map((e) =>
                  e.kind === "recipe"
                    ? {
                        ...e,
                        recipe: { ...e.recipe, name: "Saved recipe with a long descriptive name" },
                      }
                    : {
                        ...e,
                        food: { ...e.food, name: "Breakfast bowl with oats, yogurt and fruit" },
                      },
                ),
              }
            : state
        }
      >
        <AppShell>
          <Diary />
        </AppShell>
      </GuestContext.Provider>,
    )}</body></html>`;
  server = createServer((req, res) => {
    if (req.url === "/privacy.js") {
      res.setHeader("Content-Type", "application/javascript");
      res.end(
        ts.transpileModule(readFileSync("src/lib/image-privacy.ts", "utf8"), {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).outputText,
      );
      return;
    }
    if (req.url === "/synthetic.png") {
      res.setHeader("Content-Type", "image/png");
      res.end(readFileSync("src/test/fixtures/images/synthetic-metadata.png"));
      return;
    }
    if (req.url?.startsWith("/review")) {
      const long = req.url.includes("long");
      const foods = FOODS.map((f) => ({
        ...f,
        name: long
          ? `${f.name} with an unusually long descriptive ingredient name for narrow screens`
          : f.name,
      }));
      const proposal = {
        ...SYNTHETIC_SCAN,
        ingredients: SYNTHETIC_SCAN.ingredients.map((r) => ({
          ...r,
          label:
            foods.find((f) => f.id === (r.id === "chicken" ? "chicken-breast" : r.id))?.name ??
            r.label,
        })),
      };
      const review = renderToString(
        <main className="mx-auto w-full max-w-xl px-5 py-4">
          <IngredientReview
            proposal={proposal}
            foods={foods}
            date="2026-11-07"
            initialMeal="lunch"
            onSave={async () => {}}
            onSaved={() => {}}
            onCancel={() => {}}
          />
        </main>,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(
        `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles.map((f) => `<link rel="stylesheet" href="/assets/${f}">`).join("")}</head><body>${review}</body></html>`,
      );
      return;
    }
    if (req.url?.startsWith("/assets/") && path.basename(req.url) === req.url.slice(8)) {
      const file = path.join(publicDir, "assets", path.basename(req.url));
      if (existsSync(file)) {
        res.setHeader("Content-Type", "text/css");
        res.end(readFileSync(file));
        return;
      }
    }
    res.setHeader("Content-Type", "text/html");
    res.end(html(req.url?.includes("names=long") ?? false));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  origin = `http://127.0.0.1:${address.port}`;
  profile = mkdtempSync(path.join(os.tmpdir(), "macrolens-layout-"));
  const binary =
    process.env["CHROME_BIN"] ??
    (process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "/usr/bin/google-chrome");
  let launchError: Error | undefined;
  chrome = spawn(
    binary,
    [
      "--headless=new",
      "--disable-gpu",
      "--disable-background-networking",
      "--disable-extensions",
      "--no-first-run",
      "--no-default-browser-check",
      "--no-sandbox",
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  chrome.on("error", (e) => {
    launchError = e;
  });
  const activePort = path.join(profile, "DevToolsActivePort");
  const deadline = Date.now() + 10000;
  while (!existsSync(activePort)) {
    if (launchError)
      throw new Error(`Set CHROME_BIN to a working Chrome binary: ${launchError.message}`);
    if (Date.now() > deadline)
      throw new Error("Headless Chrome startup timed out; check CHROME_BIN");
    await new Promise((r) => setTimeout(r, 25));
  }
  const port = readFileSync(activePort, "utf8").split("\n")[0];
  const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const page = pages.find((p) => p.type === "page");
  if (!page) throw new Error("No isolated test page");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = reject;
  });
  socket.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p?.reject(m.error);
      else p?.resolve(m.result);
    } else {
      events.get(m.method)?.();
    }
  };
  await call("Page.enable");
}, 20000);

afterAll(async () => {
  if (chrome && chrome.exitCode === null) {
    const exited = new Promise((r) => chrome.once("exit", r));
    // Graceful shutdown lets Chrome finish profile writes before removing the fixture.
    if (socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify({ id: ++sequence, method: "Browser.close" }));
    else chrome.kill();
    await exited;
  }
  socket?.close();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("production diary layout", () => {
  it.each(
    [320, 360, 375, 390, 414, 430, 768, 1024, 1280].flatMap((width) =>
      ["short", "long"].map((names) => ({ width, names })),
    ),
  )(
    "fits $width px with $names names without clipping totals or controls",
    async ({ width, names }) => {
      await call("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: width < 768,
      });
      const loaded = new Promise<void>((resolve) => events.set("Page.loadEventFired", resolve));
      await call("Page.navigate", { url: `${origin}/?width=${width}&names=${names}` });
      await loaded;
      const evaluation = await call<Evaluation>("Runtime.evaluate", {
        expression: `(async()=>{await document.fonts.ready; const meals=[...document.querySelectorAll('section[aria-labelledby^="meal-"]')];return {viewportWidth:window.innerWidth,clientWidth:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth, mealCount:meals.length, addCount:document.querySelectorAll('button[aria-label^="Add food to "]').length, editCount:document.querySelectorAll('button[aria-label^="Edit "]').length, removeCount:document.querySelectorAll('button[aria-label^="Remove "]').length, breakfast:document.getElementById('meal-breakfast').parentElement.parentElement.innerText, clipped:meals.flatMap(s=>[s,s.querySelector('header'),...s.querySelectorAll('button')].filter(Boolean)).filter(e=>{const r=e.getBoundingClientRect();return r.left<0||r.right>document.documentElement.clientWidth+.5||r.width<=0||r.height<=0}).map(e=>e.outerHTML.slice(0,200))};})()`,
        awaitPromise: true,
        returnByValue: true,
      });
      expect(evaluation.exceptionDetails).toBeUndefined();
      const result = evaluation.result.value;
      const artifacts = process.env["MACROLENS_LAYOUT_ARTIFACTS"];
      if (artifacts) {
        writeFileSync(
          path.join(artifacts, `layout-${width}-${names}.json`),
          JSON.stringify(result, null, 2),
        );
        if (width === 390) {
          const shot = await call<{ data: string }>("Page.captureScreenshot", { format: "png" });
          writeFileSync(
            path.join(artifacts, `diary-390-${names}.png`),
            Buffer.from(shot.data, "base64"),
          );
        }
      }
      expect(result.mealCount).toBe(4);
      expect(result.addCount).toBe(4);
      expect(result.editCount).toBe(5);
      expect(result.removeCount).toBe(5);
      for (const text of ["44.2g", "175.9g", "18.2g", "1029"])
        expect(result.breakfast).toContain(text);
      expect(result.viewportWidth).toBe(width);
      // Desktop scrollbars consume layout width on Linux; content must fit that usable area.
      expect(result.clientWidth).toBeGreaterThan(0);
      expect(result.clientWidth).toBeLessThanOrEqual(width);
      expect(result.scrollWidth).toBeLessThanOrEqual(result.clientWidth);
      expect(result.clipped).toEqual([]);
    },
  );
});

describe("offline ingredient review browser layout and image privacy", () => {
  it.each(
    [320, 375, 390, 768, 1280].flatMap((width) =>
      ["short", "long"].map((names) => ({ width, names })),
    ),
  )(
    "review fits $width px with $names labels and native accessible controls",
    async ({ width, names }) => {
      await call("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: width < 768,
      });
      const loaded = new Promise<void>((r) => events.set("Page.loadEventFired", r));
      await call("Page.navigate", { url: `${origin}/review?names=${names}` });
      await loaded;
      const evaluation = await call<{
        exceptionDetails?: unknown;
        result: {
          value: {
            scroll: number;
            width: number;
            rows: number;
            clipped: string[];
            unlabelled: string[];
            focused: boolean;
          };
        };
      }>("Runtime.evaluate", {
        expression: `(async()=>{await document.fonts.ready;const controls=[...document.querySelectorAll('input,select,button')];const amount=document.querySelector('input[id$="-amount"]');amount.focus();return {scroll:document.documentElement.scrollWidth,width:document.documentElement.clientWidth,rows:document.querySelectorAll('[data-testid="ingredient-row"]').length,clipped:controls.filter(e=>{const r=e.getBoundingClientRect();return r.left<0||r.right>document.documentElement.clientWidth+.5||r.width<=0}).map(e=>e.outerHTML.slice(0,120)),unlabelled:controls.filter(e=>!e.getAttribute('aria-label')&&!e.labels?.length&&!e.textContent.trim()).map(e=>e.outerHTML.slice(0,120)),focused:document.activeElement===amount};})()`,
        awaitPromise: true,
        returnByValue: true,
      });
      expect(evaluation.exceptionDetails).toBeUndefined();
      const r = evaluation.result.value;
      expect(r.rows).toBe(3);
      expect(r.scroll).toBeLessThanOrEqual(r.width);
      expect(r.clipped).toEqual([]);
      expect(r.unlabelled).toEqual([]);
      expect(r.focused).toBe(true);
      await call("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Tab",
        code: "Tab",
        windowsVirtualKeyCode: 9,
      });
      await call("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Tab",
        code: "Tab",
        windowsVirtualKeyCode: 9,
      });
      const tab = await call<{ result: { value: string } }>("Runtime.evaluate", {
        expression: "document.activeElement.tagName",
        returnByValue: true,
      });
      expect(tab.result.value).toBe("SELECT");
      const artifacts = process.env["MACROLENS_LAYOUT_ARTIFACTS"];
      if (artifacts && (width === 390 || width === 1280) && names === "short") {
        const shot = await call<{ data: string }>("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
        });
        writeFileSync(
          path.join(artifacts, `ingredient-review-${width}.png`),
          Buffer.from(shot.data, "base64"),
        );
      }
    },
  );
  it("strips synthetic PNG text/EXIF metadata using the actual bounded rasterization module", async () => {
    const evaluation = await call<{
      exceptionDetails?: unknown;
      result: {
        value: {
          type: string;
          width: number;
          height: number;
          originalSentinel: boolean;
          sentinel: boolean;
          privateMarkers: number[];
          rejectedAnimation: boolean;
          rejectedDimensions: boolean;
          cancelled: boolean;
        };
      };
    }>("Runtime.evaluate", {
      expression: `(async()=>{const {sanitizeReviewPng,inspectReviewPng}=await import('/privacy.js');const raw=await (await fetch('/synthetic.png')).blob();const bytes=new Uint8Array(await raw.arrayBuffer());const originalSentinel=new TextDecoder().decode(bytes).includes('SYNTHETIC_LOCATION_NOT_REAL');const output=await sanitizeReviewPng(raw);const data=new Uint8Array(await output.arrayBuffer());const bitmap=await createImageBitmap(output);const width=bitmap.width,height=bitmap.height;bitmap.close();let at=2;const privateMarkers=[];while(at<data.length){if(data[at]!==255)throw Error('bad JPEG');const marker=data[at+1];if(marker===218||marker===217)break;const size=data[at+2]*256+data[at+3];if(size<2)throw Error('bad segment');if([225,237,254].includes(marker))privateMarkers.push(marker);at+=size+2;}const modified=bytes.slice();new DataView(modified.buffer).setUint32(16,100000);let rejectedDimensions=false;try{inspectReviewPng(modified)}catch{rejectedDimensions=true}const animation=bytes.slice();animation.set([97,99,84,76],37);let rejectedAnimation=false;try{inspectReviewPng(animation)}catch{rejectedAnimation=true}const control=new AbortController();control.abort();let cancelled=false;try{await sanitizeReviewPng(raw,control.signal)}catch{cancelled=true}return {type:output.type,width,height,originalSentinel,sentinel:new TextDecoder().decode(data).includes('SYNTHETIC_'),privateMarkers,rejectedAnimation,rejectedDimensions,cancelled};})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    expect(evaluation.exceptionDetails).toBeUndefined();
    expect(evaluation.result.value).toEqual({
      type: "image/jpeg",
      width: 2,
      height: 2,
      originalSentinel: true,
      sentinel: false,
      privateMarkers: [],
      rejectedAnimation: true,
      rejectedDimensions: true,
      cancelled: true,
    });
  });
});
