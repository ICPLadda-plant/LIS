import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const BASE = "http://localhost:8000/LIS";
const PETITION_ID = "6b091ea31391792f0841d317";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (err) => console.log("[pageerror]", err.message));
page.on("console", (m) => { if (m.type() === "error") console.log("[console.error]", m.text()); });

let capturedHtml = null;

// ดัก iframe ที่ print.ts สร้างขึ้น (appendChild เข้า document.body) แล้วอ่าน content หลัง doc.close()
page.on("frameattached", async (frame) => {
  try {
    await frame.waitForLoadState("domcontentloaded").catch(() => {});
    // รอให้ refitPrintBoxes + print() ทำงานก่อน (setTimeout 50ms ใน print.ts) แล้วค่อยอ่าน
    await page.waitForTimeout(800);
    const html = await frame.content();
    if (html && html.includes("ca-page")) {
      capturedHtml = html;
    }
  } catch (e) {
    console.log("[frame capture error]", e.message);
  }
});

await page.goto(`${BASE}/lab-results/${PETITION_ID}`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.screenshot({ path: "tests/manual/debug-1-page.png", fullPage: true });
await page.getByRole("button", { name: /พิมพ์เอกสาร/ }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: "tests/manual/debug-2-menu.png", fullPage: true });
await page.getByText("ใบรายงานผลวิเคราะห์", { exact: true }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: "tests/manual/debug-3-dialog.png", fullPage: true });
// เปิด dialog แล้ว ตั้ง output mode เป็น "เครื่องนี้" แล้วกดพิมพ์
await page.getByRole("button", { name: "เครื่องนี้", exact: true }).click();
await page.waitForTimeout(300);
await page.getByRole("button", { name: /พิมพ์จากเครื่องนี้/ }).click();

await page.waitForTimeout(2000);

if (!capturedHtml) {
  console.log("ไม่สามารถดัก print iframe ได้");
  await page.screenshot({ path: "tests/manual/print-capture-fail.png", fullPage: true });
} else {
  writeFileSync("tests/manual/captured-print.html", capturedHtml, "utf8");
  console.log("captured", capturedHtml.length, "bytes");
}

await browser.close();
