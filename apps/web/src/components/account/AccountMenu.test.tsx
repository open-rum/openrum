// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { AccountMenu } from "./AccountMenu";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    ...rest
  }: {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
  } & AnchorHTMLAttributes<HTMLAnchorElement>) => {
    const href = params
      ? Object.entries(params).reduce(
          (acc, [key, value]) => acc.replace(`$${key}`, encodeURIComponent(value)),
          to,
        )
      : to;
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  },
}));

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

async function renderMenu(props: Partial<Parameters<typeof AccountMenu>[0]> = {}) {
  const user = userEvent.setup();
  render(
    <ThemeProvider>
      <AccountMenu
        userId="u1"
        displayName="Ada"
        email="ada@example.com"
        signingOut={false}
        onSignOut={() => undefined}
        {...props}
      />
    </ThemeProvider>,
  );
  await user.click(screen.getByRole("button", { name: "打开账户菜单" }));
}

it("shows a short version label without build metadata", async () => {
  await renderMenu({
    version: {
      currentVersion: "v0.1.4-0.20261127101438-53432dde99d9+dirty",
      checkEnabled: true,
    },
  });
  const row = screen.getByLabelText("当前版本 v0.1.4");
  expect(row.textContent).toContain("v0.1.4");
  expect(row.textContent).not.toContain("+dirty");
});

it("links the version row to instance settings when an upgrade is available", async () => {
  await renderMenu({
    showInstanceSettings: true,
    version: {
      currentVersion: "v0.1.2",
      checkEnabled: true,
      updateAvailable: true,
      latestVersion: "v0.1.4",
      checkStatus: "ok",
    },
  });
  const upgrade = screen.getByText("可升级").closest("a");
  expect(upgrade?.getAttribute("href")).toBe("/settings/instance");
  expect(upgrade?.textContent).toContain("v0.1.2");
});

it("hides the upgrade badge for ordinary members", async () => {
  await renderMenu({
    version: {
      currentVersion: "v0.1.2",
      checkEnabled: true,
      updateAvailable: true,
      latestVersion: "v0.1.4",
      checkStatus: "ok",
    },
  });
  expect(screen.queryByText("可升级")).toBeNull();
});

it("links the Docs menu item to the API-resolved documentation URL", async () => {
  await renderMenu({
    version: {
      currentVersion: "v0.1.4",
      checkEnabled: true,
      docsUrl: "https://openrum.netlify.app/docs",
    },
  });
  const docsLink = screen.getByText("Docs").closest("a");
  expect(docsLink?.getAttribute("href")).toBe("https://openrum.netlify.app/zh/docs/");
  expect(docsLink?.getAttribute("target")).toBe("_blank");
});
