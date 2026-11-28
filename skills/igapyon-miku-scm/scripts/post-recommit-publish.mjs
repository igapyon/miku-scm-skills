#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { workflowContractById } from "./miku-scm-workflow-contract-lock.mjs";
import { createGhCommandRunner, createGitCommandRunner, platformWarnings } from "./miku-scm-command-runner.mjs";
import { branchNameConflicts, ghRepository, localBranchNames, repositoryFromRemote } from "./miku-scm-repository.mjs";
import { isPathWithin, normalizeOperationalPath, relativeOperationalPath } from "./miku-scm-operational-path.mjs";
import { parsePackageVersionPolicy } from "./miku-scm-package-version-policy.mjs";
import { assertNotDoneRescueBranch } from "./miku-scm-rescue-branch.mjs";

const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const PUBLISH_APPLY_CONTRACT = workflowContractById().get("pr.publish.apply");

export const usage = `Usage:
  node skills/igapyon-miku-scm/scripts/post-recommit-publish.mjs \\
    --expected-head <reviewed-full-sha> [--repo <path>] [--remote <name>]

  node skills/igapyon-miku-scm/scripts/post-recommit-publish.mjs \\
    --expected-head <reviewed-full-sha> --save-plan [--repo <path>] [--remote <name>]

  node skills/igapyon-miku-scm/scripts/post-recommit-publish.mjs \\
    --apply-plan <workplace/miku-scm/ok-push/*.json> --expected-plan-sha256 <sha256>

Default mode is a read-only preflight. Add --save-plan to store its exact
branch, remote, URL binding, and remote branch state for reviewed publication.
Direct --apply arguments are rejected; apply uses the saved plan path and digest.

Apply mode pushes only the reviewed local HEAD. An existing remote branch
also requires its previously reviewed full SHA and uses an explicit
--force-with-lease=<ref>:<sha>. A new branch requires the explicit
--expect-new-remote-branch assertion.`;

export function parseArgs(argv, cwd = process.cwd()) {
  const options = {
    repo: cwd,
    remote: "origin",
    expectedHead: "",
    expectedRemoteHead: "",
    expectNewRemoteBranch: false,
    apply: false,
    savePlan: false,
    applyPlan: "",
    expectedPlanSha256: "",
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--repo") {
      options.repo = argv[++index] ?? "";
    } else if (arg === "--remote") {
      options.remote = argv[++index] ?? "";
    } else if (arg === "--expected-head") {
      options.expectedHead = argv[++index] ?? "";
    } else if (arg === "--expected-remote-head") {
      options.expectedRemoteHead = argv[++index] ?? "";
    } else if (arg === "--expect-new-remote-branch") {
      options.expectNewRemoteBranch = true;
    } else if (arg === "--apply") {
      options.apply = true;
    } else if (arg === "--save-plan") {
      options.savePlan = true;
    } else if (arg === "--apply-plan") {
      options.applyPlan = argv[++index] ?? "";
    } else if (arg === "--expected-plan-sha256") {
      options.expectedPlanSha256 = argv[++index] ?? "";
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (options.help) return options;
  if (!options.repo) throw new Error("--repo must not be empty");
  if (!/^[A-Za-z0-9._-]+$/.test(options.remote)) {
    throw new Error("--remote must be a Git remote name");
  }
  if (options.applyPlan) {
    if (options.expectedHead || options.expectedRemoteHead || options.expectNewRemoteBranch || options.apply || options.savePlan) {
      throw new Error("--apply-plan cannot be combined with ordinary publication arguments");
    }
    if (!/^[0-9a-f]{64}$/i.test(options.expectedPlanSha256)) throw new Error("--apply-plan requires --expected-plan-sha256");
    if (!/^workplace\/miku-scm\/ok-push\/[A-Za-z0-9._-]+\.json$/.test(options.applyPlan)) throw new Error("--apply-plan must be a plan under workplace/miku-scm/ok-push");
    return options;
  }
  if (options.apply) throw new Error("Direct publication apply is disabled; preflight with --save-plan and apply its returned plan path and digest.");
  if (!SHA_PATTERN.test(options.expectedHead)) {
    throw new Error("--expected-head must be a full 40- or 64-character hexadecimal object ID");
  }
  if (options.expectedRemoteHead && !SHA_PATTERN.test(options.expectedRemoteHead)) {
    throw new Error("--expected-remote-head must be a full 40- or 64-character hexadecimal object ID");
  }
  if (options.expectedRemoteHead && options.expectNewRemoteBranch) {
    throw new Error("Use exactly one remote expectation: --expected-remote-head or --expect-new-remote-branch");
  }
  if (options.apply && !options.expectedRemoteHead && !options.expectNewRemoteBranch) {
    throw new Error("--apply requires --expected-remote-head or --expect-new-remote-branch");
  }
  if (options.savePlan && (options.apply || options.expectedRemoteHead || options.expectNewRemoteBranch)) {
    throw new Error("--save-plan is available only with ordinary read-only preflight");
  }
  return options;
}

function sha256(value) { return createHash("sha256").update(value).digest("hex"); }

function publicationRemoteDigest(git, root, remote) {
  const urls = (args) => {
    const result = git(root, args);
    if (!result.ok) throw new Error("Cannot read publication remote URLs");
    return (result.stdout ?? result.out).replace(/[\r\n]+$/, "").split(/\r?\n/);
  };
  return sha256(JSON.stringify({
    fetch_urls: urls(["remote", "get-url", "--all", remote]),
    push_urls: urls(["remote", "get-url", "--push", "--all", remote]),
  }));
}

function branchFileToken(branch) {
  const slug = String(branch).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 72) || "branch";
  return `${slug}-${sha256(String(branch)).slice(0, 12)}`;
}

