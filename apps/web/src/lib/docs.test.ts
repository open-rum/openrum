import { afterEach, expect, it } from "vitest";
import { docsUrl, setRuntimeDocsUrl } from "./docs";

afterEach(() => {
  setRuntimeDocsUrl(undefined);
});

it("localizes standard /docs base URLs and preserves custom bases", () => {
  expect(docsUrl("", "zh", "https://openrum.netlify.app/docs")).toBe(
    "https://openrum.netlify.app/zh/docs/",
  );
  expect(docsUrl("self-hosting/upgrades/", "en", "https://openrum.netlify.app/docs")).toBe(
    "https://openrum.netlify.app/docs/self-hosting/upgrades/",
  );
  expect(docsUrl("", "zh", "https://docs.internal.example")).toBe("https://docs.internal.example/");
});

it("falls back to the current public docs host when no override is configured", () => {
  expect(docsUrl()).toBe("https://openrum.netlify.app/zh/docs/");
  expect(docsUrl("self-hosting/upgrades/")).toBe(
    "https://openrum.netlify.app/zh/docs/self-hosting/upgrades/",
  );
});

it("uses runtime docs URL when provided by the API", () => {
  setRuntimeDocsUrl("https://openrum.netlify.app/docs");
  expect(docsUrl("sdk/source-maps/")).toBe("https://openrum.netlify.app/zh/docs/sdk/source-maps/");
});
