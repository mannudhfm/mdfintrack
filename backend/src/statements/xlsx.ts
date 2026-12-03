import { posix } from "node:path";
import { crc32 } from "node:zlib";
import { SaxesParser, type SaxesTagPlain } from "saxes";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import {
  StatementError,
  maxCellLength,
  maxColumns,
  maxExpandedBytes,
  maxSheets,
  utf8,
  type Cell,
  type Table,
  type TableParser,
  type TableRow,
} from "./table.js";

const badWorkbook = () =>
  new StatementError("Choose a valid, unencrypted XLSX workbook.");
const unsupported = () =>
  new StatementError(
    "Macros, external links, embedded objects and encrypted workbooks are unsupported.",
  );

function xml(
  bytes: Buffer,
  open: (tag: SaxesTagPlain) => void,
  text: (value: string) => void = () => {},
  close: (tag: SaxesTagPlain) => void = () => {},
) {
  const parser = new SaxesParser({ xmlns: false });
  parser.on("doctype", () => {
    throw badWorkbook();
  });
  parser.on("error", () => {
    throw badWorkbook();
  });
  parser.on("opentag", open);
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("closetag", close);
  parser.write(utf8(bytes)).close();
}

const tagName = (tag: SaxesTagPlain) => tag.name.split(":").at(-1);
function required(parts: Map<string, Buffer>, name: string) {
  const part = parts.get(name);
  if (!part) throw badWorkbook();
  return part;
}

async function entryBytes(zip: ZipFile, entry: Entry) {
  const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) =>
    zip.openReadStream(entry, (error, value) => {
      if (error || !value) reject(badWorkbook());
      else resolve(value);
    }),
  );
  const chunks: Buffer[] = [];
  let size = 0;
  let checksum = 0;
  for await (const chunk of stream) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > entry.uncompressedSize || size > maxExpandedBytes)
      throw new StatementError("The workbook expands beyond its allowed size.");
    checksum = crc32(bytes, checksum);
    chunks.push(bytes);
  }
  if (size !== entry.uncompressedSize || checksum !== entry.crc32)
    throw badWorkbook();
  return Buffer.concat(chunks, size);
}

function archive(raw: Buffer) {
  return new Promise<Map<string, Buffer>>((resolve, reject) => {
    if (raw.subarray(0, 4).toString("hex") !== "504b0304") throw badWorkbook();
    yauzl.fromBuffer(
      raw,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (error, zip) => {
        if (error || !zip) {
          reject(badWorkbook());
          return;
        }
        const parts = new Map<string, Buffer>();
        const names = new Set<string>();
        let expanded = 0;
        function fail(problem: unknown) {
          zip!.close();
          reject(problem instanceof StatementError ? problem : badWorkbook());
        }
        if (zip.entryCount > 128) {
          fail(
            new StatementError(
              "The workbook contains too many archive entries.",
            ),
          );
          return;
        }
        zip.on("error", fail);
        zip.on("end", () => {
          zip.close();
          resolve(parts);
        });
        zip.on("entry", (entry: Entry) => {
          void (async () => {
            const name = entry.fileName;
            const lower = name.toLowerCase();
            if (
              names.has(lower) ||
              name.length > 240 ||
              /(?:^|\/)(?:activex|embeddings|externallinks|customui|querytables|macrosheets)(?:\/|$)/i.test(
                name,
              ) ||
              /(?:vbaproject|connections\.xml|\.bin$)/i.test(name) ||
              (entry.generalPurposeBitFlag & 1) !== 0
            )
              throw unsupported();
            names.add(lower);
            expanded += entry.uncompressedSize;
            if (expanded > maxExpandedBytes)
              throw new StatementError(
                "The workbook exceeds the 16 MiB expanded archive limit.",
              );
            if (/\.(xml|rels)$/i.test(name))
              parts.set(name, await entryBytes(zip, entry));
            zip.readEntry();
          })().catch(fail);
        });
        zip.readEntry();
      },
    );
  });
}

function sharedStrings(bytes?: Buffer) {
  const strings: string[] = [];
  if (!bytes) return strings;
  let value: string | undefined;
  let inText = false;
  xml(
    bytes,
    (tag) => {
      if (tagName(tag) === "si") value = "";
      if (tagName(tag) === "t" && value !== undefined) inText = true;
    },
    (chunk) => {
      if (!inText || value === undefined) return;
      value += chunk;
      if (value.length > maxCellLength)
        throw new StatementError("A statement cell exceeds 4,096 characters.");
    },
    (tag) => {
      if (tagName(tag) === "t") inText = false;
      if (tagName(tag) === "si" && value !== undefined) {
        if (strings.length >= 80_000)
          throw new StatementError(
            "The workbook contains too many shared strings.",
          );
        strings.push(value);
        value = undefined;
      }
    },
  );
  return strings;
}

function column(reference: string, row: number) {
  const parts = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(reference);
  if (!parts || Number(parts[2]) !== row) throw badWorkbook();
  let position = 0;
  for (const letter of parts[1]!)
    position = position * 26 + letter.charCodeAt(0) - 64;
  if (position > maxColumns)
    throw new StatementError("The statement contains more than 40 columns.");
  return position - 1;
}

