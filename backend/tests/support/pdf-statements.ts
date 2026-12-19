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

export function wrappedHeadingStatement(crossMonth = false) {
  const doc = new PDFDocument({ autoFirstPage: false, size: [810, 860] });
  const file = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  let balance = 800_000;
  const expected = Array.from({ length: 61 }, (_, index) => {
    const day = String(16 + Math.floor((index * 15) / 61)).padStart(2, "0");
    const signedAmount =
      index % 6 ? -(14_000 + index * 31) : 80_000 + index * 47;
    balance += signedAmount;
    return {
      date: crossMonth
        ? new Date(Date.UTC(2026, 10, 25 + Math.floor((index * 15) / 61)))
            .toISOString()
            .slice(0, 10)
        : `2026-11-${day}`,
      description: `Fictional counterparty ${index + 1} Payment narration FICTIONAL-REF-${index + 1}`,
      signedAmount,
      runningBalance: balance,
      reference: index % 12 === 0 ? `CHEQUE-${index + 1}` : undefined,
    };
  }).reverse();
  const left = [40, 83, 171, 267, 534, 616, 702];
  const right = [78, 166, 262, 529, 611, 697, 778];
  function print(
    text: string,
    column: number,
    y: number,
    align: "left" | "center" | "right",
    bold = false,
  ) {
    if (!text) return;
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10);
    const width = doc.widthOfString(text);
    const x =
      align === "center"
        ? (left[column]! + right[column]! - width) / 2
        : align === "right"
          ? right[column]! - width - 4
          : left[column]! + 2;
    doc.text(text, x, y, { lineBreak: false });
  }
  const money = (paise: number) =>
    `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;
  for (let page = 0; page < 5; page++) {
    doc.addPage();
    print("ICICI Bank fictional layout sample", 0, 30, "left");
    print("Account Number: XXXXXXXX3456", 0, 44, "left");
    print(
      crossMonth
        ? "Statement period: 25.11.2026 to 09.12.2026"
        : "Statement period: 01.11.2026 to 30.11.2026",
      3,
      44,
      "left",
    );
    for (const [column, top, middle, bottom] of [
      [0, "", "S No.", ""],
      [1, "Transaction", "", "Date"],
      [2, "", "Cheque Number", ""],
      [3, "", "Transaction Remarks", ""],
      [4, "Withdrawal", "", "Amount (INR)"],
      [5, "Deposit", "", "Amount (INR)"],
      [6, "Balance", "", "(INR)"],
    ] as const) {
      print(top, column, 61, "center", true);
      print(middle, column, 67, "center", true);
      print(bottom, column, 73, "center", true);
    }
    for (const [offset, row] of expected
      .slice(page * 13, (page + 1) * 13)
      .entries()) {
      const y = 106 + offset * 54;
      const [title, detail] = row.description.split(" Payment narration ");
      print(title!, 3, y - 8, "left", true);
      print(String(page * 13 + offset + 1), 0, y, "center");
      const [year, month, date] = row.date.split("-");
      print(`${date}.${month}.${year}`, 1, y, "left");
      print(row.reference ?? "", 2, y, "left");
      print(
        money(Math.abs(row.signedAmount)),
        row.signedAmount < 0 ? 4 : 5,
        y,
        "right",
      );
      print(money(row.runningBalance), 6, y, "right");
      print("Payment narration", 3, y + 6, "left");
      print(detail!, 3, y + 18, "left");
    }
    if (page === 4) {
      const debits = expected.reduce(
        (sum, row) => sum + Math.max(0, -row.signedAmount),
        0,
      );
      const credits = expected.reduce(
        (sum, row) => sum + Math.max(0, row.signedAmount),
        0,
      );
      print("Total debits: " + money(debits), 0, 764, "left");
      print("Total credits: " + money(credits), 0, 780, "left");
      print("Total transactions: 61", 0, 798, "left");
    }
    print(`Page ${page + 1} of 5`, 0, 816, "left");
  }
  doc.end();
  return { file, expected };
}

export function changingLayoutStatement(
  newestFirst = false,
  damagedDateAt = -1,
) {
  const doc = new PDFDocument({ autoFirstPage: false, size: [700, 720] });
  const file = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const opening = 200_000;
  let balance = opening;
  const expected = Array.from({ length: 61 }, (_, index) => {
    const day = String(1 + Math.floor((index * 15) / 61)).padStart(2, "0");
    const signedAmount = index % 5 === 0 ? 2500 + index : -(850 + index);
    balance += signedAmount;
    return {
      date: `2026-11-${day}`,
      description: `Fictional movement ${index + 1} continuation`,
      signedAmount,
      runningBalance: balance,
      reference: `FICT-${index + 1}`,
    };
  });
  if (newestFirst) expected.reverse();
  const rupees = (paise: number) =>
    `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;
  const splits = [0, 3, 23, 43, 61];
  for (let page = 0; page < splits.length - 1; page++) {
    doc.addPage();
    const positions =
      page % 2 ? [54, 167, 385, 468, 560] : [42, 146, 355, 431, 509, 600];
    const hasReference = positions.length === 6;
    const line = (values: string[], y: number) => {
      values.forEach((value, index) => {
        if (value)
          doc
            .font("Helvetica")
            .fontSize(10)
            .text(value, positions[index]!, y, { lineBreak: false });
      });
    };
    line(["Fictional Cooperative"], 26);
    line(hasReference ? header : header.slice(0, -1), 57);
    if (page === 0)
      line(
        [
          "",
          newestFirst ? "Closing balance" : "Opening balance",
          "",
          "",
          rupees(newestFirst ? balance : opening),
        ],
        78,
      );
    if (page === 1) line(["", "continuation"], 78);
    for (const [offset, row] of expected
      .slice(splits[page], splits[page + 1])
      .entries()) {
      const y = 100 + offset * 27;
      const day = row.date.slice(-2);
      const date =
        page === 0
          ? row.date
          : page % 2 && offset % 2
            ? `${day}-Nov-26`
            : `${day}/11/26`;
      if (!hasReference) row.reference = "";
      line(
        [
          splits[page]! + offset === damagedDateAt ? "??" : date,
          row.description.replace(/ continuation$/, ""),
          row.signedAmount < 0 ? rupees(-row.signedAmount) : "",
          row.signedAmount > 0 ? rupees(row.signedAmount) : "",
          rupees(row.runningBalance),
          row.reference,
        ],
        y,
      );
      if (page !== 0 || offset !== 2) line(["", "continuation"], y + 10);
    }
    if (page === 3)
      line(
        [
          "",
          newestFirst ? "Opening balance" : "Closing balance",
          "",
          "",
          rupees(newestFirst ? opening : balance),
        ],
        660,
      );
    line([`Page ${page + 1} of 4`], 690);
  }
  doc.end();
  return { file, expected };
}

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
