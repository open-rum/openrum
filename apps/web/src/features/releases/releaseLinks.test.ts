import { describe, expect, it } from "vitest";
import { parseStackFrameInput, readReleasePreselection, releaseUploadPath } from "./releaseLinks";

describe("parseStackFrameInput", () => {
  it("parses Chrome, Firefox/Safari and bare URL stack frames including ports and query strings", () => {
    expect(
      parseStackFrameInput("  at checkout (https://shop.example.com/assets/app.js:1:48213) "),
    ).toEqual({
      url: "https://shop.example.com/assets/app.js",
      line: "1",
      column: "48213",
    });

    expect(parseStackFrameInput("checkout@http://127.0.0.1:4173/static/app.js?v=2:12:34")).toEqual({
      url: "http://127.0.0.1:4173/static/app.js?v=2",
      line: "12",
      column: "34",
    });

    expect(parseStackFrameInput("https://cdn.example.com/index.js:3:9")).toEqual({
      url: "https://cdn.example.com/index.js",
      line: "3",
      column: "9",
    });
  });

  it("returns null for plain URLs without line and column", () => {
    expect(parseStackFrameInput("https://shop.example.com/assets/app.js")).toBeNull();
    expect(parseStackFrameInput("http://127.0.0.1:4173/assets/app.js")).toBeNull();
    expect(parseStackFrameInput("")).toBeNull();
  });
});

describe("releaseUploadPath and readReleasePreselection", () => {
  it("round-trips release, dist and sample frame query parameters", () => {
    const href = releaseUploadPath("proj-1", "web@1.2.3", "cdn", {
      url: "https://shop.example.com/assets/app.js",
      line: "42",
      column: "7",
    });
    const search = href.slice(href.indexOf("?"));
    expect(readReleasePreselection(search)).toEqual({
      version: "web@1.2.3",
      dist: "cdn",
      sampleFrame: {
        url: "https://shop.example.com/assets/app.js",
        line: "42",
        column: "7",
      },
    });
  });
});
