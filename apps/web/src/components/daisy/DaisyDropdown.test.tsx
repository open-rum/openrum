// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DaisyDropdown } from "./DaisyDropdown";

function renderDropdowns(onAction = vi.fn()) {
  render(
    <>
      <DaisyDropdown label="First dropdown" trigger="First">
        {(close) => (
          <li>
            <button
              type="button"
              onClick={() => {
                close();
                onAction();
              }}
            >
              Apply
            </button>
          </li>
        )}
      </DaisyDropdown>
      <DaisyDropdown label="Second dropdown" trigger="Second">
        {() => (
          <li>
            <button type="button">Another action</button>
          </li>
        )}
      </DaisyDropdown>
      <button type="button">Outside</button>
    </>,
  );
  return {
    first: screen.getByRole("button", { name: "First dropdown" }),
    second: screen.getByRole("button", { name: "Second dropdown" }),
    outside: screen.getByRole("button", { name: "Outside" }),
    onAction,
  };
}

afterEach(cleanup);

describe("DaisyDropdown", () => {
  it("only mounts actions while open and unmounts them on repeat activation", async () => {
    const user = userEvent.setup();
    const { first } = renderDropdowns();
    const action = () => screen.queryByRole("button", { name: "Apply", hidden: true });
    expect(action()).toBeNull();
    expect(first.getAttribute("aria-expanded")).toBe("false");

    await user.click(first);
    expect(action()).not.toBeNull();
    expect(first.getAttribute("aria-expanded")).toBe("true");

    await user.click(first);
    expect(action()).toBeNull();
    expect(first.getAttribute("aria-expanded")).toBe("false");
  });

  it("restores trigger focus after Escape and an action that closes the panel", async () => {
    const user = userEvent.setup();
    const { first, onAction } = renderDropdowns();
    first.focus();
    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Apply" }));

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(first));

    await user.keyboard("{Enter}{Enter}");
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it("keeps focus on an outside target and switches between triggers in one click", async () => {
    const user = userEvent.setup();
    const { first, outside, second } = renderDropdowns();
    await user.click(first);
    await user.click(outside);
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(outside));

    await user.click(first);
    await user.click(second);
    expect(screen.queryByRole("dialog", { name: "First dropdown", hidden: true })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Second dropdown" })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Another action" })),
    );
  });
});
