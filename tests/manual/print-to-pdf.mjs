import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const html = readFileSync("tests/manual/captured-print.html", "utf8");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html, { waitUntil: "load" });
await page.waitForTimeout(500);
await page.pdf({ path: "tests/manual/captured-print.pdf", preferCSSPageSize: true, printBackground: true });
await browser.close();
console.log("pdf written");
