#!/bin/sh
# Netlify `build.ignore` command. Netlify's exit codes are inverted:
# exit 0 skips (cancels) the build, exit 1 lets it continue.
#
# OPENRUM_SITE_DEPLOY_MODE, set in the Netlify site's environment variables (Builds scope):
#   release (default) - manual deploys only: build-hook builds run, and only the manually run
#                       "Deploy public site" workflow (deploy-site.yml) or a deploy started in
#                       the Netlify UI triggers one. Releases do not deploy the site.
#                       Git pushes, deploy previews and branch deploys are all skipped.
#   auto              - build when a commit touches a site input, as before release-only mode.

# Netlify never cancels a build-hook build, whatever this exits with; build explicitly anyway.
if [ -n "${INCOMING_HOOK_URL:-}" ] || [ -n "${INCOMING_HOOK_TITLE:-}" ]; then
  echo "netlify-ignore: build hook \"${INCOMING_HOOK_TITLE:-}\" triggered this build; building."
  exit 1
fi

mode="${OPENRUM_SITE_DEPLOY_MODE:-release}"
case "$mode" in
  auto)
    if [ -z "${CACHED_COMMIT_REF:-}" ]; then
      echo "netlify-ignore: no cached commit to compare; building."
      exit 1
    fi
    # Keep these paths in sync with the `site` filter in .github/workflows/ci.yml.
    if git diff --quiet "$CACHED_COMMIT_REF" "$COMMIT_REF" -- \
      apps/site apps/web packages/browser-sdk packages/protocol internal/catalog/testdata packages/design-tokens packages/ui docs/operations docs/security \
      scripts/docs scripts/site netlify.toml versions.json; then
      echo "netlify-ignore: no site inputs changed; skipping."
      exit 0
    fi
    echo "netlify-ignore: site inputs changed; building."
    exit 1
    ;;
  release)
    echo "netlify-ignore: OPENRUM_SITE_DEPLOY_MODE=release; only manual deploys (build hook or Netlify UI) run. Skipping ${CONTEXT:-this} build."
    exit 0
    ;;
  *)
    echo "netlify-ignore: unknown OPENRUM_SITE_DEPLOY_MODE \"$mode\" (expected release or auto); skipping."
    exit 0
    ;;
esac
