import { api } from "@/lib/api";
import { solveFitScale } from "@/lib/printFit";
import {
  getPrintFontFamilyForDocType,
  getPrintFontSizeForDocType,
  getPrintHeadingFontWeightForDocType,
  getPrintOutputModeForDocType,
  getPrintDocType,
  type PaperSize,
  type PrintDocType,
  type PrintOutputMode,
} from "@/lib/printConfig";

export function serializeForPrint(el: HTMLElement | null, css?: string): string {
  if (!el) throw new Error("ไม่พบเนื้อหาสำหรับพิมพ์");
  const body = el.outerHTML;
  return css ? `<style>${css}</style>${body}` : body;
}

export function collectDocumentCss(): string {
  let css = "";
  if (typeof document === "undefined") return css;
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | undefined;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    for (const rule of Array.from(rules)) {
      css += rule.cssText + "\n";
    }
  }
  return css;
}

// index.css ซ่อนทุกอย่างยกเว้น .doc-page ตอน @media print (ใช้ตอนสั่งพิมพ์ทั้งหน้าเว็บ)
// iframe พิมพ์มีแค่เอกสารที่ serialize มาแล้ว จึงต้องปลดการซ่อน ไม่งั้นได้กระดาษเปล่า
export const PRINT_UNHIDE_CSS = "@media print { body *, .doc-page, .doc-page * { visibility: visible; } }";

// FitToBox วัด scale ตอนอยู่ใน preview dialog (ซ้อนอยู่ใน scale wrapper ของ ScaledPreview เอง) ค่าที่ได้
// ไม่ตรงกับตอนพิมพ์จริง ถ้า scale ผิด (เช่นน้อยกว่า 1 ทั้งที่เนื้อหาพอดีอยู่แล้ว) เนื้อหาจะกว้างเกินกรอบ
// แล้วชน Chromium print bug: overflow:hidden ไม่ clip ลูกที่มี transform ตอนพิมพ์ — ได้หน้ากระดาษล้น/เพี้ยนเป็นแนวนอน
// แก้โดยวัดใหม่ในเอกสารที่กำลังจะพิมพ์จริง (เลย์เอาต์จริง ฟอนต์จริง ขนาดกระดาษจริง) ก่อนเปิก print dialog
function refitPrintBoxes(doc: Document): void {
  const boxes = doc.querySelectorAll<HTMLElement>("[data-fit-box]");
  boxes.forEach((box) => {
    const content = box.querySelector<HTMLElement>("[data-fit-content]");
    if (!content) return;
    const scale = solveFitScale({
      boxHeight: box.clientHeight,
      measureHeight: (candidate) => {
        content.style.width = `${100 / candidate}%`;
        content.style.minHeight = "0";
        content.style.transform = "none";
        return content.scrollHeight;
      },
    });
    const inversePercent = `${100 / scale}%`;
    content.style.width = inversePercent;
    content.style.minHeight = inversePercent;
    content.style.transform = scale < 1 ? `scale(${scale})` : "none";
  });
}

function printBaseCss(docType: PrintDocType): string {
  const fontFamily = getPrintFontFamilyForDocType(docType);
  const fontSize = getPrintFontSizeForDocType(docType);
  const headingWeight = getPrintHeadingFontWeightForDocType(docType);
  if (!fontFamily) return "";
  return [
    `html, body { font-family: ${fontFamily}; font-size: ${fontSize}; }`,
    `h1, h2, h3, h4, h5, h6, th, .print-heading { font-weight: ${headingWeight}; }`,
  ].join("\n");
}

/** สไตล์ฟอนต์เดียวกับตอนพิมพ์ แต่จำกัดให้มีผลเฉพาะในกล่องตัวอย่างก่อนพิมพ์ */
export function printPreviewBaseCss(docType: PrintDocType, scope: string): string {
  const fontFamily = getPrintFontFamilyForDocType(docType);
  const fontSize = getPrintFontSizeForDocType(docType);
  const headingWeight = getPrintHeadingFontWeightForDocType(docType);
  if (!fontFamily) return "";
  return [
    `${scope} { font-family: ${fontFamily}; font-size: ${fontSize}; }`,
    `${scope} :is(h1, h2, h3, h4, h5, h6, th, .print-heading) { font-weight: ${headingWeight}; }`,
  ].join("\n");
}

