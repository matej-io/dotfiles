import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const cli = fileURLToPath(new URL("../../../bin/testflight", import.meta.url));
const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

function fixture(t, name, profile) {
  const root = mkdtempSync(join(tmpdir(), "testflight-integration-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "repo");
  const remote = join(root, "remote.git");
  const bin = join(root, "bin");
  mkdirSync(repo);
  mkdirSync(bin);
  git(root, "init", "--bare", "--quiet", remote);
  git(repo, "init", "--quiet", "-b", "main");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.com");
  const c = JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)),
  );
  c.tokenFile = join(root, "token");
  const write = (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  const policy = profile
    ? `config/testflight.${profile}.json`
    : "config/testflight.json";
  if (profile) {
    // The default app must remain usable for config but cannot authenticate.
    write(
      join(repo, "config/testflight.json"),
      JSON.stringify({
        ...c,
        tokenFile: join(root, "missing-token"),
      }),
    );
    delete c.workspace;
    delete c.podsDir;
    Object.assign(c, {
      name: "Agnes",
      appName: "Agnes",
      bundleId: "net.hilma.agnes",
      scheme: "Agnes",
      target: "Agnes",
      project: "apps/agnes/Agnes.xcodeproj",
      appDir: "apps/agnes",
      configuration: "Release",
      externalGroups: ["Agnes External"],
      tagPrefix: "testflight-agnes/",
      artifactDir: ".local/testflight-agnes",
    });
  }
  write(join(repo, policy), JSON.stringify(c));
  write(
    join(repo, c.secretsFile),
    JSON.stringify({
      keyId: "op://test/key/key-id",
      issuerId: "op://test/key/issuer-id",
      privateKey: "op://test/key/private-key",
    }),
  );
  write(join(root, "token"), "test-token");
  write(join(repo, ".gitignore"), ".local/\n.release/\n");
  for (const path of [c.exportOptions, c.uploadOptions])
    write(join(repo, path), "{}");
  write(join(repo, c.workspace ?? c.project, "placeholder"), "");
  if (c.podsDir) {
    write(join(repo, c.podsDir, "Podfile.lock"), "pods");
    write(join(repo, c.podsDir, "Pods/Manifest.lock"), "pods");
  }
  for (const path of c.requiredFiles ?? []) write(join(repo, path), "db");
  for (const step of c.preflight ?? []) {
    mkdirSync(join(repo, step.cwd), { recursive: true });
    if (step.command === "sh") write(join(repo, step.args[0]), "exit 0\n");
  }
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", "fixture");
  git(repo, "remote", "add", "origin", remote);
  git(repo, "push", "--quiet", "-u", "origin", "main");
  const executable = (name, body) => {
    const path = join(bin, name);
    writeFileSync(path, `#!${process.execPath}\n${body}`, { mode: 0o755 });
  };
  executable(
    "op",
    `const f=process.argv[3].split('/').pop(); if(process.env.OP_SERVICE_ACCOUNT_TOKEN!=='test-token')process.exit(8); process.stdout.write({'key-id':'ABCDEFGHIJ','issuer-id':'12345678-1234-1234-1234-123456789abc','private-key':process.env.FAKE_KEY}[f]);`,
  );
  executable(
    "security",
    `console.log('  1) ${"A".repeat(40)} "Apple Distribution: Test"');`,
  );
  executable(
    "codesign",
    `if(process.argv.includes('-d')) console.log(JSON.stringify(JSON.parse(require('node:fs').readFileSync('${policy}')).entitlements));`,
  );
  executable("swift", `if(process.env.FAIL_PREFLIGHT)process.exit(2);`);
  executable(
    "plutil",
    `const fs=require('node:fs'); const a=process.argv.slice(2); if(a[0]==='-convert')process.stdout.write(fs.readFileSync(0)); else {let v=JSON.parse(fs.readFileSync(a.at(-1))); for(const k of a[1].split('.'))v=v[k]; process.stdout.write(String(v));}`,
  );
  executable(
    "xcodebuild",
    `
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const a=process.argv.slice(2), c=JSON.parse(fs.readFileSync('${policy}'));
fs.appendFileSync(process.env.CALLS,JSON.stringify(a)+'\\n');
const val=k=>a[a.indexOf(k)+1];
if(!a.includes('-exportArchive')) {assert.equal(val(c.workspace?'-workspace':'-project'),c.workspace??c.project);assert.equal(val('-configuration'),c.configuration);assert.equal(val('-scheme'),c.scheme);}
if(a.includes('-showBuildSettings'))console.log(JSON.stringify([{target:c.target,buildSettings:{PRODUCT_BUNDLE_IDENTIFIER:c.bundleId,DEVELOPMENT_TEAM:c.teamId,MARKETING_VERSION:'2.1.0',CURRENT_PROJECT_VERSION:'1'}}]));
else if(a.includes('archive')) {
 const archive=val('-archivePath'), app=path.join(archive,'Products/Applications',c.appName+'.app');fs.mkdirSync(app,{recursive:true});
 fs.writeFileSync(path.join(app,'Info.plist'),JSON.stringify({CFBundleIdentifier:c.bundleId,CFBundleShortVersionString:'2.1.0',CFBundleVersion:'6'}));
 fs.writeFileSync(path.join(archive,'Info.plist'),JSON.stringify({ApplicationProperties:{Team:c.teamId}}));
 for(const f of c.archiveFiles??[])fs.writeFileSync(path.join(app,f),'db');
 assert(a.includes('CURRENT_PROJECT_VERSION=6'));
} else {assert.equal(val('-exportOptionsPlist'),path.join(process.cwd(), process.env.EXPECT_UPLOAD==='1'?c.uploadOptions:c.exportOptions));}
`,
  );
  const mock = join(root, "fetch.mjs");
  write(
    mock,
    `import fs from 'node:fs';
globalThis.fetch=async (url,options)=>{
 const c=JSON.parse(fs.readFileSync('${policy}'));const u=new URL(url);let data;
 if(options.method!=='GET'){
   fs.appendFileSync(process.env.WRITES,JSON.stringify([options.method,u.pathname,JSON.parse(options.body).data])+'\\n');
   if(process.env.FAIL_REVIEW && u.pathname==='/v1/betaAppReviewSubmissions') return new Response(null,{status:503});
   return u.pathname.endsWith('/relationships/betaGroups') ? new Response(null,{status:204}) : Response.json({data:{}});
 }
 if(u.pathname==='/v1/apps'){if(u.searchParams.get('filter[bundleId]')!==c.bundleId)throw Error('wrong app');data=[{id:'app',attributes:{bundleId:c.bundleId,primaryLocale:'en-US'}}];}
 else if(u.pathname==='/v1/apps/app/betaGroups')data=[{id:'beta',attributes:{name:c.externalGroups[0],isInternalGroup:false}}];
 else if(u.pathname==='/v1/builds/build/betaBuildLocalizations')data=[{id:'en',attributes:{locale:'en-US',whatsNew:null}}];
 else if(u.pathname.endsWith('/buildUploads'))data=[{attributes:{cfBundleVersion:'5'}}];
 else if(u.pathname==='/v1/builds')data=u.searchParams.has('filter[version]')?[{id:'build',attributes:{processingState:'VALID',expired:false,buildAudienceType:'APP_STORE_ELIGIBLE'}}]:[{attributes:{version:'5'}}];
 else if(u.pathname.endsWith('/preReleaseVersion'))data={attributes:{version:'2.1.0',platform:'IOS'}};
 else if(u.pathname.endsWith('/buildBetaDetail'))data={id:'detail',attributes:{internalBuildState:'IN_BETA_TESTING',externalBuildState:'READY_FOR_BETA_SUBMISSION',autoNotifyEnabled:false}};
 else if(u.pathname==='/v1/betaGroups'){if(u.searchParams.has('filter[app]'))throw Error('redundant relationship filter');data=[{id:'group',attributes:{isInternalGroup:true}}];}
 else throw Error('unexpected URL');
 return {ok:true,json:async()=>({data})};
};`,
  );
  const key = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  }).privateKey;
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_KEY: key,
    CALLS: join(root, "calls"),
    WRITES: join(root, "writes"),
    NODE_OPTIONS: `--import=${mock}`,
  };
  delete env.OP_SERVICE_ACCOUNT_TOKEN;
  const invoke = (args, overrides = {}) =>
    spawnSync(process.execPath, [cli, "--repo", repo, ...args], {
      env: { ...env, ...overrides },
      encoding: "utf8",
      timeout: 30000,
    });
  return { root, repo, remote, c, invoke, env, policy };
}

