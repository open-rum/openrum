// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { analysisSession } from "./analysisSession";
import { newReport } from "./eventReport";
import { demo } from "./reportLabels";

const name = "event_a";
const blank = newReport("custom", name);
const report = { ...blank, fields: [{ id: "device" }, { id: "count" }], rank: "device" };
const first = { id: "a", favorite: false, revision: 1, report };
const second = { ...first, id: "b" };
const params = (q = "") => new URLSearchParams("eventKind=custom&eventName=" + name + "&" + q);
const session = analysisSession("account.project", "custom", name);
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it("inherits only user-chosen dimensions and filters without writing to a saved report", () => {
  const group = demo ? "psp" : "property:psp";
  const reason = demo ? "reason" : "property:reason";
  const saved = [{ ...first, favorite: true }];
  expect(
    session.start(params("detailGroup=property:psp&detailAttr.reason=Timeout"), saved),
  ).toMatchObject({
    base: undefined,
    setup: false,
    dirty: true,
    report: {
      rank: group,
      fields: [{ id: group }, { id: "count" }, { id: "users" }, { id: "sessions" }],
      filters: { [reason]: "Timeout" },
    },
  });
  expect(session.start(params("detailAttr.reason=Timeout"), saved)).toMatchObject({
    setup: false,
    report: { rank: "country", filters: { [reason]: "Timeout" } },
  });
  expect(session.start(params("detailGroup=source"), saved).report.rank).toBe("source");
  expect(session.start(params(), []).report).toEqual(blank);
});

it("prefers explicit links, then favorites, recent and available reports", () => {
  session.remember("b");
  expect(session.start(params(), [first, second]).base?.id).toBe("b");
  const saved = [{ ...first, favorite: true }, second];
  expect(session.start(params(), saved).base?.id).toBe("a");
  expect(session.start(params("report=b"), saved).base?.id).toBe("b");
  expect(session.start(params("new=1"), saved)).toMatchObject({
    base: undefined,
    setup: false,
    report: blank,
  });
  expect(session.start(params(), [first]).base?.id).toBe("a");
});
it("recovers an unfinished field picker only in this user, project and event", () => {
  session.store(undefined, report, true);
  expect(session.start(params(), [first])).toMatchObject({ setup: true, dirty: true, report });
  expect(analysisSession("other.project", "custom", name).start(params(), []).dirty).toBe(false);
  expect(analysisSession("account.project", "custom", "event_b").start(params(), []).dirty).toBe(
    false,
  );
  session.clear("");
  expect(session.start(params(), []).dirty).toBe(false);
});
it("restores temporary changes without overwriting a newer server revision", () => {
  session.store(first, { ...report, chart: "donut", filters: { device: "Mobile" } }, false);
  expect(session.start(params(), [first])).toMatchObject({
    setup: false,
    dirty: true,
    report: { chart: "donut", filters: { device: "Mobile" } },
  });
  expect(session.start(params(), [{ ...first, revision: 2 }]).dirty).toBe(false);
  expect(session.start(params(), []).dirty).toBe(false);
  session.clear("a");
  expect(session.start(params(), [first]).dirty).toBe(false);
});
