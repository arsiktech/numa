import { useRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useFocusTrap } from "./useFocusTrap";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("wraps Tab focus past controls disabled by an enclosing fieldset", () => {
  // jsdom has no layout. Treat all controls as visible to exercise disabled state.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue(
    [{ width: 1, height: 1 }] as unknown as DOMRectList
  );

  function PendingForm() {
    const panel = useRef<HTMLDivElement>(null);
    useFocusTrap(panel, true, () => {});

    return (
      <div ref={panel} role="dialog" tabIndex={-1}>
        <fieldset disabled>
          <input aria-label="Submitted amount" />
        </fieldset>
        <button type="button">Retry</button>
        <button type="button">Close</button>
        <fieldset disabled>
          <input aria-label="Submitted note" />
        </fieldset>
      </div>
    );
  }

  render(<PendingForm />);
  const first = screen.getByRole("button", { name: "Retry" });
  const last = screen.getByRole("button", { name: "Close" });

  last.focus();
  fireEvent.keyDown(last, { key: "Tab" });
  expect(first, "Tab should wrap to Retry, skipping the disabled amount").toHaveFocus();

  fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
  expect(last, "Shift+Tab should wrap to Close, skipping the disabled note").toHaveFocus();
});
