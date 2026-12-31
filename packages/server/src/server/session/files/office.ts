import { posix } from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import { unzipSync, strFromU8 } from "fflate";
import Papa from "papaparse";
import SSF from "ssf";
import type { DocumentQuery, DocumentResult } from "@getpaseo/protocol/workspace-library";

type Query = Extract<DocumentQuery, { op: "read" }>;
const pageSize = 100;
function table(
  rows: string[][],
  q: Query,
  headers: string[] = [],
  sheets: string[] = [],
  total?: number,
): DocumentResult {
  const needle = q.find?.toLowerCase();
  const filtered = needle
    ? rows.filter((row) => row.some((v) => v?.toLowerCase().includes(needle)))
    : rows;
  const count = total ?? filtered.length;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  const page = Math.min(q.page, pages - 1);
  const offset = total === undefined ? page * pageSize : 0;
  let truncated = headers.length > 120;
  let budget = 450000;
  const data = filtered.slice(offset, offset + pageSize).map((row) => {
    if (row.length > 120) truncated = true;
    return Array.from(row.slice(0, 120), (cell) => {
      const text = cell ?? "";
      const value = text.slice(0, Math.min(4096, budget));
      budget -= value.length;
      if (value !== text) truncated = true;
      return value;
    });
  });
  return {
    kind: "table",
    sheets,
    headers: headers.slice(0, 120).map((h) => h.slice(0, 250)),
    rows: data,
    page,
    pages,
    total: count,
    truncated,
  };
}

function records(rows: Record<string, unknown>[], q: Query, total?: number): DocumentResult {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const display = (v: unknown) =>
    typeof v === "object" && v !== null
      ? JSON.stringify(v, (_key, item) => (typeof item === "bigint" ? String(item) : item))
      : String(v ?? "");
  return table(
    rows.map((row) => keys.slice(0, 120).map((k) => display(row[k]))),
    q,
    keys,
    [],
    total,
  );
}

export async function dataPreview(bytes: Buffer, ext: string, q: Query): Promise<DocumentResult> {
  if (ext === "parquet") {
    const { parquetMetadataAsync, parquetReadObjects } = await import("hyparquet");
    const { compressors } = await import("hyparquet-compressors");
    const file = Uint8Array.from(bytes).buffer;
    const metadata = await parquetMetadataAsync(file);
    const total = Number(metadata.num_rows);
    const rowStart = q.page * pageSize;
    const rows = await parquetReadObjects({
      file,
      metadata,
      compressors,
      rowStart,
      rowEnd: Math.min(rowStart + pageSize, total),
    });
    return records(rows, q, total);
  }
  if (bytes.length > 16 * 1024 * 1024) throw new Error("Text table preview limit is 16 MiB");
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  if (ext === "csv" || ext === "tsv") {
    const result = Papa.parse<string[]>(text, {
      delimiter: ext === "tsv" ? "\t" : ",",
      skipEmptyLines: true,
    });
    return table(result.data, q);
  }
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  return records(
    lines.map((line, i) => {
      try {
        const value = JSON.parse(line);
        return value && typeof value === "object" && !Array.isArray(value) ? value : { value };
      } catch {
        return { error: "Invalid JSON at line " + (i + 1), source: line };
      }
    }),
    q,
  );
}

const tags = (node: Document | Element, name: string) =>
  Array.from(node.getElementsByTagNameNS("*", name));
const textOf = (node: Element) =>
  tags(node, "t")
    .map((t) => t.textContent)
    .join("");
function officeArchive(bytes: Buffer) {
  let total = 0;
  let count = 0;
  const parts = unzipSync(bytes, {
    filter(entry) {
      if (!/^(word|ppt|xl)\/.*(\.xml|\.rels|\.png|\.jpe?g|\.gif|\.webp)$/i.test(entry.name))
        return false;
      total += entry.originalSize;
      if (total > 100 * 1024 * 1024 || entry.originalSize > 24 * 1024 * 1024 || ++count > 12000)
        throw new Error("Office archive is too large");
      return true;
    },
  });
  const xml = (name: string) => {
    if (!parts[name]) throw new Error("Missing Office document part: " + name);
    const text = strFromU8(parts[name]);
    if (/<!DOCTYPE/i.test(text)) throw new Error("Document type declarations are not supported");
    return new DOMParser().parseFromString(text, "application/xml");
  };
  function relationships(name: string) {
    const parent = posix.dirname(name);
    const path = posix.join(parent, "_rels", posix.basename(name) + ".rels");
    const links = new Map<string, string>();
    if (parts[path])
      for (const rel of tags(xml(path), "Relationship")) {
        if (rel.getAttribute("TargetMode") === "External") continue;
        const target = rel.getAttribute("Target");
        if (target)
          links.set(
            rel.getAttribute("Id") ?? "",
            target.startsWith("/") ? target.slice(1) : posix.join(parent, target),
          );
      }
    return links;
  }
  function images(doc: Document, file: string) {
    const links = relationships(file);
    const result: string[] = [];
    let remaining = 3 * 1024 * 1024;
    for (const blip of tags(doc, "blip")) {
      const name = links.get(blip.getAttribute("r:embed") ?? "");
      if (!name || !parts[name] || parts[name].length > remaining) continue;
      const ext = posix.extname(name).slice(1).toLowerCase().replace(/^jpg$/, "jpeg");
      if (!["jpeg", "png", "gif", "webp"].includes(ext)) continue;
      remaining -= parts[name].length;
      result.push("data:image/" + ext + ";base64," + Buffer.from(parts[name]).toString("base64"));
    }
    return result;
  }
  return { parts, xml, relationships, images };
}

