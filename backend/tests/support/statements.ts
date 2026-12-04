import { crc32, deflateRawSync } from "node:zlib";

// Build small synthetic OOXML workbooks without depending on a spreadsheet app.
function zip(parts: Record<string, string | Buffer>) {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, contents] of Object.entries(parts)) {
    const path = Buffer.from(name);
    const data = Buffer.from(contents);
    const compressed = deflateRawSync(data);
    const checksum = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(checksum, 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(path.length, 26);
    files.push(header, path, compressed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(checksum, 16);
    entry.writeUInt32LE(compressed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    directory.push(entry, path);
    offset += header.length + path.length + compressed.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length / 3, 8);
  end.writeUInt16LE(files.length / 3, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, central, end]);
}

export function workbook({
  epoch1904 = false,
  extra = {},
  movements,
}: {
  epoch1904?: boolean;
  extra?: Record<string, string | Buffer>;
  movements?: string[][];
} = {}) {
  const excelDate =
    (Date.UTC(2026, 10, 13) -
      (epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30))) /
    86_400_000;
  const sheet = (rows: string) =>
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`;
  const cell = (location: string, text: string) =>
    `<c r="${location}" t="inlineStr"><is><t>${text}</t></is></c>`;
  const rel = (id: number) =>
    `<Relationship Id="rId${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${id}.xml"/>`;
  return zip({
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    "xl/workbook.xml": `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="${Number(epoch1904)}"/><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/><sheet name="Movements" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel(1)}${rel(2)}</Relationships>`,
    "xl/worksheets/sheet1.xml": sheet(
      `<row r="1">${cell("A1", "Synthetic worksheet")}</row>`,
    ),
    "xl/worksheets/sheet2.xml": sheet(
      movements
        ? movements
            .map(
              (columns, index) =>
                '<row r="' +
                (index + 1) +
                '">' +
                columns
                  .map((value, column) =>
                    cell(String.fromCharCode(65 + column) + (index + 1), value),
                  )
                  .join("") +
                "</row>",
            )
            .join("")
        : `<row r="1">${cell("A1", "Synthetic data")}</row><row r="3">${cell("A3", "When")}${cell("B3", "What")}${cell("C3", "Out")}</row>` +
            `<row r="4"><c r="A4"><v>${excelDate}</v></c><c r="B4" t="s"><v>0</v></c><c r="C4"><v>12.34</v></c></row>` +
            `<row r="5">${cell("A5", "14 Nov 2026")}${cell("B5", "Fictional formula")}<c r="C5"><f>1+1</f><v>2</v></c></row>`,
    ),
    "xl/sharedStrings.xml":
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Synthetic shop</t></si></sst>',
    ...extra,
  });
}