function planDirectory(root) { return path.join(root, "workplace", "miku-scm", "ok-push"); }

async function writablePlanDirectory(root) {
  const directory = planDirectory(root);
  await mkdir(directory, { recursive: true });
  const actual = await realpath(directory);
  if (!isPathWithin(await realpath(root), actual)) throw new Error("Publication storage escapes the repository");
  return directory;
}

export async function checkPublicationStorage(root) {
  const directory = await writablePlanDirectory(root);
  const probe = path.join(directory, `.write-probe-${randomUUID()}`);
  await writeFile(probe, "", { flag: "wx", mode: 0o600 });
  await rm(probe);
}

export async function savePublicationPlan(root, result) {
  root = await realpath(gitText(createGitRunner(), root, ["rev-parse", "--show-toplevel"]));
  if (!/^[0-9a-f]{64}$/.test(result.remote_urls_sha256 ?? "")) throw new Error("Publication remote binding is missing; run preflight again");
  const timestamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 12);
  const plan = { schema_version: 2, repository: result.repository, branch: result.branch, remote: result.remote,
    remote_urls_sha256: result.remote_urls_sha256,
    reviewed_head: result.head, remote_branch: result.remote_branch, done_branch: `${result.branch}-done`,
    preflight_at: new Date().toISOString(), push_mode: result.remote_branch.state === "absent" ? "new-branch" : "force-with-explicit-lease",
    workflow_contract: PUBLISH_APPLY_CONTRACT.contract_id,
    contract_version: PUBLISH_APPLY_CONTRACT.contract_version,
    contract_pair_sha256: PUBLISH_APPLY_CONTRACT.pair_sha256 };
  const content = `${JSON.stringify(plan, null, 2)}\n`;
  const digest = sha256(content);
  const filename = `ok-push-${branchFileToken(result.branch)}-${result.head.slice(0, 12)}-${timestamp}-${randomUUID()}.json`;
  const directory = await writablePlanDirectory(root);
  const file = path.join(directory, filename);
  await writeFile(file, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
  return {
    ...result,
    plan_path: relativeOperationalPath(root, file),
    plan_sha256: digest,
    apply_arguments: ["--repo", root, "--apply-plan", relativeOperationalPath(root, file), "--expected-plan-sha256", digest],
    publication_plan: plan,
  };
}

