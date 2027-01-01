// Draws the pictures of this folder: node render.mjs     Needs Playwright with Chromium, and flare-game next to this repository.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const { chromium } = createRequire("/")("playwright");
const here = import.meta.dirname, engine = path.resolve(here, "../../..");
const font = fs.readFileSync(path.join(engine, "../flare-game/mods/fantasycore/fonts/BonaNovaSC-Bold.ttf")).toString("base64");
const browser = await chromium.launch();
for (const [name, width, height, scale, out] of [
  ["logo", 512, 256, 1, path.join(here, "mods/empyrean_campaign/images/menus/logo_unskied.png")],
  ["touch_button", 256, 256, 1, path.join(engine, "mods/default/images/menus/touch_button.png")],
  ["touch_menu", 160, 160, 1, path.join(engine, "mods/default/images/menus/touch_menu.png")],
  ["touch_options", 160, 160, 1, path.join(engine, "mods/default/images/menus/touch_options.png")],
  ["touch_mark", 128, 64, 1, path.join(engine, "mods/default/images/menus/touch_mark.png")],
  ...(process.argv[2] ? [["logo", 512, 256, 4, process.argv[2]]] : []),        // a large logo, for cover pictures
]) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.setContent(`<style>@font-face{font-family:Bona;font-weight:700;src:url(data:font/ttf;base64,${font})}
    body{margin:0}svg{display:block;width:${width}px}</style>` + fs.readFileSync(path.join(here, name + ".svg"), "utf8"));
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out, omitBackground: true });
  await page.close();
}
await browser.close();
