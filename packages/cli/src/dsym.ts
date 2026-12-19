import type { Context } from "./context.ts";
import { enabled, parseFlags } from "./flags.ts";

const booleanFlags = new Set(["help", "replace"]);

export function dsymHelp(program: string): string {
  return `Usage: ${program} [options]

Uploads an Apple .dSYM bundle (extracting a compact openrum-dsym-v1 symbol table) or a
pre-extracted .openrum-dsym.json file from an iOS build to an OpenRUM Release.

Options (environment variable in brackets):
  --base-url URL       OpenRUM API origin            [OPENRUM_BASE_URL]
  --project-id ID      Project ID                    [OPENRUM_PROJECT_ID]
  --release VERSION    Release (CFBundleShortVersionString) [OPENRUM_RELEASE]
  --dist NAME          Dist (CFBundleVersion / UUID) [OPENRUM_DIST]
  --commit-sha SHA     Commit recorded on the Release [OPENRUM_COMMIT_SHA]
  --file PATH          Path to .dSYM or .openrum-dsym.json [OPENRUM_DSYM_FILE]
  --artifact-name NAME Stored artifact name (default: <image>.openrum-dsym.json)
  --replace            Overwrite existing symbols with different contents
                                                     [OPENRUM_REPLACE=true]
  --token TOKEN        Upload token (prefer env var) [OPENRUM_UPLOAD_TOKEN]
  --help               Show this help`;
}

/** `openrum dsym upload`. */
export async function runDSYMUpload(
  args: string[],
  context: Context,
  program: string,
): Promise<number> {
  const flags = parseFlags(args, booleanFlags);
  if (flags.has("help")) {
    context.stdout(`${dsymHelp(program)}\n`);
    return 0;
  }
  const option = (flag: string, environment: string) => flags.get(flag) ?? context.env[environment];
  if (!context.uploadDSYM) {
    context.stderr("OpenRUM dSYM upload is unavailable in this CLI context.\n");
    return 1;
  }
  try {
    await context.uploadDSYM({
      baseUrl: option("base-url", "OPENRUM_BASE_URL") ?? "",
      projectId: option("project-id", "OPENRUM_PROJECT_ID") ?? "",
      release: option("release", "OPENRUM_RELEASE") ?? "",
      dist: option("dist", "OPENRUM_DIST"),
      commitSha: option("commit-sha", "OPENRUM_COMMIT_SHA"),
      file: option("file", "OPENRUM_DSYM_FILE") ?? "",
      artifactName: flags.get("artifact-name"),
      replace: enabled(option("replace", "OPENRUM_REPLACE")),
      token: option("token", "OPENRUM_UPLOAD_TOKEN") || undefined,
      sessionCookie: context.env.OPENRUM_SESSION,
      csrfToken: context.env.OPENRUM_CSRF_TOKEN,
    });
    return 0;
  } catch (error) {
    context.stderr(`${error instanceof Error ? error.message : "OpenRUM dSYM upload failed."}\n`);
    return 1;
  }
}
