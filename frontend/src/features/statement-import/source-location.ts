export function pdfSourceLabel(rowId: string) {
  const match = /^page-(\d+)-line-(\d+)-(text|ocr)$/.exec(rowId);
  return match
    ? "PDF page " +
        match[1] +
        " · line " +
        match[2] +
        (match[3] === "ocr" ? " · OCR" : "")
    : undefined;
}
