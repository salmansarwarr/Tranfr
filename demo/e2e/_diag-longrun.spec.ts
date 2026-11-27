import { test } from "@playwright/test";
import fs from "node:fs";

// Diagnostic only (not committed): keeps one page open against real testnet
// and samples what it shows, to find why long-open pages stop updating.
const OUT = process.env.DIAG_OUT!;
const log = (line: string) => fs.appendFileSync(OUT, `${new Date().toISOString()} ${line}\n`);

test("long-open page keeps refreshing", async ({ page }) => {
  test.setTimeout(7 * 60 * 60_000);
  let sent = 0, received = 0;
  const sockets: string[] = [];
  page.on("websocket", (ws) => {
    sockets.push(ws.url());
    log(`ws opened #${sockets.length} ${ws.url()}`);
    ws.on("framesent", () => sent++);
    ws.on("framereceived", () => received++);
    ws.on("close", () => log(`ws closed ${ws.url()}`));
    ws.on("socketerror", (e) => log(`ws error ${e}`));
  });
  page.on("console", (m) => m.type() !== "log" && log(`console ${m.type()}: ${m.text().slice(0, 300)}`));
  page.on("pageerror", (e) => log(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => log(`requestfailed ${r.url()} ${r.failure()?.errorText}`));
  await page.goto("/");
  for (let i = 0; i < 72; i++) {
    const chain = (await page.locator(".chain-line").innerText().catch(() => "?")).replace(/\s+/g, " ");
    log(`sample ${i} sent=${sent} received=${received} sockets=${sockets.length} | ${chain}`);
    sent = 0; received = 0;
    await page.waitForTimeout(5 * 60_000);
  }
});
