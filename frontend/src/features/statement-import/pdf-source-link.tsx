import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";

export function PdfSourceLink({
  file,
  page,
}: {
  file: File | string;
  page: number;
}) {
  const preview = useRef<string>(undefined);
  useEffect(
    () => () => {
      if (preview.current) URL.revokeObjectURL(preview.current);
      preview.current = undefined;
    },
    [file],
  );

  if (typeof file === "string")
    return (
      <Button asChild variant="ghost">
        <a
          href={file + "#page=" + page}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open PDF at page {page}
        </a>
      </Button>
    );
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={() => {
        preview.current ??= URL.createObjectURL(
          file.slice(0, file.size, "application/pdf"),
        );
        window.open(
          `${preview.current}#page=${page}`,
          "_blank",
          "noopener,noreferrer",
        );
      }}
    >
      Open PDF at page {page}
    </Button>
  );
}
