import { parentPort, workerData } from "node:worker_threads";
import { PNG } from "pngjs";
import { PDFiumLibrary } from "@hyzyla/pdfium/inline";
import type { DocumentQuery, DocumentResult } from "@getpaseo/protocol/workspace-library";
import { officePreview, dataPreview } from "./office.js";
type ReadQuery = Extract<DocumentQuery, { op: "read" }>;
function png(width: number, height: number, pixels: Uint8Array | Uint8ClampedArray) {
  const scale = Math.min(1, 1600 / Math.max(width, height));
  const image = new PNG({
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  });
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (Math.floor(y / scale) * width + Math.floor(x / scale)) * 4;
      const j = (y * image.width + x) * 4;
      image.data[j] = pixels[i];
      image.data[j + 1] = pixels[i + 1];
      image.data[j + 2] = pixels[i + 2];
      image.data[j + 3] = pixels[i + 3];
    }
  }
  return "data:image/png;base64," + PNG.sync.write(image).toString("base64");
}

async function pdf(bytes: Buffer, q: ReadQuery): Promise<DocumentResult> {
  const lib = await PDFiumLibrary.init({ disableBase64Warning: true });
  const doc = await lib.loadDocument(bytes, q.password);
  try {
    const pages = doc.getPageCount();
    if (q.page >= pages) throw new Error("Page not found");
    const matches: number[] = [];
    if (q.find) {
      const needle = q.find.toLowerCase();
      for (let i = 0; i < pages; i++) {
        const candidate = doc.getPage(i);
        const text = candidate.getText();
        candidate.close();
        if (text.toLowerCase().includes(needle)) matches.push(i);
      }
    }
    const page = doc.getPage(q.page);
    const { originalWidth, originalHeight } = page.getOriginalSize();
    const bitmap = await page.render({
      scale: 1600 / Math.max(originalHeight, originalWidth),
      colorSpace: "RGBA",
    });
    return {
      kind: "page",
      page: q.page,
      pages,
      text: page.getText().slice(0, 80000),
      images: [png(bitmap.width, bitmap.height, bitmap.data)],
      matches: q.find ? matches : undefined,
    };
  } finally {
    doc.destroy();
    lib.destroy();
  }
}

async function picture(bytes: Buffer, ext: string, page: number): Promise<DocumentResult> {
  if (ext === "heic" || ext === "heif") {
    const { default: decodeHeic } = await import("heic-decode");
    const image = await decodeHeic({ buffer: bytes });
    return {
      kind: "page",
      page: 0,
      pages: 1,
      text: "",
      images: [png(image.width, image.height, image.data)],
    };
  }
  const { default: utif } = await import("utif2");
  const entries = utif.decode(bytes);
  const frame = entries[page];
  if (!frame || Number(frame.t256) * Number(frame.t257) > 40000000)
    throw new Error("Invalid or oversized TIFF page");
  utif.decodeImage(bytes, frame);
  return {
    kind: "page",
    page,
    pages: entries.length,
    text: "",
    images: [png(frame.width, frame.height, utif.toRGBA8(frame))],
  };
}

async function decode({
  buffer,
  ext,
  query,
}: {
  buffer: Uint8Array;
  ext: string;
  query: ReadQuery;
}): Promise<DocumentResult> {
  const bytes = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (ext === "pdf") return pdf(bytes, query);
  if (["heic", "heif", "tif", "tiff"].includes(ext)) return picture(bytes, ext, query.page);
  if (["docx", "pptx", "xlsx"].includes(ext)) return officePreview(bytes, ext, query);
  return dataPreview(bytes, ext, query);
}

void decode(workerData).then((result) => parentPort!.postMessage(result, []));