async function loadPlan(options) {
  const requestedRoot = await realpath(options.repo);
  const root = await realpath(gitText(createGitRunner(), requestedRoot, ["rev-parse", "--show-toplevel"]));
  const file = path.resolve(root, options.applyPlan);
  const directory = await realpath(planDirectory(root));
  if (!isPathWithin(directory, file)) throw new Error("Plan path escapes the plan directory");
  const realFile = await realpath(file);
  if (!isPathWithin(directory, realFile)) throw new Error("Plan path escapes the plan directory");
  const content = await readFile(file, "utf8");
  if (sha256(content) !== options.expectedPlanSha256.toLowerCase()) throw new Error("Publication plan SHA-256 changed");
  const plan = JSON.parse(content);
  if (plan?.schema_version === 1) throw new Error("Legacy publication plan has no remote binding; run preflight again");
  if (plan?.schema_version !== 2 || !/^[0-9a-f]{64}$/.test(plan.remote_urls_sha256 ?? "") || !SHA_PATTERN.test(plan.reviewed_head) || !/^[A-Za-z0-9._-]+$/.test(plan.remote)
    || typeof plan.branch !== "string" || !["absent", "existing"].includes(plan?.remote_branch?.state)) throw new Error("Malformed publication plan");
  if (plan.workflow_contract !== PUBLISH_APPLY_CONTRACT.contract_id
    || plan.contract_version !== PUBLISH_APPLY_CONTRACT.contract_version
    || plan.contract_pair_sha256 !== PUBLISH_APPLY_CONTRACT.pair_sha256) {
    throw new Error("Publication plan workflow contract changed; run preflight again");
  }
  return { root, file: realFile, plan };
}

export function createGitRunner(options = {}) {
  const runner = createGitCommandRunner({ ...options, spawn: options.spawn ?? spawnSync });
  return (cwd, args, runnerOptions = {}) => {
    const result = runner(cwd, args, runnerOptions);
    return { ...result, stdout: result.stdout.trimEnd(), stderr: result.stderr.trimEnd() };
  };
}

function gitText(git, cwd, args, options) {
  return git(cwd, args, options).stdout.trim();
}

function assertUnchanged(label, actual, expected) {
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(`${label} changed: expected ${expected}, actual ${actual || "unresolved"}`);
  }
}

function parseRemoteHead(output, branch) {
  if (!output.trim()) return "";
  const expectedRef = `refs/heads/${branch}`;
  const matches = output
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((parts) => parts.length === 2 && parts[1] === expectedRef);
  if (matches.length !== 1 || !SHA_PATTERN.test(matches[0][0])) {
    throw new Error(`Could not resolve one exact remote head for ${expectedRef}`);
  }
  return matches[0][0].toLowerCase();
}

function remoteHead(git, root, remote, branch) {
  return parseRemoteHead(
    gitText(git, root, ["ls-remote", "--heads", remote, `refs/heads/${branch}`]),
    branch,
  );
}

function validateRemoteExpectation(actualRemoteHead, options) {
  if (options.expectedRemoteHead) {
    if (!actualRemoteHead) {
      throw new Error("Remote branch disappeared after it was reviewed");
    }
    assertUnchanged("remote branch HEAD", actualRemoteHead, options.expectedRemoteHead);
  } else if (options.expectNewRemoteBranch && actualRemoteHead) {
    throw new Error(`Remote branch appeared after it was reviewed: ${actualRemoteHead}`);
  }
}

