# Shared TestFlight CLI

`bin/testflight` is a dependency-free Node 22+ command for macOS/Xcode. The dotfiles
zsh setup already adds `~/.config/dotfiles/bin` to PATH. No pnpm/npm wrapper is
needed. Clone/install this dotfiles repository at `~/.config/dotfiles` on another
release machine, or add its `bin` directory to PATH.

```sh
cd ~/Projects/hilma-workspace # also isum-workspace or zenpl.us
testflight config
testflight check
testflight release --dry-run
testflight release
testflight status 2.1.0 99
testflight whats-new --all
# Or select a checkout explicitly:
testflight --repo ~/www/isum-workspace check
```

The release command defaults to `origin/main`, fetches origin, requires the selected
commit to be on an origin branch, builds in a detached worktree, allocates a build
number from processed builds and raw uploads, validates the archive, uploads,
pushes an annotated tag, and waits up to 30 minutes for processing. Projects with
external groups also distribute the processed build by default.
`--dry-run` archives and exports locally, without uploading or tagging.
Provisioning updates are opt-in. Use the mocked tests below to test the CLI.

## Multiple apps in one repository

Without `--app`, commands keep using `config/testflight.json`. To add an app,
commit a complete profile at `config/testflight.<name>.json` in the app repository.
For example, once `config/testflight.agnes.json` exists, use these commands from
that checkout.

```sh
testflight config                       # default app
testflight --app agnes config           # inspect Agnes without credentials
testflight --app agnes release --dry-run
testflight --app agnes status 1.0 1
testflight --app agnes whats-new
```

Place `--app` and `--repo` before the command, in either order. Use letters,
digits, hyphens and underscores, starting with a letter or digit. The name
`secrets` is reserved. Missing or invalid profiles stop the command. No settings
are inherited from the default app.

Give each app its own `bundleId`, Xcode settings, `appDir`, `tagPrefix` and
`artifactDir`. For example, use `testflight-agnes/` and `.local/testflight-agnes`
to keep tags, locks and logs separate. Profiles can reference the same
credential files and export plists when those apply to both apps. Configure
external groups per app. The selected release ref must contain the matching
profile. Repeat `--app` on every command, including recovery after a timeout.

## External testing

Set `"externalGroups": ["Hilma External"]` in the selected profile
to opt in. Names must match existing external groups for that app exactly.
Omit the property or set it to `[]` for internal distribution only.

```sh
testflight release --what-to-test "Try searching for an artist and saving a work."
testflight release --internal-only
testflight distribute 2.1.0 99
```

Each example is a separate action. A normal `testflight release` fills empty
What to Test notes in the app's primary locale before submission. It defaults to
“Please test your usual workflows and report any issues through TestFlight.”
Both commands accept `--what-to-test` and preserve existing nonempty notes.
The CLI enables automatic notifications, adds missing groups and submits for
Beta App Review if needed. It exits once submission succeeds, without waiting
for Apple's approval. The API key needs permission to manage external testing.

`--internal-only` skips external distribution for one release. `--no-wait` skips
both the processing wait and external distribution. After a timeout, a skipped
wait, or a distribution error, check `testflight status <version> <build>` and
use `testflight distribute <version> <build>` to resume without uploading again.
It checks existing assignments and review state before writing. Notifications
apply to the whole build, so the CLI stops if another external group is assigned
before testing starts. The CLI never creates groups or changes tester membership.

## Project configuration

Each project owns `config/testflight.json` with `schemaVersion: 1`. See the three
profiles under `tests/fixtures` for complete examples. Repository paths are relative
to the project root. Commands work in subdirectories and Git worktrees.

- Identity: `name`, `bundleId`, `teamId`, `scheme`, `target`, `configuration`, `appName`.
- Xcode input: exactly one of `workspace` or `project`, plus `appDir` for change summaries.
- Release policy: `tagPrefix`, `artifactDir`, `exportOptions`, `uploadOptions`.
- Credentials: `tokenFile` (supports `~/`) and `secretsFile` containing only `op://`
  references named `keyId`, `issuerId`, and `privateKey`.
- Optional checks: `podsDir`, `requiredFiles`, `preflight` commands with an argument
  array and repository-relative `cwd`, `archiveFiles`, and expected signed `entitlements`.

Preflight commands are trusted repository code, run in the selected commit's clean
worktree. They must succeed before archiving. The selected ref must contain the same
config as the invoking checkout; when releasing a ref with different policy, check
out that ref first. Old refs predating this config require their original tooling.
Export plists remain in each project and must disable automatic build renumbering.

Existing conventions are preserved: Hilma uses an AppStore workspace and Pods;
iSum uses a Release project and search tests; Calorie uses a Release project, Swift
core tests, bundled database checks, and signed iCloud KVS entitlement checks. Hilma
and iSum use `testflight/<version>-<build>` tags; Calorie uses
`testflight/calorie-<version>-<build>`.

## Credentials and outcomes

The configured token file is the only file fallback. An explicit
`OP_SERVICE_ACCOUNT_TOKEN` takes precedence. Legacy per-project secret-file env
variables, `OP_TOKEN_FILE`, and `HILMA_OP_TOKEN_FILE` do not override this CLI's
profile. Never put raw credentials into the profile or Git. `testflight check`
validates formats only; it does not prove Apple permissions or local signing.

Secrets are loaded using `op`, validated, written to a private temporary key file,
and removed after the foreground child exits, including forwarded termination.
The release child does not inherit the 1Password service-account token. A crash or
SIGKILL can leave `testflight-*` temporary directories; remove them only after
checking that no active release uses them. API JWTs are regenerated per request,
including retries, so a long archive or processing wait cannot outlive its token.

Artifacts and logs stay in the configured project directory. `release.json` records
the app SHA, dotfiles Git revision, profile, allocation, upload outcome, tag,
processing result, and any successful external distribution request. Upload
success, processing success, and internal group availability are distinct.
If upload outcome is ambiguous, use `testflight status`
before rerunning. Status exits 0 for internal availability, 2 for pending/unavailable,
and 1 for errors. It does not prove tester membership or installation.

## Tests

```sh
node --test ~/.config/dotfiles/scripts/testflight/tests/*.test.mjs
```

Tests use generated keys, fake tools, local Git remotes, and mocked Apple responses.
They exercise single-app and multi-app repositories, archive/export and upload/tag/status paths,
project-check failures, credential cleanup/redaction, exact app identity, pagination,
allocation, token renewal, group assignment, beta review and notifications.
They never upload to Apple.
The fixture profiles must be updated alongside intentional project policy changes.
