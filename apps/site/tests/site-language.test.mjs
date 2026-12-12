import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const source = await readFile(
  new URL("../src/components/SiteLanguage.astro", import.meta.url),
  "utf8",
);
const script = source.match(/<script is:inline>([\s\S]*?)<\/script>/)[1];
function visit(
  pathname,
  {
    saved,
    languages = ["zh-Hans", "en"],
    language = "en",
    userAgent = "Browser",
    blocked = false,
  } = {},
) {
  let destination;
  let click;
  runInNewContext(script, {
    navigator: { languages, language, userAgent },
    location: {
      pathname,
      search: "?ref=home",
      hash: "#faq",
      replace(url) {
        destination = url;
      },
    },
    localStorage: {
      getItem(key) {
        if (blocked) throw Error("blocked");
        assert.equal(key, "openrum-site-language");
        return saved;
      },
      setItem(key, value) {
        if (blocked) throw Error("blocked");
        assert.equal(key, "openrum-site-language");
        saved = value;
      },
    },
    document: {
      addEventListener(type, handler) {
        assert.equal(type, "click");
        click = handler;
      },
    },
  });
  return {
    destination,
    choose(siteLanguage) {
      click({
        target: {
          closest(selector) {
            assert.equal(selector, "a[data-site-language]");
            return { dataset: { siteLanguage } };
          },
        },
      });
      return saved;
    },
  };
}
test("only Chinese-first visitors to the default home are redirected automatically", () => {
  assert.equal(visit("/").destination, "/zh/?ref=home#faq");
  assert.equal(visit("/", { languages: [], language: "zh-TW" }).destination, "/zh/?ref=home#faq");
  assert.equal(visit("/", { languages: ["en-US", "zh"], language: "zh" }).destination, undefined);
  assert.equal(visit("/zh/", { languages: ["en"] }).destination, undefined);
  for (const userAgent of ["Googlebot", "ExampleCrawler", "Spider"])
    assert.equal(visit("/", { userAgent }).destination, undefined);
});
test("manual choices from docs or home override detection on both home routes only", () => {
  const en = visit("/zh/docs/start/").choose("en");
  assert.equal(en, "en");
  assert.equal(visit("/", { saved: en }).destination, undefined);
  assert.equal(visit("/zh/", { saved: en }).destination, "/?ref=home#faq");
  const zh = visit("/", { saved: en }).choose("zh");
  assert.equal(zh, "zh");
  assert.equal(visit("/", { saved: zh, languages: ["en"] }).destination, "/zh/?ref=home#faq");
  assert.equal(visit("/zh/", { saved: zh }).destination, undefined);
  for (const path of ["/docs/", "/docs/start/", "/zh/docs/start/"])
    for (const saved of [en, zh, undefined])
      assert.equal(visit(path, { saved }).destination, undefined);
});
test("blocked storage leaves navigation to the original links", () => {
  const page = visit("/", { blocked: true });
  assert.equal(page.destination, undefined);
  assert.doesNotThrow(() => page.choose("en"));
});
