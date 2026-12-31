// Packs an npm package and installs the tarball into an empty project, the way a user would.
// The workspace hides a broken package: a private dependency such as @openrum/protocol
// resolves locally but not from npm, so only a clean install proves the tarball works.
// Usage: node scripts/release/verify-package.mjs packages/browser-sdk
// Run after `pnpm --filter <package> build`.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const directoryArgument = process.argv[2];
if (!directoryArgument)
  throw new Error("Usage: node scripts/release/verify-package.mjs <package directory>");
const packageDirectory = isAbsolute(directoryArgument)
  ? directoryArgument
  : resolve(root, directoryArgument);
const manifest = JSON.parse(readFileSync(join(packageDirectory, "package.json"), "utf8"));
const workspace = mkdtempSync(join(tmpdir(), "openrum-package-"));
const run = (command, args, options = {}) =>
  execFileSync(command, args, {
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
    ...options,
  });

// What each package must do once installed. `imports` run in plain Node; `types` is a
// TypeScript file that must compile against the installed declarations; `commands` run the
// installed bins.
const smoke = {
  "@openrum/browser": {
    // React and Vue are optional peers of the `/react` and `/vue` entries.
    alongside: ["react@19", "@types/react@19", "vue@3"],
    required: [
      "dist/index.js",
      "dist/index.d.ts",
      "dist/react.js",
      "dist/react.d.ts",
      "dist/vue.js",
      "dist/vue.d.ts",
      "dist/index.iife.js",
      "dist/loader.min.js",
    ],
    imports: [
      ["@openrum/browser", ["init", "parseOpenRUMDSN"]],
      ["@openrum/browser/react", ["ErrorBoundary", "captureReactError", "reactErrorHandler"]],
      ["@openrum/browser/vue", ["captureVueError"]],
    ],
    types:
      'import { init, type ClientOptions, type EventV1 } from "@openrum/browser";\nimport { ErrorBoundary, reactErrorHandler } from "@openrum/browser/react";\nimport { openRUMVue } from "@openrum/browser/vue";\nexport const probe: EventV1 | undefined = undefined;\nexport const options: ClientOptions = { dsn: "", beforeSend: (event, hint) => (hint.originalException ? event : null) };\nvoid init;\nvoid ErrorBoundary;\nvoid reactErrorHandler;\nvoid openRUMVue.install;\n',
  },
  "@openrum/react-native": {
    // React is an optional peer for `OpenRUMErrorBoundary`.
    alongside: ["react@19", "@types/react@19"],
    required: [
      "dist/index.js",
      "dist/index.cjs",
      "dist/index.d.ts",
      "dist/index.d.cts",
      "dist/navigation.js",
      "dist/navigation.cjs",
      "dist/navigation.d.ts",
      "dist/navigation.d.cts",
    ],
    imports: [
      [
        "@openrum/react-native",
        ["init", "captureException", "captureEvent", "trackScreen", "fromReactNative"],
      ],
      [
        "@openrum/react-native/navigation",
        ["createReactNavigationIntegration", "extractActiveRouteName"],
      ],
    ],
    types:
      'import { init, OpenRUMErrorBoundary, type ReactNativeClientOptions } from "@openrum/react-native";\nimport { createReactNavigationIntegration } from "@openrum/react-native/navigation";\nexport const options: ReactNativeClientOptions = { dsn: "", release: "1.0.0", dist: "ios-1" };\nvoid init;\nvoid OpenRUMErrorBoundary;\nvoid createReactNavigationIntegration;\n',
  },
  "@openrum/wechat-miniprogram": {
    required: ["dist/index.js", "dist/index.cjs", "dist/index.d.ts", "dist/index.d.cts"],
    imports: [
      [
        "@openrum/wechat-miniprogram",
        [
          "init",
          "captureException",
          "captureEvent",
          "trackScreen",
          "markScreenInteractive",
          "flush",
          "close",
        ],
      ],
    ],
    types:
      'import { init, trackScreen, type WeChatMiniProgramClientOptions } from "@openrum/wechat-miniprogram";\nexport const options: WeChatMiniProgramClientOptions = { dsn: "", release: "1.0.0" };\nvoid init;\nvoid trackScreen;\n',
  },
  "@openrum/sourcemap": {
    // `@openrum/sourcemap/vite` has `vite` as an optional peer; a Vite user always has it.
    alongside: ["vite@6", "@types/node@24"],
    required: ["dist/index.js", "dist/index.d.ts", "dist/vite.js", "dist/vite.d.ts"],
    imports: [
      ["@openrum/sourcemap", ["uploadSourceMaps", "normalizeUrlPrefix"]],
      ["@openrum/sourcemap/vite", ["openRUMSourceMaps"]],
    ],
    types:
      'import { uploadSourceMaps, type OpenRUMSourceMapOptions } from "@openrum/sourcemap";\nimport { openRUMSourceMaps } from "@openrum/sourcemap/vite";\nexport const options: OpenRUMSourceMapOptions | undefined = undefined;\nvoid uploadSourceMaps;\nvoid openRUMSourceMaps;\n',
  },
  "@openrum/cli": {
    required: ["dist/openrum.js"],
    commands: [
      ["openrum", ["--version"], (output) => output.trim() === manifest.version],
      ["openrum", ["sourcemaps", "upload", "--help"], (output) => output.includes("--project-id")],
    ],
  },
};

