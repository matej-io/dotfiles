import { test } from "node:test";
import assert from "node:assert/strict";
import { distribute } from "../distribution.mjs";

const app = { id: "app", attributes: { primaryLocale: "en-US" } };
const group = { id: "g", attributes: { name: "Beta", isInternalGroup: false } };
const assigned = { id: "g", internal: false };
const build = {
  state: "VALID",
  expired: false,
  audience: "APP_STORE_ELIGIBLE",
  buildId: "b",
  externalState: "READY_FOR_BETA_SUBMISSION",
  betaDetailId: "d",
  autoNotifyEnabled: true,
  groups: [assigned],
};

function fixture({
  groups = [group],
  notes = [],
  after = "WAITING_FOR_BETA_REVIEW",
} = {}) {
  const writes = [];
  const api = {
    all: async (path) => {
      if (path === "/v1/apps/app/betaGroups?limit=200") return groups;
      assert.equal(path, "/v1/builds/b/betaBuildLocalizations?limit=200");
      return notes;
    },
    get: async (path) => {
      assert.equal(path, "/v1/builds/b/buildBetaDetail");
      return { data: { attributes: { externalBuildState: after } } };
    },
    post: async (path, data) => writes.push([path, data]),
    patch: async (path, data) => writes.push([path, data]),
  };
  return {
    writes,
    run: (overrides = {}, names = ["Beta"]) =>
      distribute(api, app, { ...build, ...overrides }, names),
  };
}

test("distribution requires an eligible build and exact external groups before any writes", async () => {
  const { run, writes } = fixture();
  for (const override of [
    { expired: true },
    { state: "PROCESSING" },
    { audience: "INTERNAL_ONLY" },
    { externalState: "BETA_REJECTED" },
    { externalState: "MISSING_EXPORT_COMPLIANCE" },
    { externalState: "UNKNOWN" },
    { groups: [{ id: "other", internal: false }] },
  ])
    await assert.rejects(
      run(override),
      /Cannot distribute|audience|additional external/,
    );
  await assert.rejects(run({}, []), /Configure externalGroups/);
  await assert.rejects(run({}, ["Beta", "unknown"]), /exactly one/);
  assert.deepEqual(writes, []);
  for (const groups of [
    [group, group],
    [{ id: "g", attributes: { name: "Beta", isInternalGroup: true } }],
  ]) {
    const f = fixture({ groups });
    await assert.rejects(f.run(), /exactly one/);
    assert.deepEqual(f.writes, []);
  }
});

test("create primary locale notes, add only missing groups, and respect automatic review", async () => {
  const { run, writes } = fixture({
    groups: [
      group,
      { id: "g2", attributes: { name: "Team", isInternalGroup: false } },
    ],
  });
  const result = await run({}, ["Beta", "Team"]);
  assert.equal(result.outcome, "Beta App Review pending");
  assert.equal(writes.length, 2);
  assert.equal(writes[0][0], "/v1/betaBuildLocalizations");
  assert.equal(writes[0][1].attributes.locale, "en-US");
  assert.equal(writes[0][1].relationships.build.data.id, "b");
  assert.deepEqual(writes[1], [
    "/v1/builds/b/relationships/betaGroups",
    [{ type: "betaGroups", id: "g2" }],
  ]);
});

test("resume after group assignment without replacing notes or relinking", async () => {
  const { run, writes } = fixture({
    notes: [
      { id: "en", attributes: { locale: "en-US", whatsNew: "Existing notes" } },
    ],
  });
  await run();
  assert.deepEqual(
    writes.map(([path]) => path),
    ["/v1/betaAppReviewSubmissions"],
  );
});

test("never resubmit a pending or active build or repeat tester notifications", async () => {
  const { run, writes } = fixture();
  for (const externalState of [
    "IN_BETA_REVIEW",
    "WAITING_FOR_BETA_REVIEW",
    "IN_BETA_TESTING",
  ])
    await run({ externalState });
  assert.deepEqual(writes, []);
  await run({
    externalState: "READY_FOR_BETA_TESTING",
    autoNotifyEnabled: false,
  });
  assert.deepEqual(writes, [
    [
      "/v1/buildBetaNotifications",
      {
        type: "buildBetaNotifications",
        relationships: { build: { data: { type: "builds", id: "b" } } },
      },
    ],
  ]);
});