function sheet(
  bytes: Buffer,
  name: string,
  epoch1904: boolean,
  strings: string[],
  budget: { rows: number; cells: number },
): Table {
  const rows: TableRow[] = [];
  let row: TableRow | undefined;
  let seenNumber = 0;
  let cell:
    { type: string; index: number; text: string; formula: boolean } | undefined;
  let inValue = false;
  let root = false;
  xml(
    bytes,
    (tag) => {
      const local = tagName(tag);
      if (!root) {
        if (local !== "worksheet") throw badWorkbook();
        root = true;
      }
      if (local === "row") {
        if (row) throw badWorkbook();
        const number = tag.attributes.r
          ? Number(tag.attributes.r)
          : seenNumber + 1;
        if (
          !Number.isInteger(number) ||
          number <= seenNumber ||
          number > 1_048_576
        )
          throw badWorkbook();
        seenNumber = number;
        row = { number, cells: [] };
      }
      if (local === "c" && row) {
        if (cell) throw badWorkbook();
        const index = tag.attributes.r
          ? column(tag.attributes.r, row.number)
          : row.cells.length;
        if (index >= maxColumns || row.cells[index]) throw badWorkbook();
        cell = {
          type: tag.attributes.t ?? "n",
          index,
          text: "",
          formula: false,
        };
      }
      if (cell && local === "f") cell.formula = true;
      if (
        cell &&
        (local === "v" || (local === "t" && cell.type === "inlineStr"))
      )
        inValue = true;
    },
    (chunk) => {
      if (!cell || !inValue || cell.formula) return;
      cell.text += chunk;
      if (cell.text.length > maxCellLength)
        throw new StatementError("A statement cell exceeds 4,096 characters.");
    },
    (tag) => {
      const local = tagName(tag);
      if (local === "v" || local === "t") inValue = false;
      if (local === "c" && cell && row) {
        let value: Cell = { text: cell.text };
        if (cell.formula) value = { text: "", kind: "formula" };
        else if (cell.type === "s") {
          if (
            !/^\d+$/.test(cell.text) ||
            strings[Number(cell.text)] === undefined
          )
            throw badWorkbook();
          value = { text: strings[Number(cell.text)]! };
        } else if (cell.type === "n") value.kind = "number";
        else if (cell.type === "e" || cell.type === "b") value.kind = "error";
        while (row.cells.length < cell.index) row.cells.push({ text: "" });
        row.cells[cell.index] = value;
        cell = undefined;
      }
      if (local === "row" && row) {
        if (
          row.cells.some(
            (value) =>
              value.text.trim() ||
              value.kind === "formula" ||
              value.kind === "error",
          )
        ) {
          budget.rows++;
          budget.cells += row.cells.length;
          if (budget.rows > 2000 || budget.cells > 80_000)
            throw new StatementError(
              "The statement exceeds the 2,000-row or 80,000-cell limit.",
            );
          rows.push(row);
        }
        row = undefined;
      }
    },
  );
  return { name, rows, epoch1904 };
}

export const parseXlsx: TableParser = async (raw) => {
  const parts = await archive(raw);
  let workbookType = false;
  xml(required(parts, "[Content_Types].xml"), (tag) => {
    const type = tag.attributes.ContentType ?? "";
    if (/macroenabled|vba|activex/i.test(type)) throw unsupported();
    if (
      tag.attributes.PartName === "/xl/workbook.xml" &&
      type ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"
    )
      workbookType = true;
  });
  if (!workbookType) throw badWorkbook();
  const relationships = new Map<string, string>();
  for (const [name, bytes] of parts) {
    if (!name.toLowerCase().endsWith(".rels")) continue;
    xml(bytes, (tag) => {
      if (tagName(tag) !== "Relationship") return;
      const { TargetMode, Target, Id, Type } = tag.attributes;
      if (
        TargetMode?.toLowerCase() === "external" ||
        /^\w+:|^\/\//.test(Target ?? "")
      )
        throw unsupported();
      if (
        name !== "xl/_rels/workbook.xml.rels" ||
        !Type?.endsWith("/worksheet")
      )
        return;
      if (!Id || !Target || relationships.has(Id) || /[\\?#%]/.test(Target))
        throw badWorkbook();
      const path = posix.normalize(
        Target.startsWith("/") ? Target.slice(1) : "xl/" + Target,
      );
      if (!/^xl\/worksheets\/[^/]+\.xml$/.test(path)) throw badWorkbook();
      relationships.set(Id, path);
    });
  }
  const sheets: { name: string; target: string }[] = [];
  let epoch1904 = false;
  xml(required(parts, "xl/workbook.xml"), (tag) => {
    if (tagName(tag) === "workbookPr")
      epoch1904 =
        tag.attributes.date1904 === "1" || tag.attributes.date1904 === "true";
    if (tagName(tag) !== "sheet") return;
    const id = Object.entries(tag.attributes).find(([key]) =>
      key.endsWith(":id"),
    )?.[1];
    const target = id ? relationships.get(id) : undefined;
    const name = tag.attributes.name;
    if (
      !target ||
      !name ||
      name.length > 31 ||
      sheets.some((value) => value.target === target)
    )
      throw badWorkbook();
    sheets.push({ name, target });
    if (sheets.length > maxSheets)
      throw new StatementError("Choose a workbook with at most 8 sheets.");
  });
  const strings = sharedStrings(parts.get("xl/sharedStrings.xml"));
  const budget = { rows: 0, cells: 0 };
  return sheets.map(({ target, name }) =>
    sheet(required(parts, target), name, epoch1904, strings, budget),
  );
};