try {
  const checks = smoke[manifest.name];
  if (!checks) throw new Error(`No smoke test is defined for ${manifest.name}`);
  if (manifest.private)
    throw new Error(`${manifest.name} is marked private and cannot be published`);
  for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
    if (String(range).startsWith("workspace:"))
      throw new Error(
        `${name} is a workspace dependency; bundle it (tsup noExternal) and list it in devDependencies`,
      );
  }

  const packed = join(workspace, "packed");
  const consumer = join(workspace, "consumer");
  mkdirSync(packed);
  mkdirSync(consumer);
  run("pnpm", ["pack", "--pack-destination", packed], { cwd: packageDirectory });
  const tarball = join(packed, readdirSync(packed).find((file) => file.endsWith(".tgz")) ?? "");
  const listing = run("tar", ["-tzf", tarball]);
  for (const required of [...checks.required, "README.md"])
    if (!listing.includes(`package/${required}`)) throw new Error(`tarball is missing ${required}`);

  writeFileSync(
    join(consumer, "package.json"),
    JSON.stringify({ name: "consumer", type: "module" }),
  );
  run("npm", ["install", "--no-audit", "--no-fund", tarball, ...(checks.alongside ?? [])], {
    cwd: consumer,
  });

  for (const [specifier, names] of checks.imports ?? []) {
    run(
      "node",
      [
        "--input-type=module",
        "-e",
        `const m = await import(${JSON.stringify(specifier)}); for (const name of ${JSON.stringify(names)}) if (typeof m[name] !== "function") throw new Error(${JSON.stringify(specifier)} + " does not export " + name);`,
      ],
      { cwd: consumer },
    );
  }
  for (const [command, args, accepts] of checks.commands ?? []) {
    const output = run(join(consumer, "node_modules", ".bin", command), args, { cwd: consumer });
    if (!accepts(output))
      throw new Error(
        `\`${command} ${args.join(" ")}\` printed unexpected output: ${output.slice(0, 200)}`,
      );
  }
  if (checks.types) {
    writeFileSync(join(consumer, "check.ts"), checks.types);
    run(
      "npx",
      [
        "--yes",
        "--package=typescript@5",
        "tsc",
        "--noEmit",
        "--strict",
        "--module",
        "nodenext",
        "--moduleResolution",
        "nodenext",
        "check.ts",
      ],
      { cwd: consumer },
    );
  }
  console.log(
    `${manifest.name}@${manifest.version} installs from its tarball and works as a user would use it.`,
  );
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