for (const name of ["hilma", "isum", "calorie"]) {
  test(`${name}: CLI dry run uses project checks and export settings without upload or tag`, (t) => {
    const f = fixture(t, name);
    const result = f.invoke(["release", "--dry-run"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const base = join(f.repo, f.c.artifactDir);
    const run = readdirSync(base)[0];
    const record = JSON.parse(readFileSync(join(base, run, "release.json")));
    assert.equal(record.outcome, "exported");
    assert.equal(existsSync(f.env.WRITES), false);
    assert.equal(record.build, "6");
    assert.match(record.toolRevision, /^[0-9a-f]{40}$/);
    assert.equal(git(f.repo, "tag"), "");
    assert.equal(existsSync(join(base, "release.lock")), false);
    assert(
      !readFileSync(f.env.CALLS, "utf8").includes("testflight-upload.plist"),
    );
  });
}

test("upload flow tags the released commit and detects internal availability", (t) => {
  const f = fixture(t, "calorie");
  const result = f.invoke(["release"], { EXPECT_UPLOAD: "1" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const base = join(f.repo, f.c.artifactDir),
    run = readdirSync(base)[0];
  const record = JSON.parse(readFileSync(join(base, run, "release.json")));
  assert.equal(record.outcome, "uploaded");
  assert.equal(record.processing.ready, true);
  assert.equal(existsSync(f.env.WRITES), false);
  assert.equal(git(f.repo, "tag"), "testflight/calorie-2.1.0-6");
  assert.equal(
    git(f.remote, "rev-parse", "testflight/calorie-2.1.0-6^{commit}"),
    record.sha,
  );
  assert.equal(existsSync(join(base, run, "source")), false);
});

test("failed project tests stop before archive or upload", (t) => {
  const f = fixture(t, "calorie");
  const result = f.invoke(["release"], { FAIL_PREFLIGHT: "1" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /swift failed/);
  assert.equal(existsSync(f.env.CALLS), false);
  assert.equal(git(f.repo, "tag"), "");
});

test("whats-new honors the configured Calorie tag prefix", (t) => {
  const f = fixture(t, "calorie");
  git(f.repo, "tag", "testflight/calorie-2.1.0-5");
  git(f.repo, "tag", "testflight/2.1.0-999");
  const result = f.invoke(["whats-new"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Since testflight\/calorie-2.1.0-5/);
});

test("release policy drift is rejected before building", (t) => {
  const f = fixture(t, "hilma");
  writeFileSync(
    join(f.repo, "config/testflight.json"),
    JSON.stringify({ ...f.c, configuration: "Release" }),
  );
  const result = f.invoke(["release", "--dry-run"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /config differs/);
  assert.equal(existsSync(f.env.CALLS), false);
});

const writes = (f) =>
  readFileSync(f.env.WRITES, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

test("Hilma release fills testing notes, enables notifications, links the group and submits", (t) => {
  const f = fixture(t, "hilma");
  const result = f.invoke(["release", "--what-to-test", "Try search"], {
    EXPECT_UPLOAD: "1",
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const base = join(f.repo, f.c.artifactDir);
  const record = JSON.parse(
    readFileSync(join(base, readdirSync(base)[0], "release.json")),
  );
  assert.equal(record.distribution.outcome, "Submitted for Beta App Review");
  assert.deepEqual(record.distribution.groups, ["Hilma External"]);
  assert.deepEqual(writes(f), [
    [
      "PATCH",
      "/v1/betaBuildLocalizations/en",
      {
        type: "betaBuildLocalizations",
        id: "en",
        attributes: { whatsNew: "Try search" },
      },
    ],
    [
      "PATCH",
      "/v1/buildBetaDetails/detail",
      {
        type: "buildBetaDetails",
        id: "detail",
        attributes: { autoNotifyEnabled: true },
      },
    ],
    [
      "POST",
      "/v1/builds/build/relationships/betaGroups",
      [{ type: "betaGroups", id: "beta" }],
    ],
    [
      "POST",
      "/v1/betaAppReviewSubmissions",
      {
        type: "betaAppReviewSubmissions",
        relationships: { build: { data: { type: "builds", id: "build" } } },
      },
    ],
  ]);
});

for (const flag of ["--no-wait", "--internal-only"]) {
  test(`Hilma release ${flag} skips external distribution`, (t) => {
    const f = fixture(t, "hilma");
    const result = f.invoke(["release", flag], { EXPECT_UPLOAD: "1" });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(existsSync(f.env.WRITES), false);
    if (flag === "--no-wait")
      assert.match(result.stdout, /testflight distribute 2.1.0 6/);
  });
}

test("distribute targets an existing iOS version without Xcode or tags", (t) => {
  const f = fixture(t, "hilma");
  const wrong = f.invoke(["distribute", "2.2.0", "6"]);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /NOT_FOUND/);
  assert.equal(existsSync(f.env.WRITES), false);
  const result = f.invoke(["distribute", "2.1.0", "6"]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(writes(f)[0][2].attributes.whatsNew, /TestFlight/);
  assert.equal(existsSync(f.env.CALLS), false);
  assert.equal(git(f.repo, "tag"), "");
});

test("uncertain review submission is never replayed and gives a recovery command", (t) => {
  const f = fixture(t, "hilma");
  const result = f.invoke(["release"], {
    EXPECT_UPLOAD: "1",
    FAIL_REVIEW: "1",
  });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, /testflight distribute 2.1.0 6/);
  assert.match(result.stderr, /HTTP 503/);
  assert.equal(writes(f).length, 4);
  assert.equal(git(f.repo, "tag"), "testflight/2.1.0-6");
});

test("named app uses its credentials, release policy, tags and external group", (t) => {
  const f = fixture(t, "hilma", "agnes");
  const run = (args, env) => {
    const result = f.invoke(["--app", "agnes", ...args], env);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout;
  };
  assert.equal(JSON.parse(f.invoke(["config"]).stdout).name, "Hilma");
  assert.deepEqual(JSON.parse(run(["config"])), f.c);
  const reversed = execFileSync(process.execPath, [
    cli,
    "--app",
    "agnes",
    "--repo",
    f.repo,
    "config",
  ]);
  assert.deepEqual(JSON.parse(reversed), f.c);
  assert.match(run(["check"]), /format validated/);
  assert.equal(run(["next-build", "1"]).trim(), "6");
  const output = run(["release", "--no-wait"], { EXPECT_UPLOAD: "1" });
  assert.match(output, /testflight --app agnes distribute 2.1.0 6/);
  assert.equal(git(f.remote, "tag"), "testflight-agnes/2.1.0-6");
  const base = join(f.repo, f.c.artifactDir);
  const record = JSON.parse(
    readFileSync(join(base, readdirSync(base)[0], "release.json")),
  );
  assert.deepEqual(record.config, f.c);
  assert.equal(existsSync(join(f.repo, ".local/testflight")), false);
  git(f.repo, "tag", "testflight/2.1.0-999");
  assert.match(run(["whats-new"]), /Since testflight-agnes\/2.1.0-6/);
  assert.equal(
    JSON.parse(run(["status", "2.1.0", "6"])).bundleId,
    f.c.bundleId,
  );
  assert.deepEqual(JSON.parse(run(["distribute", "2.1.0", "6"])).groups, [
    "Agnes External",
  ]);
});

test("named release compares the same profile in the detached worktree", (t) => {
  const f = fixture(t, "hilma", "agnes");
  writeFileSync(
    join(f.repo, f.policy),
    JSON.stringify({ ...f.c, scheme: "Other" }),
  );
  const result = f.invoke(["--app", "agnes", "release", "--dry-run"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /config differs/);
  assert.equal(existsSync(f.env.CALLS), false);
});

test("invalid or missing app selection cannot fall back to the default", (t) => {
  const f = fixture(t, "hilma");
  for (const args of [
    ["--app"],
    ["--app", "../other", "config"],
    ["--app", "secrets", "config"],
    ["--app", "agnes", "--app", "other", "config"],
    ["release", "--app", "agnes"],
  ]) {
    const result = f.invoke(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--app/);
  }
  const missing = f.invoke(["--app", "unknown", "release"]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /config\/testflight\.unknown\.json/);
  assert.equal(existsSync(f.env.CALLS), false);
  assert.equal(existsSync(f.env.WRITES), false);
});
