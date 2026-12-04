import { createCanvas } from "@napi-rs/canvas";
import PDFDocument from "pdfkit";

export const fictionalPdfPassword = "fictional-statement-password";
const columns = [46, 150, 331, 402, 476, 555];
const header = [
  "Date",
  "Description",
  "Debit",
  "Credit",
  "Balance",
  "Reference",
];

export function pdfStatement(
  options: {
    pages?: number;
    scan?: "all" | "last";
    password?: string;
    unsupported?: boolean;
    signed?: boolean;
    reverse?: boolean;
    debit?: number;
  } = {},
) {
  const {
    pages = 1,
    scan,
    password,
    unsupported,
    signed,
    reverse,
    debit = 12.34,
  } = options;
  const doc = new PDFDocument({
    autoFirstPage: false,
    size: [660, 420],
    margin: 25,
    pdfVersion: "1.7ext3",
    info: {
      Title: "Fictional MD FinTrack testing fixture",
      CreationDate: new Date(0),
    },
    ...(password
      ? { userPassword: password, ownerPassword: "fictional-fixture-owner" }
      : {}),
  });
  const result = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (let page = 1; page <= pages; page++) {
    doc.addPage();
    const scanned = scan === "all" || (scan === "last" && page === pages);
    const canvas = scanned ? createCanvas(1320, 840) : undefined;
    const ctx = canvas?.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 1320, 840);
      ctx.fillStyle = "black";
      ctx.scale(2, 2);
      ctx.font = "bold 12px Arial";
    }
    function line(values: string[], y: number) {
      values.forEach((value, index) => {
        if (!value) return;
        const x = columns[index]!;
        if (ctx) ctx.fillText(value, x, y + 12);
        else
          doc
            .font("Helvetica")
            .fontSize(11)
            .text(value, x, y, { lineBreak: false });
      });
    }
    line(["Fictional Cooperative · INR"], 32);
    if (unsupported) {
      line(["No transaction table appears in this document"], 110);
    } else {
      line(
        signed
          ? ["Date", "Narration", "Amount", "DR/CR", "Balance", "Reference"]
          : header,
        84,
      );
      const day = (reverse ? pages - page + 1 : page)
        .toString()
        .padStart(2, "0");
      const index = reverse ? pages - page + 1 : page;
      const initial = debit === 12.34 ? 250 : 1000;
      const opening = (initial - (index - 1) * debit).toFixed(2);
      const running = (initial - index * debit).toFixed(2);
      if ((!reverse && page === 1) || (reverse && page === pages))
        line(["", "Opening balance", "", "", opening], 122);
      line(
        [
          `2026-11-${day}`,
          "Fictional Groceries",
          debit.toFixed(2),
          signed ? "DR" : "",
          running,
          `FT2026${day}`,
        ],
        164,
      );
      line(["", "Weekly market"], 184);
      if ((!reverse && page === pages) || (reverse && page === 1))
        line(["", "Closing balance", "", "", running], 222);
      line(["Page " + page + " of " + pages], 360);
    }
    if (canvas)
      doc.image(canvas.toBuffer("image/png"), 0, 0, {
        width: 660,
        height: 420,
      });
  }
  doc.end();
  return result;
}
