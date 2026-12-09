import { describe, expect, it } from "vitest";
import { upgradeCommand } from "./upgradeCommand";

describe("upgradeCommand", () => {
  it("runs the installed upgrade.sh once a deployment has it", () => {
    expect(upgradeCommand("v0.3.2", "v0.3.3", "compose")).toEqual({
      kind: "script",
      command: "./upgrade.sh --to 0.3.3",
    });
    expect(upgradeCommand("0.10.0", "v1.0.0", "compose")?.command).toBe("./upgrade.sh --to 1.0.0");
  });

  it("fetches, verifies and runs the bundle as one chain that stops at the first failure", () => {
    const command = upgradeCommand("v0.3.1", "v0.3.2", "compose");
    expect(command?.kind).toBe("bootstrap");
    const base = "https://github.com/open-rum/openrum/releases/download/v0.3.2";
    expect(command?.command.split("\n")).toEqual([
      `curl -fsSL -O ${base}/openrum-compose-0.3.2.tar.gz -O ${base}/SHA256SUMS && \\`,
      `  awk '$2 == "openrum-compose-0.3.2.tar.gz"' SHA256SUMS | sha256sum -c - && \\`,
      "  tar -xzf openrum-compose-0.3.2.tar.gz && \\",
      '  ./openrum-compose-0.3.2/upgrade.sh --install-dir "$PWD"',
    ]);
  });

  it("shows nothing outside single-host Compose", () => {
    expect(upgradeCommand("v0.3.2", "v0.3.3", "kubernetes")).toBeNull();
    expect(upgradeCommand("v0.3.2", "v0.3.3", undefined)).toBeNull();
  });

  it("never builds a command from an unexpected version", () => {
    expect(upgradeCommand("v0.3.2", "v0.3.3; rm -rf /", "compose")).toBeNull();
    expect(upgradeCommand("v0.3.2", "v0.4.0-rc.1", "compose")).toBeNull();
    expect(upgradeCommand("v0.3.2", undefined, "compose")).toBeNull();
    expect(upgradeCommand("development", "v0.3.3", "compose")).toBeNull();
    expect(
      upgradeCommand("v0.3.2-0.20261127101438-53432dde99d9+dirty", "v0.3.3", "compose"),
    ).toBeNull();
  });

  it("compares versions numerically and skips older or equal releases", () => {
    expect(upgradeCommand("v0.9.0", "v0.10.0", "compose")?.command).toBe(
      "./upgrade.sh --to 0.10.0",
    );
    expect(upgradeCommand("v0.3.3", "v0.3.3", "compose")).toBeNull();
    expect(upgradeCommand("v0.4.0", "v0.3.9", "compose")).toBeNull();
  });
});
