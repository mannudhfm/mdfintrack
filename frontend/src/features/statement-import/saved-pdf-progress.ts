import type { ReviewRow } from "./import-review";
import type { SavedPdfEdit, SavedPdfProgress } from "./saved-pdf-contract";

export function savedEdits(rows: ReviewRow[], sourceRows: ReviewRow[]) {
  const source = new Map(sourceRows.map((row) => [row.rowId, row]));
  return rows.flatMap((row): SavedPdfEdit[] => {
    const base = source.get(row.rowId);
    const anchor = row.sourceAnchor;
    if (!base || !anchor) return [];
    const {
      rowId,
      selected,
      excluded,
      classStatus,
      type,
      categoryId,
      subcategoryId,
      eventId,
      counterpartId,
      originalId,
      rememberMerchant,
      keepSeparate,
    } = row;
    const merchant = row.merchant !== base.merchant ? row.merchant : undefined;
    if (
      !selected &&
      !excluded &&
      !base.selected &&
      !merchant &&
      classStatus === base.classStatus &&
      type === base.type &&
      categoryId === base.categoryId &&
      subcategoryId === base.subcategoryId &&
      eventId === base.eventId &&
      counterpartId === base.counterpartId &&
      originalId === base.originalId &&
      !rememberMerchant &&
      !keepSeparate
    )
      return [];
    return [
      {
        rowId,
        anchor,
        selected,
        excluded,
        classStatus,
        type,
        categoryId,
        subcategoryId,
        eventId,
        counterpartId,
        originalId,
        rememberMerchant,
        keepSeparate,
        merchant,
      },
    ];
  });
}

export function restoreSavedEdits(
  fresh: ReviewRow[],
  progress: SavedPdfProgress,
  revision: number,
) {
  const edits = new Map(progress.edits.map((edit) => [edit.rowId, edit]));
  return fresh.map((row): ReviewRow => {
    const edit = edits.get(row.rowId);
    if (!edit || edit.anchor !== row.sourceAnchor)
      return { ...row, selected: false };
    const { anchor, merchant, ...choices } = edit;
    void anchor;
    return {
      ...row,
      ...choices,
      merchant: merchant ?? row.merchant,
      keepSeparate: progress.reviewRevision === revision && edit.keepSeparate,
      suggestion:
        edit.classStatus === "Reviewed"
          ? {
              merchant: merchant ?? row.merchant,
              source: "User selection",
              reason: "Restored your saved classification.",
              reliability: "High",
              reviewRequired: false,
            }
          : row.suggestion,
    };
  });
}