function encodeAlphabeticSequence(number) {
  let value = number;
  let result = "";
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(97 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

function chooseUniqueConvention(candidates) {
  const sorted = candidates.filter((entry) => entry.count > 0).sort((a, b) => b.count - a.count);
  if (sorted.length === 0) return "";
  if (sorted.length > 1 && sorted[0].count === sorted[1].count) return "";
  return sorted[0].tag;
}

async function resolveRecommendedTag(root, git, head) {
  let version = "";
  let packageText = "";
  try {
    const packageManifest = git(root, ["show", `${head}:package.json`], { allowFailure: true });
    if (packageManifest.ok) packageText = packageManifest.stdout;
  } catch {
    // An unreadable pinned package manifest leaves legacy discovery available.
  }
  if (packageText) {
    let packageJson;
    try { packageJson = JSON.parse(packageText); } catch { packageJson = null; }
    if (packageJson) {
      try {
        const policy = parsePackageVersionPolicy(packageText);
        if (policy.configured) return { version: policy.version, tag: policy.recommendedTag };
        if (typeof packageJson.version === "string") version = packageJson.version;
      } catch (error) {
        return { version: "unresolved", tag: "unresolved", warning: `Configured package version could not be resolved: ${error.message}` };
      }
    }
  }

  try {
    const standalone = (await readFile(path.join(root, "VERSION.md"), "utf8")).trim();
    if (/^\d{8}[a-z]+$/.test(standalone)) return { version: standalone, tag: `v${standalone}` };
  } catch {
    // VERSION.md is optional.
  }
  if (!version) {
    try {
      const pom = await readFile(path.join(root, "pom.xml"), "utf8");
      version = pom.match(/<project\b[\s\S]*?<version>([^<]+)<\/version>/)?.[1]?.trim() ?? "";
    } catch {
      // pom.xml is optional.
    }
  }
  if (!version) return { version: "unresolved", tag: "unresolved" };

  const tags = gitText(git, root, ["tag", "--list"], { allowFailure: true }).split("\n").filter(Boolean);
  const dateMatch = version.match(/^1\.(\d{8})\.([1-9]\d*)$/);
  if (dateMatch) {
    const [, date, sequenceText] = dateMatch;
    const suffix = encodeAlphabeticSequence(Number(sequenceText));
    const tag = chooseUniqueConvention([
      { count: tags.filter((item) => /^v\d{8}[a-z]+$/.test(item)).length, tag: `v${date}${suffix}` },
      { count: tags.filter((item) => /^\d{8}[a-z]+$/.test(item)).length, tag: `${date}${suffix}` },
      { count: tags.filter((item) => /^v1\.\d{8}\.\d+$/.test(item)).length, tag: `v${version}` },
    ]);
    return { version, tag: tag || "unresolved" };
  }

  if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    const tag = chooseUniqueConvention([
      { count: tags.filter((item) => /^v\d+\.\d+\.\d+(?:[-+].*)?$/.test(item)).length, tag: `v${version}` },
      { count: tags.filter((item) => /^\d+\.\d+\.\d+(?:[-+].*)?$/.test(item)).length, tag: version },
    ]);
    return { version, tag: tag || "unresolved" };
  }
  return { version, tag: "unresolved" };
}

function createGhRunner(options = {}) {
  const runner = createGhCommandRunner({ ...options, spawn: options.spawn ?? spawnSync });
  return (args) => {
    const result = runner(process.cwd(), args, { allowFailure: true });
    return { ok: result.ok, stdout: result.stdout.trim(), stderr: result.stderr.trim(), error: result.error };
  };
}

export function resolvePrHandoff(repository, branch, gh) {
  if (!repository) {
    return { repository_url: "unresolved", pr_url: "unresolved", pr_lookup: "unresolved" };
  }
  const creationUrl = `${repository.url}/pull/new/${encodeURIComponent(branch)}`;
  if (typeof gh !== "function") {
    return { repository_url: repository.url, pr_creation_url: creationUrl, pr_lookup: "unconfirmed" };
  }
  try {
    const result = gh(["pr", "list", "--repo", ghRepository(repository),
      "--head", branch, "--state", "open", "--limit", "100", "--json", "url"]);
    if (!result?.ok) throw new Error(result?.stderr || result?.stdout || result?.error?.message || "gh pr list failed");
    const pulls = JSON.parse(result.stdout);
    if (!Array.isArray(pulls)) throw new Error("GitHub API returned a non-array response");
    const urls = pulls.map((entry) => entry?.url);
    if (urls.some((url) => typeof url !== "string" || url.length === 0)) {
      throw new Error("GitHub API returned malformed PR URL metadata");
    }
    if (urls.length === 1) {
      return { repository_url: repository.url, pr_url: urls[0], pr_lookup: "confirmed" };
    }
    if (urls.length > 1) {
      return { repository_url: repository.url, pr_urls: urls, pr_lookup: "ambiguous" };
    }
    return { repository_url: repository.url, pr_creation_url: creationUrl, pr_lookup: "confirmed-none" };
  } catch (error) {
    return {
      repository_url: repository.url,
      pr_creation_url: creationUrl,
      pr_lookup: "unconfirmed",
      pr_lookup_warning: error instanceof Error ? error.message : String(error),
    };
  }
}

function preflightSavePlanArguments(root, options, head) {
  const result = ["--repo", root, "--expected-head", head, "--save-plan"];
  if (options.remote !== "origin") result.push("--remote", options.remote);
  return result;
}

async function runPublication(options, dependencies = {}) {
  const git = dependencies.git ?? createGitRunner();
  const platform = dependencies.platform ?? process.platform;
  const gh = Object.hasOwn(dependencies, "gh") ? dependencies.gh : createGhRunner({ platform, spawn: dependencies.spawn });
  const root = gitText(git, options.repo, ["rev-parse", "--show-toplevel"]);
  await dependencies.validateSyncSnapshot?.({ phase: "publication-inspect", root });
  const branch = gitText(git, root, ["branch", "--show-current"], { allowFailure: true });
  if (!branch) throw new Error("Current branch is detached or unresolved");
  assertNotDoneRescueBranch(root, branch, git);
  if (dependencies.expectedPublicationBranch && branch !== dependencies.expectedPublicationBranch) throw new Error("Reviewed publication branch changed; run preflight again");
  if (branch.endsWith("-done")) throw new Error(`Current branch is frozen: ${branch}`);
  gitText(git, root, ["check-ref-format", "--branch", branch]);

  const head = gitText(git, root, ["rev-parse", "HEAD"]).toLowerCase();
  assertUnchanged("local HEAD", head, options.expectedHead);
  const remoteDigest = publicationRemoteDigest(git, root, options.remote);
  if (dependencies.expectedPublicationRemoteSha256 && remoteDigest !== dependencies.expectedPublicationRemoteSha256) throw new Error("Reviewed publication remote URLs changed; run preflight again");
  const pendingArgs = dependencies.allowUnstaged ? ["diff", "--cached", "--name-only", "-z"] : ["status", "--porcelain"];
  const hasPendingChanges = () => Boolean(gitText(git, root, pendingArgs));
  const assertPublicationState = (requireClean = true) => {
    if (gitText(git, root, ["branch", "--show-current"]) !== branch) throw new Error("Publication branch changed");
    assertUnchanged("local HEAD", gitText(git, root, ["rev-parse", "HEAD"]), head);
    if (publicationRemoteDigest(git, root, options.remote) !== remoteDigest) throw new Error("Publication remote URLs changed");
    if (requireClean && hasPendingChanges()) throw new Error("Working tree or index became dirty during publication");
  };
  if ((options.apply || !dependencies.allowDirtyPreflight) && hasPendingChanges()) throw new Error("Working tree or index is dirty");

  const doneBranch = `${branch}-done`;
  const assertCompletionBranchAvailable = () => {
    if (branchNameConflicts(localBranchNames(root, git), doneBranch)) {
      throw new Error(`Local completion branch already exists or its ref path is occupied: ${doneBranch}`);
    }
  };
  assertCompletionBranchAvailable();

  const remoteUrl = gitText(git, root, ["remote", "get-url", options.remote]);
  const upstreamResult = git(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], {
    allowFailure: true,
  });
  const upstream = upstreamResult.ok ? upstreamResult.stdout.trim() : "";

  const initialRemoteHead = remoteHead(git, root, options.remote, branch);
  validateRemoteExpectation(initialRemoteHead, options);
  if (initialRemoteHead && upstream && upstream !== `${options.remote}/${branch}`) {
    throw new Error(`Current upstream does not match the existing push target: ${upstream}`);
  }
  const common = {
    repository: path.basename(root),
    branch,
    remote: options.remote,
    remote_urls_sha256: remoteDigest,
    platform,
    warnings: platformWarnings(platform),
    upstream: upstream || "none",
    head,
    remote_branch: initialRemoteHead
      ? { state: "existing", head: initialRemoteHead }
      : { state: "absent" },
  };

  if (!options.apply) {
    assertPublicationState(!dependencies.allowDirtyPreflight);
    return {
      status: "preflight-ok",
      mode: "preflight",
      readonly: true,
      platform,
      ...common,
      save_plan_arguments: preflightSavePlanArguments(root, options, head),
      next_action: "Save and review a publication plan before applying.",
    };
  }

  await dependencies.validateSyncSnapshot?.({ phase: "publication-fetch", root });
  gitText(git, root, ["fetch", options.remote]);
  assertPublicationState();
  const remoteHeadAfterFetch = remoteHead(git, root, options.remote, branch);
  validateRemoteExpectation(remoteHeadAfterFetch, options);
  assertUnchanged("local HEAD after fetch", gitText(git, root, ["rev-parse", "HEAD"]), head);
  if (hasPendingChanges()) {
    throw new Error("Working tree or index became dirty after fetch");
  }

  const destination = `refs/heads/${branch}`;
  await dependencies.beforeMutation?.({
    repository: root,
    branch,
    head,
    remote: options.remote,
    destination,
    expected_remote_head: options.expectedRemoteHead || null,
  });
  await dependencies.validateSyncSnapshot?.({ phase: "publication-push", root });
  assertPublicationState();
  assertCompletionBranchAvailable();
  let pushMode;
  if (options.expectedRemoteHead) {
    pushMode = "force-with-explicit-lease";
    gitText(git, root, [
      "push",
      `--force-with-lease=${destination}:${options.expectedRemoteHead.toLowerCase()}`,
      options.remote,
      `HEAD:${destination}`,
    ]);
  } else {
    pushMode = "new-branch";
    // The preflight's absence check improves the error message, while the
    // empty expected value makes absence an atomic push precondition.
    gitText(git, root, ["push", "-u", `--force-with-lease=${destination}:`, options.remote, `HEAD:${destination}`]);
  }

  await dependencies.validateSyncSnapshot?.({ phase: "publication-verify", root });
  gitText(git, root, ["fetch", options.remote]);
  await dependencies.validateSyncSnapshot?.({ phase: "publication-after-fetch", root });
  assertPublicationState();
  const comparison = gitText(git, root, [
    "rev-list",
    "--left-right",
    "--count",
    `HEAD...refs/remotes/${options.remote}/${branch}`,
  ]).replace(/\s+/g, " ");
  if (comparison !== "0 0") {
    throw new Error(`Post-push local/remote comparison failed: ${comparison || "unresolved"}`);
  }

  gitText(git, root, ["branch", "-m", branch, doneBranch]);
  const finalStatus = gitText(git, root, ["status", "-sb"]);
  const repository = repositoryFromRemote(remoteUrl);
  const prHandoff = dependencies.deferPrHandoff
    ? { repository_url: repository?.url ?? "unresolved", pr_creation_url: repository ? `${repository.url}/pull/new/${encodeURIComponent(branch)}` : "unresolved", pr_lookup: "deferred" }
    : resolvePrHandoff(repository, branch, gh);
  const recommended = await resolveRecommendedTag(root, git, head);

  return {
    status: "published",
    mode: "apply",
    ...common,
    push_mode: pushMode,
    pushed_branch: branch,
    final_branch: doneBranch,
    comparison,
    final_status: finalStatus,
    ...prHandoff,
    version: recommended.version,
    recommended_tag: recommended.tag,
    warnings: recommended.warning ? [...common.warnings, recommended.warning] : common.warnings,
    human_handoff: "Create the PR and tag through GitHub.",
    tag_mutation: false,
    pull_request_mutation: false,
  };
}

