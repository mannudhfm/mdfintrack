import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import {
  AnnotationMode,
  getDocument,
  InvalidPDFException,
  OPS,
  PasswordException,
  PasswordResponses,
  VerbosityLevel,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { createWorker, OEM, PSM, type Worker } from "tesseract.js";
import type { PdfProgressStage } from "../../../frontend/src/features/statement-import/upload-contract.js";
import {
  datedLineCount,
  parsePdfLayout,
  type Fragment,
  type PdfPage,
} from "./pdf-layout.js";
import { StatementError } from "./table.js";
import type { PdfLimits } from "./pdf-limits.js";

const pdfAssets = dirname(
  fileURLToPath(import.meta.resolve("pdfjs-dist/package.json")),
);
const englishData = join(
  dirname(fileURLToPath(import.meta.resolve("@tesseract.js-data/eng"))),
  "4.0.0_best_int",
);
const englishDigest =
  "45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91";

export class PdfPasswordRequired extends Error {
  constructor(readonly incorrect: boolean) {
    super("The PDF requires a password.");
  }
}

function tsvFragments(tsv: string): Fragment[] {
  const fragments: Fragment[] = [];
  for (const line of tsv.split("\n")) {
    const [level, , , , , , x, y, width, height, confidence, value] =
      line.split("\t");
    if (level !== "5" || !value?.trim()) continue;
    const dimensions = [x, y, width, height, confidence].map(Number);
    if (dimensions.some((item) => !Number.isFinite(item))) continue;
    const [left, top, columns, rows, score] = dimensions;
    fragments.push({
      text: value.trim(),
      left: left!,
      right: left! + columns!,
      y: top! + rows!,
      height: rows!,
      confidence: score!,
    });
  }
  return fragments;
}

async function startOcr() {
  const data = await readFile(join(englishData, "eng.traineddata.gz"));
  if (createHash("sha256").update(data).digest("hex") !== englishDigest)
    throw new StatementError(
      "The local English OCR asset could not be verified.",
    );
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    langPath: englishData,
    cacheMethod: "none",
    errorHandler: () => {},
  });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  return worker;
}

export async function readPdf(
  raw: Uint8Array,
  password: string | undefined,
  progress: (page: number, pages: number, stage: PdfProgressStage) => void,
  limits: PdfLimits,
) {
  const started = performance.now();
  const task = getDocument({
    data: new Uint8Array(raw),
    password,
    verbosity: VerbosityLevel.ERRORS,
    stopAtErrors: true,
    useWorkerFetch: false,
    useSystemFonts: false,
    enableXfa: false,
    maxImageSize: limits.embeddedImagePixels,
    canvasMaxAreaInBytes: limits.pagePixels * 4,
    cMapUrl: join(pdfAssets, "cmaps") + "/",
    cMapPacked: true,
    standardFontDataUrl: join(pdfAssets, "standard_fonts") + "/",
    wasmUrl: join(pdfAssets, "wasm") + "/",
    iccUrl: join(pdfAssets, "iccs") + "/",
  });
  let worker: Worker | undefined;
  try {
    const doc = await task.promise;
    if (doc.numPages < 1 || doc.numPages > limits.pages)
      throw new StatementError(
        "Choose a PDF with at most " + limits.pages + " pages.",
      );
    const pages: PdfPage[] = [];
    let pixels = 0;
    let ocrPages = 0;
    let characters = 0;
    for (let number = 1; number <= doc.numPages; number++) {
      progress(number, doc.numPages, "text");
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      if (
        ![viewport.width, viewport.height].every(
          (size) => size > 0 && Number.isFinite(size),
        )
      )
        throw new StatementError("This PDF has invalid page dimensions.");
      const text = await page.getTextContent();
      const fragments: Fragment[] = [];
      for (const item of text.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        characters += item.str.length;
        if (characters > limits.textCharacters)
          throw new StatementError(
            "The PDF exceeds the text extraction limit.",
          );
        const [x, y] = viewport.convertToViewportPoint(
          item.transform[4]!,
          item.transform[5]!,
        );
        fragments.push({
          text: item.str.trim(),
          left: x!,
          right: x! + item.width,
          y: y!,
          height: item.height,
        });
      }
      let extracted: PdfPage = {
        number,
        method: "text",
        fragments,
        textItems: fragments.length,
      };
      const textRows = datedLineCount(extracted);
      const operations = await page.getOperatorList({
        annotationMode: AnnotationMode.DISABLE,
      });
      const image = operations.fnArray.some((operation, index) => {
        if (operation === OPS.paintInlineImageXObject) return true;
        if (operation !== OPS.paintImageXObject) return false;
        const [, width, height] = operations.argsArray[index] as [
          unknown,
          number,
          number,
        ];
        return width * height >= 100_000;
      });
      if (
        !fragments.length ||
        (image && (!textRows || (textRows < 3 && fragments.length < 24)))
      ) {
        extracted.ocrAttempted = true;
        if (++ocrPages > limits.ocrPages)
          throw new StatementError("The document exceeds the OCR page limit.");
        progress(number, doc.numPages, "ocr");
        const scale = Math.min(
          2.8,
          Math.sqrt(limits.pagePixels / (viewport.width * viewport.height)),
          3000 / Math.max(viewport.width, viewport.height),
        );
        const scanViewport = page.getViewport({ scale });
        const width = Math.max(1, Math.floor(scanViewport.width));
        const height = Math.max(1, Math.floor(scanViewport.height));
        pixels += width * height;
        if (pixels > limits.totalPixels)
          throw new StatementError("The PDF exceeds the OCR rendering limit.");
        const canvas = createCanvas(width, height);
        try {
          await page.render({
            canvas: canvas as unknown as HTMLCanvasElement,
            viewport: scanViewport,
            annotationMode: AnnotationMode.DISABLE,
            background: "#ffffff",
          }).promise;
          worker ??= await startOcr();
          const { data } = await worker.recognize(
            canvas.toBuffer("image/png"),
            {},
            { tsv: true, text: false },
          );
          const recognized = tsvFragments(data.tsv ?? "");
          characters += recognized.reduce(
            (total, item) => total + item.text.length,
            0,
          );
          if (characters > limits.textCharacters)
            throw new StatementError(
              "The PDF exceeds the text extraction limit.",
            );
          if (
            !textRows ||
            datedLineCount({ ...extracted, fragments: recognized }) > textRows
          ) {
            const scaled = recognized.map((part) => ({
              ...part,
              left: part.left / scale,
              right: part.right / scale,
              y: part.y / scale,
              height: part.height / scale,
            }));
            extracted = { ...extracted, method: "ocr", fragments: scaled };
          }
        } finally {
          canvas.width = canvas.height = 1;
        }
      }
      pages.push(extracted);
      page.cleanup();
    }
    progress(doc.numPages, doc.numPages, "layout");
    const result = parsePdfLayout(pages);
    if (result.layout.diagnostics)
      result.layout.diagnostics.elapsedMs = Math.round(
        performance.now() - started,
      );
    if (result.tables[0]!.rows.length > limits.rows)
      throw new StatementError("The document exceeds the PDF row limit.");
    return result;
  } catch (error) {
    if (error instanceof PasswordException)
      throw new PdfPasswordRequired(
        error.code === PasswordResponses.INCORRECT_PASSWORD,
      );
    if (error instanceof InvalidPDFException)
      throw new StatementError(
        "The PDF is damaged or uses an unsupported document or encryption format.",
      );
    throw error;
  } finally {
    await worker?.terminate();
    await task.destroy();
  }
}
