// Drives the card in Chromium. Usage: node shot.mjs --out DIR [options] --steps 'JSON or file'   (see README.md)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const name = process.argv[i].replace(/^--/, "");
  args[name] = process.argv[i + 1] === undefined || process.argv[i + 1].startsWith("--") ? true : process.argv[++i];
}
const out = path.resolve(args.out || "shots");
const steps = JSON.parse(fs.existsSync(args.steps) ? fs.readFileSync(args.steps, "utf8") : args.steps || '[{"waitFor":".fl-corner"},{"shot":"game"}]');
const [width, height] = (args.size || (args.mobile ? "375x667" : "1280x720")).split("x").map(Number);
fs.mkdirSync(out, { recursive: true });

const require = createRequire(path.join(execSync("npm root -g").toString().trim(), "index.js"));
const { chromium } = require("playwright");
const options = {
  args: [`--window-size=${width},${height}`, `--screen-info={${width}x${height}}`, "--disable-site-isolation-trials", "--disable-features=IsolateSandboxedIframes", // one DevTools session for the page and the card
    "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
    `--autoplay-policy=${args.sound ? "no-user-gesture-required" : "document-user-activation-required"}`],
  viewport: { width, height }, ignoreHTTPSErrors: true,
  ...(args.mobile ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36" } : {}),
};
// --profile DIR keeps the browser's storage between runs (saved games, sign-in)
const temporary = args.profile ? "" : fs.mkdtempSync(path.join(os.tmpdir(), "flare-shot-"));
const context = await chromium.launchPersistentContext(path.resolve(args.profile || temporary), options);
const page = await context.newPage();
const patience = Number(args.patience || 30) * 10; // tenths of a second
const started = Date.now(), log = [];
const note = (kind, text) => { const line = `${((Date.now() - started) / 1000).toFixed(1)}s ${kind} ${text}`; log.push(line); if (kind !== "log" || args.verbose) console.log(line); };
page.on("console", (m) => note(m.type() === "error" ? "ERROR" : m.type() === "warning" ? "warn" : "log", m.text() + (/^Failed to load/.test(m.text()) ? " " + m.location().url : "")));
page.on("pageerror", (e) => note("PAGEERROR", e.stack || e.message));
page.on("download", async (d) => { await d.saveAs(path.join(out, d.suggestedFilename())); note("download", path.join(out, d.suggestedFilename())); });
page.on("crash", () => note("CRASH", "the page crashed"));

// Playwright's own evaluate() counts as a user gesture, which would let sound start and hide "Click to start".
const contexts = new Map(); // execution context -> the address of its frame
const cdp = await context.newCDPSession(page);
cdp.on("Runtime.executionContextCreated", ({ context: c }) => { if (c.auxData?.isDefault) contexts.set(c.id, c.auxData.frameId); });
cdp.on("Runtime.executionContextDestroyed", ({ executionContextId }) => contexts.delete(executionContextId));
cdp.on("Runtime.executionContextsCleared", () => contexts.clear());
await cdp.send("Runtime.enable");
async function look(inFrame, code) {
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const find = (tree) => (/\/sandbox/.test(tree.frame.url) ? tree.frame.id : (tree.childFrames || []).map(find).find(Boolean));
  const id = (inFrame && find(frameTree)) || frameTree.frame.id;
  const contextId = [...contexts].reverse().find(([, frameId]) => frameId === id)?.[0];
  if (!contextId) throw new Error("the card's frame is not there yet");
  const answer = await cdp.send("Runtime.evaluate", { expression: code, contextId, returnByValue: true, awaitPromise: true, userGesture: false });
  if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
  return answer.result.value;
}

const url = args.url || "http://127.0.0.1:8137/";
if (args["sign-in"]) { // a local Yumina in its default single-user mode
  await page.goto(new URL("/", url).href);
  await page.evaluate(() => fetch("/api/local-auth/sign-in", { method: "POST", credentials: "include" }));
}
await page.goto(url);
const frame = () => page.frames().find((f) => /\/sandbox/.test(f.url())) || page.mainFrame();
const inCard = (code) => look(true, code);
async function until(code) {
  for (let i = 0; i < patience; i++) { if (await inCard(code).catch(() => false)) return; await page.waitForTimeout(100); }
  throw new Error("never true: " + code);
}
const spot = async (target) => { // [x, y] in the card, or a selector
  const shift = frame() === page.mainFrame() ? { x: 0, y: 0 } : await (await frame().frameElement()).boundingBox();
  if (Array.isArray(target)) return [shift.x + target[0], shift.y + target[1]];
  const box = await frame().locator(target).first().boundingBox({ timeout: 10000 });
  return [box.x + box.width / 2, box.y + box.height / 2]; // already in page coordinates
};
const fingers = new Set();
const act = {
  wait: (ms) => page.waitForTimeout(ms),
  waitFor: (selector) => until(`!!document.querySelector(${JSON.stringify(selector)})`),
  until,
  move: async (t) => page.mouse.move(...(await spot(t)), { steps: 5 }),
  click: async (t) => page.mouse.click(...(await spot(t))),
  clickhost: (text) => page.getByText(text, { exact: true }).first().click({ timeout: 10000 }), // a button of the page around the card
  rightclick: async (t) => page.mouse.click(...(await spot(t)), { button: "right" }),
  tap: async (t) => page.touchscreen.tap(...(await spot(t))),
  touch: async (points) => { // every finger that is on the screen now: [[x, y, finger number], ...], [] = all lifted
    const fresh = points.some(([, , id = 0]) => !fingers.has(id));
    fingers.clear();
    const touchPoints = [];
    for (const [x, y, id = 0] of points) { const at = await spot([x, y]); fingers.add(id); touchPoints.push({ x: at[0], y: at[1], id }); }
    await cdp.send("Input.dispatchTouchEvent", { type: !points.length ? "touchEnd" : fresh ? "touchStart" : "touchMove", touchPoints });
  },
  mousedown: async (t) => { await page.mouse.move(...(await spot(t))); await page.mouse.down(); },
  mouseup: () => page.mouse.up(),
  down: (key) => page.keyboard.down(key),
  up: (key) => page.keyboard.up(key),
  press: (key) => page.keyboard.press(key, { delay: 60 }),
  type: (text) => page.keyboard.type(text, { delay: 40 }),
  files: async ([selector, file]) => frame().locator(selector).setInputFiles(file),
  eval: async (code) => note("eval", JSON.stringify(await inCard(code))),
  host: async (code) => note("host", JSON.stringify(await look(false, code))), // in the page around the card
  size: ([w, h]) => page.setViewportSize({ width: w, height: h }),
  reload: () => page.reload(),
  goto: (to) => page.goto(new URL(to, url).href),
  shot: async (name) => { // not page.screenshot(), which counts as a gesture as well
    const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(out, name + ".png"), Buffer.from(data, "base64"));
    note("shot", path.join(out, name + ".png"));
  },
};
let failed = false;
for (const step of steps) {
  const [[name, value]] = Object.entries(step);
  if (!act[name]) { note("ERROR", "unknown step " + name); failed = true; break; }
  try { await act[name](value); } catch (e) { note("ERROR", `step ${JSON.stringify(step)}: ${e.message}`); await act.shot("failed").catch(() => {}); failed = true; break; }
}
fs.writeFileSync(path.join(out, "log.txt"), log.join("\n") + "\n");
await context.close();
if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
