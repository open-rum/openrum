import type { Context } from "./context.ts";
import { enabled, parseFlags } from "./flags.ts";

const booleanFlags = new Set(["help", "replace"]);

export function proguardHelp(program: string): string {
  return `Usage: ${program} [options]

Uploads a ProGuard or R8 mapping.txt file from an Android build to an OpenRUM Release.

Options (environment variable in brackets):
  --base-url URL       OpenRUM API origin            [OPENRUM_BASE_URL]
  --project-id ID      Project ID                    [OPENRUM_PROJECT_ID]
  --release VERSION    Release (versionName)         [OPENRUM_RELEASE]
  --dist NAME          Dist (versionCode / UUID)     [OPENRUM_DIST]
  --commit-sha SHA     Commit recorded on the Release [OPENRUM_COMMIT_SHA]
  --file PATH          Path to mapping.txt           [OPENRUM_PROGUARD_FILE]
  --artifact-name NAME Stored artifact name (default: mapping.txt)
  --replace            Overwrite existing mapping with different contents
                                                     [OPENRUM_REPLACE=true]
  --token TOKEN        Upload token (prefer env var) [OPENRUM_UPLOAD_TOKEN]
  --help               Show this help`;
}

/** `openrum proguard upload`. */
export async function runProGuardUpload(
  args: string[],
  context: Context,
  program: string,
): Promise<number> {
  const flags = parseFlags(args, booleanFlags);
  if (flags.has("help")) {
    context.stdout(`${proguardHelp(program)}\n`);
    return 0;
  }
  const option = (flag: string, environment: string) => flags.get(flag) ?? context.env[environment];
  if (!context.uploadProGuard) {
    context.stderr("OpenRUM ProGuard upload is unavailable in this CLI context.\n");
    return 1;
  }
  try {
    await context.uploadProGuard({
      baseUrl: option("base-url", "OPENRUM_BASE_URL") ?? "",
      projectId: option("project-id", "OPENRUM_PROJECT_ID") ?? "",
      release: option("release", "OPENRUM_RELEASE") ?? "",
      dist: option("dist", "OPENRUM_DIST"),
      commitSha: option("commit-sha", "OPENRUM_COMMIT_SHA"),
      file: option("file", "OPENRUM_PROGUARD_FILE") ?? "",
      artifactName: flags.get("artifact-name"),
      replace: enabled(option("replace", "OPENRUM_REPLACE")),
      token: option("token", "OPENRUM_UPLOAD_TOKEN") || undefined,
      sessionCookie: context.env.OPENRUM_SESSION,
      csrfToken: context.env.OPENRUM_CSRF_TOKEN,
    });
    return 0;
  } catch (error) {
    context.stderr(
      `${error instanceof Error ? error.message : "OpenRUM ProGuard upload failed."}\n`,
    );
    return 1;
  }
}
