import { describe, expect, it } from "vitest";
import { aiContextLine, aiPage, aiPrompts } from "./aiPrompts";

const base = { projectName: "Shop", range: "最近 24 小时", environment: "production" };

describe("AI questions", () => {
  it("picks the page from the route", () => {
    expect(aiPage("/projects/p1/resources")).toBe("resources");
    expect(aiPage("/projects/p1/apis")).toBe("apis");
    expect(aiPage("/projects/p1/issues/fp")).toBe("issues");
    expect(aiPage("/performance")).toBe("performance");
    expect(aiPage("/projects/p1/sessions")).toBe("sessions");
    expect(aiPage("/projects/p1/overview/default")).toBe("default");
    expect(aiPage("/projects/p1/logs")).toBe("default");
  });

  it("asks three or four short questions per page without repeating the scope", () => {
    const seen = new Set<string>();
    for (const path of ["resources", "apis", "issues", "performance", "sessions", "overview"]) {
      const questions = aiPrompts({ ...base, pathname: `/projects/p1/${path}` });
      expect(questions.length, path).toBeGreaterThanOrEqual(3);
      expect(questions.length, path).toBeLessThanOrEqual(4);
      for (const question of questions) {
        expect(question.length, question).toBeLessThan(45);
        expect(question).not.toContain("Shop");
      }
      seen.add(questions[0]!);
    }
    expect(seen.size).toBe(6);
    expect(aiPrompts({ ...base, pathname: "/projects/p1/performance" })[0]).toContain("LCP");
  });

  it("starts with the open resource by its file name, and states the scope once", () => {
    const questions = aiPrompts({
      ...base,
      pathname: "/projects/p1/resources",
      resourceUrl: "https://cdn.example/assets/app.:hash.js",
    });
    expect(questions).toHaveLength(4);
    expect(questions[0]).toMatch(/^app\.:hash\.js /);
    expect(aiContextLine(base)).toBe("Shop · 最近 24 小时 · production");
    expect(aiContextLine({ ...base, environment: undefined })).toBe(
      "Shop · 最近 24 小时 · 全部环境",
    );
  });
});
