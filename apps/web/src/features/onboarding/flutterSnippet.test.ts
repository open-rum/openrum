import { expect, it } from "vitest";
import { integrationSnippet } from "./sdkSnippets";

it("escapes Dart interpolation and string delimiters in Flutter configuration", () => {
  const snippet = integrationSnippet("flutter", null, 'qa"${token}\n');
  expect(snippet).toContain('environment: "qa\\"\\${token}\\n"');
});