function documentHtml(docType: PrintDocType, el: HTMLElement | null, css?: string): string {
  const combinedCss = [collectDocumentCss(), PRINT_UNHIDE_CSS, printBaseCss(docType), css].filter(Boolean).join("\n");
  return serializeForPrint(el, combinedCss || undefined);
}

export interface PrintResult {
  printer: string;
  copies: number;
}

type ServerPrintOptions = {
  copies?: number;
  outputMode?: PrintOutputMode;
  printerConfigId?: string;
  department?: string;
  paperSize?: PaperSize;
  /** true เฉพาะเอกสารที่ layout จริงเป็นแนวนอน เช่น LabCalculationForm; ใช้แก้ @page fallback ตอนพิมพ์จากเครื่องนี้ */
  orientation?: "portrait" | "landscape";
};

// เก็บ source document ไว้จน physical printer spool เนื้อหาหลายหน้าเสร็จ
export const LOCAL_PRINT_CLEANUP_DELAY_MS = 60_000;

export function localPrintPageCss(docType: PrintDocType, paperSize?: PaperSize): string {
  const resolvedPaperSize = paperSize ?? getPrintDocType(docType)?.defaultPaper ?? "A4";
  if (resolvedPaperSize === "label-100x50") {
    return "@page { size: 100mm 50mm; margin: 0; } html, body { margin: 0; padding: 0; background: #fff; }";
  }
  if (resolvedPaperSize === "label-65x25") {
    return "@page { size: 65mm 25mm; margin: 0; } html, body { margin: 0; padding: 0; background: #fff; }";
  }
  return "@page { size: A4; margin: 0; } html, body { margin: 0; padding: 0; background: #fff; }";
}

/** เอกสารที่ layout จริงเป็นแนวนอน (เช่น LabCalculationForm) ต้องบอก orientation ตรงนี้ด้วย
 * เพราะ @page ก้อนนี้ถูกวาง "ท้ายสุด" ใน DOM เพื่อกัน @page ที่หลุดมาจาก collectDocumentCss()
 * แปลว่ามันจะ cascade ทับ @page landscape ของตัวเอกสารเองถ้าไม่ส่ง orientation มาตรงนี้ */
export function localPrintPageCssWithOrientation(
  docType: PrintDocType,
  paperSize: PaperSize | undefined,
  orientation: "portrait" | "landscape" | undefined,
): string {
  const base = localPrintPageCss(docType, paperSize);
  if (orientation !== "landscape") return base;
  return base.replace("@page { size: A4;", "@page { size: A4 landscape;");
}

function localPrintDocument(title: string, html: string, docType: PrintDocType, paperSize?: PaperSize, orientation?: "portrait" | "landscape"): string {
  return `<!DOCTYPE html>
<html lang="th">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${title}</title>
    <link href="https://fonts.googleapis.com/css2?family=Kanit:wght@400;600;700&display=swap" rel="stylesheet">
  </head>
  <body>${html}
  <!-- @page ย้ายมาไว้ท้ายสุด: html มาจาก collectDocumentCss() ที่ดูด <style> ของ "ทุก" component
       ที่ mount อยู่บนหน้าเว็บ (เช่น LabCalculationForm ซึ่งมี @page { size: A4 landscape } ของตัวเอง)
       ถ้า @page ของเราอยู่ก่อน html ตัว @page ที่หลุดมาจะ cascade ทับ ทำให้พิมพ์ผิดเป็นแนวนอน/หลายหน้า -->
  <style>${localPrintPageCssWithOrientation(docType, paperSize, orientation)}</style>
  </body>
</html>`;
}