export async function runPublish(options, dependencies = {}) {
  if (options.apply) {
    const error = new Error("Direct publication apply is disabled; preflight with --save-plan and apply its returned plan path and digest.");
    error.mutationInvoked = false;
    throw error;
  }
  return runPublication(options, dependencies);
}

export async function executePublish(options, dependencies = {}) {
  if (options.help) return null;
  if (options.applyPlan) {
    let attempt = "";
    let pending = null;
    let attemptClaimed = false;
    try {
      const loaded = await loadPlan(options);
      const plan = loaded.plan;
      attempt = `${loaded.file}.attempt.json`;
      pending = { schema_version: 1, status: "pending", plan_sha256: options.expectedPlanSha256.toLowerCase(), started_at: new Date().toISOString() };
      const ordinary = {
        repo: loaded.root, remote: plan.remote, expectedHead: plan.reviewed_head,
        expectedRemoteHead: plan.remote_branch.state === "existing" ? plan.remote_branch.head : "",
        expectNewRemoteBranch: plan.remote_branch.state === "absent", apply: true, savePlan: false, applyPlan: "", expectedPlanSha256: "", help: false,
      };
      const result = await runPublication(ordinary, {
        ...dependencies,
        expectedPublicationBranch: plan.branch,
        expectedPublicationRemoteSha256: plan.remote_urls_sha256,
        beforeMutation: async (context) => {
          await dependencies.beforeMutation?.(context);
          let handle;
          try {
            handle = await open(attempt, "wx", 0o600);
            await handle.writeFile(`${JSON.stringify(pending, null, 2)}\n`, "utf8");
            await handle.sync();
            attemptClaimed = true;
          } catch (error) {
            if (error?.code === "EEXIST") {
              throw new Error("This publication plan already has an attempt. Do not retry it.");
            }
            throw error;
          } finally {
            await handle?.close();
          }
        },
      });
      await writeFile(attempt, `${JSON.stringify({ ...pending, status: "published", result_recorded_at: new Date().toISOString() }, null, 2)}\n`, "utf8");
      return {
        ...result,
        plan_path: normalizeOperationalPath(options.applyPlan),
        plan_sha256: options.expectedPlanSha256.toLowerCase(),
        attempt_record: relativeOperationalPath(ordinary.repo, attempt),
      };
    } catch (error) {
      if (attemptClaimed) {
        await writeFile(attempt, `${JSON.stringify({ ...pending, status: "unresolved", detail: error instanceof Error ? error.message : String(error), result_recorded_at: new Date().toISOString() }, null, 2)}\n`, "utf8");
      }
      const failure = error instanceof Error ? error : new Error(String(error));
      failure.mutationInvoked = attemptClaimed ? null : false;
      throw failure;
    }
  }
  if (options.apply) {
    const error = new Error("Direct publication apply is disabled; preflight with --save-plan and apply its returned plan path and digest.");
    error.mutationInvoked = false;
    throw error;
  }
  let result = await runPublish(options, dependencies);
  if (options.savePlan) result = await savePublicationPlan(await realpath(options.repo), result);
  return result;
}

export async function cli(argv = process.argv.slice(2), dependencies = {}) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${usage}\n`);
    return;
  }
  const result = await executePublish(options, dependencies);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  cli().catch((error) => {
    process.stderr.write(`${JSON.stringify({
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    })}\n`);
    process.exitCode = 1;
  });
}
