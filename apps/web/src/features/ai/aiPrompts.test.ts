import { describe, expect, it } from "vitest";
import { aiPage, aiPrompts } from "./aiPrompts";

const base = { projectName: "Shop", range: "最近 24 小时", environment: "production" };

describe("AI prompts", () => {
  it("picks the page from the route", () => {
    expect(aiPage("/projects/p1/resources")).toBe("resources");
    expect(aiPage("/projects/p1/apis")).toBe("apis");
    expect(aiPage("/projects/p1/issues/fp")).toBe("issues");
    expect(aiPage("/performance")).toBe("performance");
    expect(aiPage("/projects/p1/sessions")).toBe("sessions");
    expect(aiPage("/projects/p1/overview/default")).toBe("default");
    expect(aiPage("/projects/p1/logs")).toBe("default");
  });

  it("offers three or four questions that name the project, window and environment", () => {
    for (const path of [
      "resources",
      "apis",
      "issues",
      "performance",
      "sessions",
      "overview",
      "logs",
      "analytics",
    ]) {
      const prompts = aiPrompts({ ...base, pathname: `/projects/p1/${path}` });
      expect(prompts.length, path).toBeGreaterThanOrEqual(3);
      expect(prompts.length, path).toBeLessThanOrEqual(4);
      for (const item of prompts) {
        expect(item.prompt).toContain("OpenRUM 项目「Shop」最近 24 小时（production 环境）");
      }
    }
    expect(
      aiPrompts({ ...base, environment: undefined, pathname: "/projects/p1/apis" })[0]?.prompt,
    ).toContain("（全部环境）");
  });

  it("asks about the resource open in the drawer first", () => {
    const url = "https://cdn.example/app.:hash.js";
    const prompts = aiPrompts({ ...base, pathname: "/projects/p1/resources", resourceUrl: url });
    expect(prompts).toHaveLength(4);
    expect(prompts[0]?.prompt).toContain(url);
    expect(
      aiPrompts({ ...base, pathname: "/projects/p1/resources" }).some((item) =>
        item.prompt.includes("缓存命中率"),
      ),
    ).toBe(true);
    expect(aiPrompts({ ...base, pathname: "/projects/p1/performance" })[0]?.prompt).toContain(
      "LCP",
    );
  });
});
