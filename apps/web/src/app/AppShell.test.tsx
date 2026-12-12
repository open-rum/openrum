// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "./AppShell";

const routerState = vi.hoisted(() => ({
  isLoading: false,
  resolvedLocation: { pathname: "/projects" },
}));

vi.mock("@tanstack/react-router", () => ({
  useRouterState: ({ select }: { select: (state: typeof routerState) => unknown }) =>
    select(routerState),
  Outlet: function PageDraft() {
    const [draft, setDraft] = useState("");
    return (
      <input
        aria-label="规则草稿"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
    );
  },
}));
afterEach(() => {
  cleanup();
  routerState.isLoading = false;
  vi.useRealTimers();
});
describe("project page isolation", () => {
  it("preserves an in-progress draft during ordinary renders and resets it when switching projects", () => {
    const page = (id: string) => <AppShell contentKey={id} navigation={null} statusBar={null} />;
    const view = render(page("p1"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "first project's rule" } });
    view.rerender(page("p1"));
    expect(screen.getByRole("textbox").getAttribute("value")).toBe("first project's rule");
    view.rerender(page("p2"));
    expect(screen.getByRole("textbox").getAttribute("value")).toBe("");
  });
});

it("cancels the loading announcement for a fast navigation and clears it when a slower route settles", () => {
  vi.useFakeTimers();
  const shell = () => <AppShell navigation={null} statusBar={null} />;
  const view = render(shell());
  const setNavigating = (isLoading: boolean) => {
    routerState.isLoading = isLoading;
    view.rerender(shell());
  };

  setNavigating(true);
  act(() => vi.advanceTimersByTime(50));
  setNavigating(false);
  act(() => vi.advanceTimersByTime(200));
  expect(screen.queryByRole("status")).toBeNull();

  setNavigating(true);
  act(() => vi.advanceTimersByTime(200));
  expect(screen.getByRole("status").textContent).toBe("正在加载页面…");
  setNavigating(false);
  expect(screen.queryByRole("status")).toBeNull();
});
