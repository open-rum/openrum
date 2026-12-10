// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AIAnalysisButton } from "./AIAnalysisButton";

afterEach(cleanup);

it("is an icon-only trigger with an accessible name", () => {
  render(<AIAnalysisButton projectId="p1" projectName="Shop" pathname="/projects/p1/apis" />);
  const trigger = screen.getByRole("button", { name: "AI 分析（MCP）" });
  expect(trigger.textContent).toBe("");
  expect(trigger.getAttribute("title")).toContain("MCP");
  expect(trigger.querySelector("svg")).not.toBeNull();
});
