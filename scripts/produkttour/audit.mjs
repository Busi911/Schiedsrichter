// Nur gegen einen lokalen Server mit frisch migrierter Wegwerf-DB starten.
// Legt einen Demo-Verein an und belegt dessen letzten Mitfahrplatz.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const port = process.env.AUDIT_PORT ?? "3112";
assert.match(port, /^\d{1,5}$/);
const base = "http://127.0.0.1:" + port;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
async function oeffneDemo(mobil = false) {
  const page = await browser.newPage({
    viewport: mobil ? { width: 390, height: 844 } : { width: 1366, height: 850 },
    isMobile: mobil, hasTouch: mobil, serviceWorkers: "block",
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.goto(base + "/demo", { waitUntil: "networkidle" });
  return page;
}

try {
  const admin = await oeffneDemo();
  await admin.getByText("Demo öffnen", { exact: true }).click();
  await admin.waitForURL(base + "/admin");
  await admin.goto(base + "/admin/mannschaften", { waitUntil: "networkidle" });
  await admin.getByText("Neue Mannschaft", { exact: true }).first().click();
  const dialog = admin.getByRole("dialog");
  const anlegen = dialog.getByText("Anlegen", { exact: true });
  await anlegen.click();
  assert(await dialog.locator("#name").evaluate((e) => e.validity.valueMissing));
  await dialog.locator("#name").fill("Test Nord 712");
  await anlegen.click();
  await dialog.waitFor({ state: "hidden" });
  await admin.reload();
  await admin.getByText("Test Nord 712").first().waitFor();

  const gast = await oeffneDemo(true);
  await gast.getByText("Die Eintragungsseite der Demo ansehen").click();
  await gast.waitForURL("**/eintragen/**");
  await gast.waitForLoadState("networkidle");
  const url = gast.url();
  const inhalt = () => gast.locator("body").innerText();
  assert.equal(await gast.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.doesNotMatch(await inhalt(), /Jan Berger|Treffpunkt Halle/);
  await gast.getByText("Ordner", { exact: true }).first().click();
  await gast.getByText("Ordner: besetzt", { exact: true }).first().waitFor();
  assert.doesNotMatch(await inhalt(), /Sandra Meier/);
  await gast.getByPlaceholder("Name des Mitfahrers").first().fill("Kim Probe");
  await gast.getByRole("button", { name: "Mitfahren", exact: true }).first().click();
  await gast.getByText("Dein Platz ist gebucht. Gute Fahrt!").waitFor();
  assert.equal(new URL(gast.url()).search, "?mitgefahren=1");
  await gast.goto(url);
  assert.doesNotMatch(await inhalt(), /1 Platz frei|Kim Probe/);
  console.log("Desktop und Mobilansicht bestanden.");
} finally {
  await browser.close();
}