function openLocalPrintWindow(title: string, html: string, docType: PrintDocType, paperSize?: PaperSize, orientation?: "portrait" | "landscape"): void {
  const iframe = document.createElement("iframe");
  iframe.title = title;
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.setAttribute("aria-hidden", "true");

  let cleanupTimer: number | undefined;
  const cleanup = () => {
    if (cleanupTimer !== undefined) return;
    cleanupTimer = window.setTimeout(() => iframe.remove(), LOCAL_PRINT_CLEANUP_DELAY_MS);
  };

  // Chrome ยิง load สองครั้ง (ตอนแปะ iframe เปล่า และหลัง doc.close) — กันไม่ให้ print dialog เปิดซ้ำ
  let printStarted = false;
  iframe.onload = () => {
    if (printStarted) return;
    printStarted = true;
    const printWindow = iframe.contentWindow;
    if (!printWindow) {
      cleanup();
      throw new Error("เปิด print dialog ของเครื่องนี้ไม่สำเร็จ");
    }
    printWindow.onafterprint = cleanup;
    printWindow.focus();
    // รอให้ฟอนต์เอกสาร (เช่น Angsana New ที่ส่งจาก server) โหลดเสร็จก่อนเปิด print dialog
    const fontsReady = printWindow.document.fonts?.ready ?? Promise.resolve();
    const fontTimeout = new Promise((resolve) => window.setTimeout(resolve, 3000));
    void Promise.race([fontsReady, fontTimeout]).then(() => {
      window.setTimeout(() => {
        refitPrintBoxes(printWindow.document);
        printWindow.print();
        window.setTimeout(() => iframe.remove(), LOCAL_PRINT_CLEANUP_DELAY_MS);
      }, 50);
    });
  };

  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) {
    cleanup();
    throw new Error("เตรียมเอกสารสำหรับพิมพ์จากเครื่องนี้ไม่สำเร็จ");
  }
  doc.open();
  doc.write(localPrintDocument(title, html, docType, paperSize, orientation));
  doc.close();
}

export async function printDocument(
  docType: PrintDocType,
  el: HTMLElement | null,
  opts?: { css?: string } & ServerPrintOptions,
): Promise<PrintResult> {
  const html = documentHtml(docType, el, opts?.css);
  if ((opts?.outputMode ?? getPrintOutputModeForDocType(docType)) === "local") {
    openLocalPrintWindow(docType, html, docType, opts?.paperSize, opts?.orientation);
    return { printer: "เครื่องนี้", copies: opts?.copies ?? 1 };
  }
  return api.printDocument({
    docType,
    html,
    copies: opts?.copies,
    printerConfigId: opts?.printerConfigId,
    department: opts?.department,
    paperSize: opts?.paperSize,
  });
}

export async function printRawHtmlDocument(
  docType: PrintDocType,
  html: string,
  opts?: ServerPrintOptions,
): Promise<PrintResult> {
  if ((opts?.outputMode ?? getPrintOutputModeForDocType(docType)) === "local") {
    openLocalPrintWindow(docType, html, docType, opts?.paperSize, opts?.orientation);
    return { printer: "เครื่องนี้", copies: opts?.copies ?? 1 };
  }
  return api.printDocument({
    docType,
    html,
    copies: opts?.copies,
    printerConfigId: opts?.printerConfigId,
    department: opts?.department,
    paperSize: opts?.paperSize,
  });
}

export async function openPrintPdf(
  docType: PrintDocType,
  el: HTMLElement | null,
  opts?: { css?: string; fileName?: string },
): Promise<void> {
  const blob = await createPrintPdfBlob(docType, el, opts?.css);
  const url = URL.createObjectURL(blob);
  if (opts?.fileName) {
    const link = document.createElement("a");
    link.href = url;
    link.download = opts.fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } else {
    const opened = window.open(url, "_blank", "noopener");
    if (!opened) {
      const link = document.createElement("a");
      link.href = url;
      link.download = `${docType}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function createPrintPdfBlob(docType: PrintDocType, el: HTMLElement | null, css?: string): Promise<Blob> {
  return api.downloadPrintPdf({ docType, html: documentHtml(docType, el, css) });
}
