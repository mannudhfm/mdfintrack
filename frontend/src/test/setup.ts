import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(cleanup);

vi.stubGlobal(
  "ResizeObserver",
  class {
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }
    private callback: ResizeObserverCallback;
    observe(element: Element) {
      this.callback(
        [
          {
            target: element,
            contentRect: { width: 360, height: 200 },
          } as ResizeObserverEntry,
        ],
        this,
      );
    }
    unobserve() {}
    disconnect() {}
  },
);
