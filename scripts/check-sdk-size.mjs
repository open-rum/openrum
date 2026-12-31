import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";

const configPath = "packages/browser-sdk/size-limit.json";
const config = JSON.parse(readFileSync(configPath, "utf8"));

if (!Number.isInteger(config.maxBytes) || config.maxBytes <= 0) {
  throw new Error("browser SDK maxBytes must be a positive integer");
}

const packageExists = existsSync("packages/browser-sdk/package.json");
const artifacts = [config.artifact, config.iifeArtifact];
if (artifacts.some((artifact) => typeof artifact !== "string" || !artifact)) {
  throw new Error("browser SDK artifact paths must be non-empty strings");
}
const missing = artifacts.filter((artifact) => !existsSync(artifact));
if (packageExists && missing.length > 0) {
  throw new Error(`browser SDK package exists but ${missing.join(", ")} was not built`);
}
if (missing.length > 0) {
  console.log(`Browser SDK placeholder budget validated: ${config.maxBytes} bytes`);
  process.exit(0);
}

// The ESM entries share their code through chunks, so an entry's size is the
// entry together with every chunk it statically imports.
function withChunks(artifact, seen = new Set()) {
  if (seen.has(artifact)) return "";
  seen.add(artifact);
  const source = readFileSync(artifact, "utf8");
  const chunks = [...source.matchAll(/from\s*"(\.\/[^"]+)"/g)].map((match) =>
    withChunks(join(dirname(artifact), match[1]), seen),
  );
  return source + chunks.join("");
}

for (const artifact of artifacts) {
  const bytes = gzipSync(withChunks(artifact), { level: 9 }).byteLength;
  if (bytes > config.maxBytes) {
    throw new Error(`${artifact} gzip is ${bytes} bytes; budget is ${config.maxBytes} bytes`);
  }
  console.log(`${artifact} gzip size: ${bytes}/${config.maxBytes} bytes`);
}

// Framework entries are reported on their own: what an app adds on top of the main entry.
for (const entry of config.frameworkArtifacts ?? []) {
  if (!existsSync(entry)) throw new Error(`${entry} was not built`);
  const bytes = gzipSync(readFileSync(entry), { level: 9 }).byteLength;
  console.log(`${entry} gzip size beyond the main entry: ${bytes} bytes`);
}

const iifeSource = readFileSync(config.iifeArtifact, "utf8");
const sandbox = {};
runInNewContext(iifeSource, sandbox);
for (const method of ["init", "captureEvent", "setUser", "setTag", "addBreadcrumb", "close"]) {
  if (typeof sandbox.OpenRUM?.[method] !== "function") {
    throw new Error(`${config.iifeArtifact} does not expose OpenRUM.${method}()`);
  }
}

// The loader snippet is inlined in <head>, so its budget is on minified bytes, and
// the docs must carry exactly what the build produces.
const loaderSource = readFileSync(config.loaderArtifact, "utf8").trim();
const loaderBytes = Buffer.byteLength(loaderSource);
if (loaderBytes > config.loaderMaxBytes) {
  throw new Error(
    `${config.loaderArtifact} is ${loaderBytes} bytes; budget is ${config.loaderMaxBytes} bytes`,
  );
}
console.log(
  `${config.loaderArtifact} size: ${loaderBytes}/${config.loaderMaxBytes} bytes, gzip ${gzipSync(loaderSource, { level: 9 }).byteLength} bytes`,
);
for (const page of config.loaderDocs ?? []) {
  if (!readFileSync(page, "utf8").includes(loaderSource)) {
    throw new Error(`${page} does not contain the current ${config.loaderArtifact}`);
  }
}

// The snippet queues a call, and the bundle loaded after it takes over and stops listening.
const listeners = new Set();
const loaderWindow = {
  addEventListener: (type, listener) => listeners.add(`${type}:${typeof listener}`),
  removeEventListener: (type, listener) => listeners.delete(`${type}:${typeof listener}`),
};
loaderWindow.window = loaderWindow;
runInNewContext(loaderSource, loaderWindow);
loaderWindow.OpenRUM.setTag("probe", "1");
if (loaderWindow.OpenRUM.q?.length !== 1 || listeners.size !== 2) {
  throw new Error(`${config.loaderArtifact} does not queue calls and listen for errors`);
}
runInNewContext(iifeSource, loaderWindow);
if (typeof loaderWindow.OpenRUM.getClient !== "function" || listeners.size !== 0) {
  throw new Error(`${config.iifeArtifact} does not take over from the loader snippet`);
}

const packageVersion = JSON.parse(
  readFileSync("packages/browser-sdk/package.json", "utf8"),
).version;
const protocolSource = readFileSync("packages/protocol/src/dsn.ts", "utf8");
const handlerSource = readFileSync("services/api/internal/handlers/browser_sdk.go", "utf8");
if (!protocolSource.includes(`OPENRUM_BROWSER_SDK_VERSION = "${packageVersion}"`)) {
  throw new Error("Browser SDK package version and protocol CDN path have drifted");
}
if (!new RegExp(`BrowserSDKVersion\\s*=\\s*"${packageVersion}"`).test(handlerSource)) {
  throw new Error("Browser SDK package version and API CDN path have drifted");
}
const publicPath = `/sdk/browser/${packageVersion}/openrum.min.js`;
if (
  !protocolSource.includes("/sdk/browser/${OPENRUM_BROWSER_SDK_VERSION}/openrum.min.js") ||
  !new RegExp(`BrowserSDKPublicPath\\s*=\\s*"${publicPath.replaceAll("/", "\\/")}"`).test(
    handlerSource,
  )
) {
  throw new Error("Browser SDK protocol and served public path have drifted");
}
console.log(`Browser SDK IIFE global and versioned path validated: ${packageVersion}`);

const wxmpConfigPath = "packages/wechat-miniprogram-sdk/size-limit.json";
if (existsSync(wxmpConfigPath)) {
  const wxmpConfig = JSON.parse(readFileSync(wxmpConfigPath, "utf8"));
  if (!Number.isInteger(wxmpConfig.maxBytes) || wxmpConfig.maxBytes <= 0) {
    throw new Error("WeChat Mini Program SDK maxBytes must be a positive integer");
  }
  const wxmpArtifacts = [wxmpConfig.artifact, wxmpConfig.cjsArtifact];
  if (wxmpArtifacts.some((artifact) => typeof artifact !== "string" || !artifact)) {
    throw new Error("WeChat Mini Program SDK artifact paths must be non-empty strings");
  }
  const wxmpMissing = wxmpArtifacts.filter((artifact) => !existsSync(artifact));
  if (existsSync("packages/wechat-miniprogram-sdk/package.json") && wxmpMissing.length > 0) {
    throw new Error(
      `WeChat Mini Program SDK package exists but ${wxmpMissing.join(", ")} was not built`,
    );
  }
  for (const artifact of wxmpArtifacts) {
    const bytes = gzipSync(withChunks(artifact), { level: 9 }).byteLength;
    if (bytes > wxmpConfig.maxBytes) {
      throw new Error(`${artifact} gzip is ${bytes} bytes; budget is ${wxmpConfig.maxBytes} bytes`);
    }
    console.log(`${artifact} gzip size: ${bytes}/${wxmpConfig.maxBytes} bytes`);
  }
}
