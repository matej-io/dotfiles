import { fileURLToPath } from "node:url";
import { globalOptions, repoRoot, loadConfig } from "./config.mjs";
import { run } from "./with-op-token.mjs";

const usage = `Usage: testflight [--repo <path>] [--app <name>] <command> [options]

  check                         Validate credential formats (no Apple request)
  config                        Display the project profile (no credentials)
  release                       Archive, upload, tag, and distribute to configured groups
  distribute <version> <build>  Distribute an existing build to externalGroups
  status <version> <build>      Check processing, testing states and assigned groups
  next-build <local-build>      Calculate the next build number
  whats-new [--all]             Changes since the most recent TestFlight tag

release --dry-run exports locally without uploading or tagging.
Default: config/testflight.json. --app <name> selects config/testflight.<name>.json.
Use <command> --help for options.`;

export async function main(argv) {
  const { profile, args } = globalOptions(argv);
  const [command, ...rest] = args;
  if (!command || command === "--help" || command === "-h") {
    console.log(usage);
    return 0;
  }
  if (
    ![
      "check",
      "config",
      "release",
      "distribute",
      "status",
      "next-build",
      "whats-new",
    ].includes(command)
  )
    throw new Error(usage);
  if (rest.includes("--app") || rest.includes("--repo"))
    throw new Error("Put --app and --repo before the command.");
  const file = (name) => fileURLToPath(new URL(name, import.meta.url));
  // Help must not require credentials or even a configured checkout.
  if (rest.length === 1 && rest[0] === "--help") {
    if (command === "distribute")
      return (await import("./testflight.mjs")).main(rest);
    if (command === "release" || command === "whats-new")
      return (await import(file(`testflight-${command}.mjs`))).main(rest);
    console.log(usage);
    return 0;
  }
  const root = repoRoot();
  process.chdir(root);
  const config = loadConfig(root, profile);
  if (command === "config") {
    if (rest.length) throw new Error("config takes no arguments.");
    console.log(JSON.stringify(config, null, 2));
    return 0;
  }
  if (command === "check" && rest.length)
    throw new Error("check takes no arguments.");
  if (command === "whats-new")
    return (await import("./testflight-whats-new.mjs")).main(rest, profile);
  const selection = profile ? ["--app", profile] : [];
  const child =
    command === "release"
      ? [file("testflight-release.mjs"), ...selection, ...rest]
      : [file("testflight.mjs"), ...selection, command, ...rest];
  return run(
    process.execPath,
    [
      file("with-testflight-secrets.mjs"),
      ...selection,
      ...(command === "check"
        ? ["--check"]
        : ["--", process.execPath, ...child]),
    ],
    process.env,
  );
}
