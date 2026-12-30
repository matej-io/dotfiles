// Use exact names within the verified app. Never create groups or change membership.
async function externalGroups(api, appId, names) {
  if (!names?.length)
    throw new Error(
      "Configure externalGroups in the selected TestFlight profile first.",
    );
  const groups = await api.all(
    `/v1/apps/${encodeURIComponent(appId)}/betaGroups?limit=200`,
  );
  return names.map((name) => {
    const matches = groups.filter(
      (g) =>
        g.attributes.name === name && g.attributes.isInternalGroup === false,
    );
    if (matches.length !== 1 || !matches[0].id)
      throw new Error(
        `Expected exactly one external TestFlight group named "${name}" for this app.`,
      );
    return { type: "betaGroups", id: matches[0].id };
  });
}

async function ensureNotes(api, buildId, locale, relationships, whatsNew) {
  const entries = await api.all(
    `/v1/builds/${encodeURIComponent(buildId)}/betaBuildLocalizations?limit=200`,
  );
  const existing = entries.find((entry) => entry.attributes.locale === locale);
  if (existing?.attributes.whatsNew?.trim()) return;
  const type = "betaBuildLocalizations";
  if (existing) {
    await api.patch(`/v1/${type}/${encodeURIComponent(existing.id)}`, {
      type,
      id: existing.id,
      attributes: { whatsNew },
    });
  } else {
    await api.post(`/v1/${type}`, {
      type,
      attributes: { locale, whatsNew },
      relationships,
    });
  }
}

const reviewStates = ["WAITING_FOR_BETA_REVIEW", "IN_BETA_REVIEW"];
const approvedStates = ["BETA_APPROVED", "READY_FOR_BETA_TESTING"];
const eligibleStates = [
  "READY_FOR_BETA_SUBMISSION",
  ...reviewStates,
  ...approvedStates,
  "IN_BETA_TESTING",
];

export async function distribute(
  api,
  target,
  build,
  names,
  whatsNew = "Please test your usual workflows and report any issues through TestFlight.",
) {
  const { buildId, betaDetailId, externalState } = build;
  if (build.state !== "VALID" || build.expired !== false || !buildId)
    throw new Error(
      `Cannot distribute build: ${build.expired ? "EXPIRED" : build.state}.`,
    );
  if (build.audience !== "APP_STORE_ELIGIBLE")
    throw new Error(
      `Build audience is ${build.audience ?? "unknown"}; external testing is unavailable.`,
    );
  if (!eligibleStates.includes(externalState) || !betaDetailId)
    throw new Error(
      `Cannot distribute build in external state ${externalState ?? "unknown"}.`,
    );

  const groups = await externalGroups(api, target.id, names);
  const missing = groups.filter(
    (g) => !build.groups.some((assigned) => assigned.id === g.id),
  );
  // Submission and notification settings affect the whole build.
  if (
    externalState !== "IN_BETA_TESTING" &&
    build.groups.some(
      (g) =>
        !g.internal && !groups.some((configured) => configured.id === g.id),
    )
  )
    throw new Error(
      "Build has additional external groups. Check its audience before notifying testers.",
    );

  const relationships = { build: { data: { type: "builds", id: buildId } } };
  if (externalState === "READY_FOR_BETA_SUBMISSION") {
    const locale = target.attributes.primaryLocale;
    if (!locale)
      throw new Error("Missing app primary locale for What to Test.");
    await ensureNotes(api, buildId, locale, relationships, whatsNew);
  }
  if (
    !build.autoNotifyEnabled &&
    (externalState === "READY_FOR_BETA_SUBMISSION" ||
      reviewStates.includes(externalState))
  ) {
    await api.patch(
      `/v1/buildBetaDetails/${encodeURIComponent(betaDetailId)}`,
      {
        type: "buildBetaDetails",
        id: betaDetailId,
        attributes: { autoNotifyEnabled: true },
      },
    );
  }
  const path = `/v1/builds/${encodeURIComponent(buildId)}`;
  let state = externalState;
  if (missing.length) {
    await api.post(`${path}/relationships/betaGroups`, missing);
    // Linking a group may itself advance the review or testing state.
    state = (await api.get(`${path}/buildBetaDetail`)).data.attributes
      .externalBuildState;
  }
  let outcome;
  if (state === "READY_FOR_BETA_SUBMISSION" && externalState === state) {
    await api.post("/v1/betaAppReviewSubmissions", {
      type: "betaAppReviewSubmissions",
      relationships,
    });
    outcome = "Submitted for Beta App Review";
  } else if (approvedStates.includes(state)) {
    await api.post("/v1/buildBetaNotifications", {
      type: "buildBetaNotifications",
      relationships,
    });
    outcome = "Requested tester notifications";
  } else if (reviewStates.includes(state)) {
    outcome = "Beta App Review pending";
  } else if (state === "IN_BETA_TESTING") {
    outcome = "External testing active";
  } else {
    throw new Error(
      `Unexpected external state after assigning groups: ${state}.`,
    );
  }
  return { buildId, groups: names, outcome };
}
