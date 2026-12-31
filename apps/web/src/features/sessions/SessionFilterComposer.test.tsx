// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { SDKPlatform } from "@/lib/api/projects";
import type { SessionFilters, SessionsResponse } from "@/lib/api/sessions";
import { SessionFilterComposer } from "./SessionFilterComposer";

const initialFilters: SessionFilters = {
  projectId: "11111111-1111-4111-8111-111111111111",
  from: new Date("2026-09-12T00:00:00.000Z"),
  to: new Date("2026-09-13T00:00:00.000Z"),
  signal: "all",
  sort: "latest",
  page: 1,
};

const facets: SessionsResponse["facets"] = {
  environments: [],
  releases: [{ value: "web@0.1.0", sessions: 12 }],
  browsers: [{ value: "Chrome", sessions: 10 }],
  deviceTypes: [{ value: "mobile", sessions: 8 }],
  countries: [{ value: "JP", sessions: 6 }],
};

afterEach(cleanup);

function Harness({ platform }: { platform?: SDKPlatform }) {
  const [filters, setFilters] = useState(initialFilters);
  return (
    <>
      <SessionFilterComposer
        sdkPlatform={platform}
        filters={filters}
        facets={facets}
        onChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
      />
      <output aria-label="q">{filters.q ?? ""}</output>
    </>
  );
}

describe("session filter composer", () => {
  it("focuses and opens with / outside editable controls", async () => {
    render(<Harness />);
    const search = screen.getByRole("combobox", { name: "搜索会话" });

    fireEvent.keyDown(window, { key: "/" });

    await waitFor(() => expect(document.activeElement).toBe(search));
    expect(screen.getByRole("listbox", { name: "可添加的条件" })).toBeTruthy();
  });

  it("does not steal focus when / is typed in another input", () => {
    render(
      <>
        <input aria-label="另一个输入框" />
        <Harness />
      </>,
    );
    const otherInput = screen.getByRole("textbox", { name: "另一个输入框" });
    otherInput.focus();

    fireEvent.keyDown(otherInput, { key: "/" });

    expect(document.activeElement).toBe(otherInput);
    expect(screen.queryByRole("listbox", { name: "可添加的条件" })).toBeNull();
  });

  it("writes a chosen field and value into the query text", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = screen.getByRole("combobox", { name: "搜索会话" }) as HTMLInputElement;

    await user.click(box);
    await user.click(screen.getByRole("option", { name: /国家 \/ 地区/ }));
    expect(box.value).toBe("country:");
    await user.click(screen.getByRole("option", { name: /JP/ }));

    expect(box.value).toBe("country:JP ");
    expect(screen.getByRole("status", { name: "q" }).textContent).toBe("country:JP");
  });

  it("combines a signal with typed filters, and clears replay separately from query text", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = screen.getByRole("combobox", { name: "搜索会话" }) as HTMLInputElement;
    await user.type(box, "browser:Chrome{Enter}");
    const menu = screen.getByRole("button", { name: "会话筛选" });
    await user.click(menu);
    await user.click(screen.getByRole("checkbox", { name: "含错误" }));
    expect(box.value).toBe("browser:Chrome AND errors:>0");
    await user.click(screen.getByRole("checkbox", { name: "含回放" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "清空查询" }));
    await user.click(menu);
    const replay = screen.getByRole("checkbox", { name: "含回放" }) as HTMLInputElement;
    expect(replay.checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(replay.checked).toBe(false);
    expect(box.value).toBe("");
  });

  it("keeps selections across inline dimension switches and drops the previous value search", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "会话筛选" }));
    const browser = screen.getByRole("button", { name: "浏览器" });
    await user.click(browser);
    await user.type(screen.getByRole("searchbox", { name: "搜索浏览器" }), "chr");
    await user.click(screen.getByRole("checkbox", { name: "Chrome" }));
    await user.click(screen.getByRole("checkbox", { name: "含错误" }));
    await user.click(screen.getByRole("button", { name: "版本" }));
    expect(screen.queryByRole("searchbox", { name: "搜索浏览器" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "web@0.1.0" }));
    expect(screen.getByRole("status", { name: "q" }).textContent).toBe(
      "browser:Chrome AND errors:>0 AND release:web@0.1.0",
    );
    await user.click(browser);
    expect((screen.getByRole("checkbox", { name: "Chrome" }) as HTMLInputElement).checked).toBe(
      true,
    );
    await user.click(browser);
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it.each(["ios", "android", "react-native", "wechat-miniprogram"] as const)(
    "keeps browser-only conditions out of both menus for %s",
    async (platform) => {
      const user = userEvent.setup();
      render(<Harness platform={platform} />);
      await user.click(screen.getByRole("button", { name: "会话筛选" }));
      expect(screen.queryByRole("checkbox", { name: "含回放" })).toBeNull();
      expect(screen.queryByRole("checkbox", { name: "体验较差" })).toBeNull();
      expect(screen.queryByRole("button", { name: "浏览器" })).toBeNull();
      expect(Boolean(screen.queryByRole("button", { name: "访问场景值" }))).toBe(
        platform === "wechat-miniprogram",
      );
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("combobox", { name: "搜索会话" }));
      expect(screen.queryByRole("option", { name: /browser|poor_vitals/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "桌面端" })).toBeNull();
      await user.click(
        screen.getByRole("option", {
          name: platform === "wechat-miniprogram" ? /微信版本/ : /机型/,
        }),
      );
      const box = screen.getByRole("combobox", { name: "搜索会话" }) as HTMLInputElement;
      expect(box.value).toBe(
        platform === "wechat-miniprogram"
          ? "attributes.tag.wx.version:"
          : "attributes.device.model:",
      );
    },
  );

  it("replaces a device shortcut without duplicating the field", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("combobox", { name: "搜索会话" }));
    await user.click(screen.getByRole("button", { name: "移动端" }));
    expect(screen.getByRole("status", { name: "q" }).textContent).toBe("device:mobile");
    await user.click(screen.getByRole("combobox", { name: "搜索会话" }));
    await user.click(screen.getByRole("button", { name: "桌面端" }));
    expect(screen.getByRole("status", { name: "q" }).textContent).toBe("device:desktop");
  });
});