function spreadsheet(archive: ReturnType<typeof officeArchive>, q: Query): DocumentResult {
  const { parts, xml, relationships } = archive;
  const file = "xl/workbook.xml";
  const sheets = tags(xml(file), "sheet");
  const target = sheets[q.sheet ?? 0];
  const part = target && relationships(file).get(target.getAttribute("r:id") ?? "");
  if (!part) throw new Error("Sheet not found");
  const strings = parts["xl/sharedStrings.xml"]
    ? tags(xml("xl/sharedStrings.xml"), "si").map(textOf)
    : [];
  const styles = parts["xl/styles.xml"] ? xml("xl/styles.xml") : null;
  const custom = new Map(
    styles
      ? tags(styles, "numFmt").map((item) => [
          Number(item.getAttribute("numFmtId")),
          item.getAttribute("formatCode"),
        ])
      : [],
  );
  const cellStyles = styles && tags(styles, "cellXfs")[0];
  const formats = cellStyles
    ? tags(cellStyles, "xf").map((item) => Number(item.getAttribute("numFmtId")))
    : [];
  function displayCell(cell: Element) {
    const type = cell.getAttribute("t");
    const value = tags(cell, "v")[0]?.textContent ?? "";
    let display = value;
    if (type === "s") display = strings[Number(value)] ?? "";
    else if (type === "inlineStr") display = textOf(cell);
    else if (type === "b") display = value === "1" ? "TRUE" : "FALSE";
    else if (!value && tags(cell, "f").length) display = "=" + tags(cell, "f")[0].textContent;
    else if (value && (!type || type === "n")) {
      const id = formats[Number(cell.getAttribute("s"))];
      if (id) display = SSF.format(custom.get(id) ?? id, Number(value));
    }
    return display;
  }
  const rows = tags(xml(part), "row").map((row) => {
    const cells: string[] = [];
    for (const cell of tags(row, "c")) {
      const letters = (cell.getAttribute("r") ?? "").match(/^[A-Z]+/)?.[0] ?? "";
      const index = letters
        ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
        : cells.length;
      if (index > 120) continue;
      cells[index] = displayCell(cell);
    }
    return cells;
  });
  return table(
    rows,
    q,
    [],
    sheets.map((sheet) => sheet.getAttribute("name") ?? ""),
  );
}

export function officePreview(bytes: Buffer, ext: string, q: Query): DocumentResult {
  const archive = officeArchive(bytes);
  if (ext === "xlsx") return spreadsheet(archive, q);
  const { xml, relationships, images } = archive;
  if (ext === "docx") {
    const file = "word/document.xml";
    const doc = xml(file);
    const paragraphs = tags(doc, "p");
    const matches = q.find
      ? [
          ...new Set(
            paragraphs.flatMap((p, i) =>
              textOf(p).toLowerCase().includes(q.find!.toLowerCase()) ? [Math.floor(i / 80)] : [],
            ),
          ),
        ]
      : undefined;
    const block = paragraphs.slice(q.page * 80, q.page * 80 + 80);
    return {
      kind: "page",
      page: q.page,
      pages: Math.max(1, Math.ceil(paragraphs.length / 80)),
      text: block.map(textOf).join("\n\n").slice(0, 150000),
      images: q.page === 0 ? images(doc, file) : [],
      matches,
    };
  }
  const file = "ppt/presentation.xml";
  const links = relationships(file);
  const slides = tags(xml(file), "sldId").map((item) => links.get(item.getAttribute("r:id") ?? ""));
  const slide = slides[q.page];
  if (!slide) throw new Error("Slide not found");
  const doc = xml(slide);
  const contents = (source: Document) => tags(source, "p").map(textOf).join("\n");
  const matches = q.find
    ? slides.flatMap((name, i) =>
        name && contents(xml(name)).toLowerCase().includes(q.find!.toLowerCase()) ? [i] : [],
      )
    : undefined;
  return {
    kind: "page",
    page: q.page,
    pages: slides.length,
    text: contents(doc).slice(0, 100000),
    images: images(doc, slide),
    matches,
  };
}
