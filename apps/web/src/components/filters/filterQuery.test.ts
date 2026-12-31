import { expect, it } from "vitest";
import { queryTerms } from "@/lib/search/query";
import { queryDimension } from "./filterQuery";

it("edits a facet in place without rewriting exclusions, partial matches or quoted text", () => {
  const q = '!browser:Edge AND "checkout failed" AND browser:Safari AND route:/shop/*';
  const browsers = queryDimension(queryTerms(q), "browser");
  expect(browsers.values).toEqual(["Safari"]);
  const both = browsers.toggle("Chrome");
  expect(both).toBe(
    '!browser:Edge AND "checkout failed" AND browser:[Safari,Chrome] AND route:/shop/*',
  );
  expect(queryDimension(queryTerms(both!), "browser").toggle("Chrome")).toBe(q);
  expect(queryDimension(queryTerms(q), "route").values).toEqual([]);
});

it("round trips quoted paths, legacy field names and the last selection", () => {
  const route = queryDimension(['page:"/shop sale"'], "route");
  expect(route.values).toEqual(["/shop sale"]);
  const two = route.toggle("/sale,2026");
  expect(queryDimension(queryTerms(two!), "route").values).toEqual(["/shop sale", "/sale,2026"]);
  expect(route.toggle("/shop sale")).toBeUndefined();
  expect(queryDimension(["deviceType:mobile"], "device").toggle("desktop")).toBe(
    "device:[mobile,desktop]",
  );
});

it("edits method lists and legacy field aliases without dropping the other filters", () => {
  const methods = queryDimension(
    queryTerms("method:[GET,POST] AND url:/orders AND !method:PUT"),
    "method",
  );
  expect(methods.toggle("POST")).toBe("method:GET AND url:/orders AND !method:PUT");
  expect(queryDimension(queryTerms(methods.toggle("PATCH")!), "endpoint").toggle("/orders")).toBe(
    "method:[GET,POST,PATCH] AND !method:PUT",
  );
  expect(
    queryDimension(queryTerms("is:unresolved AND type:TypeError"), "error.type").toggle("Error"),
  ).toBe("is:unresolved AND error.type:[TypeError,Error]");
});
