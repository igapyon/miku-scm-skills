# Deterministic Workflow Runner

Use `scripts/miku-scm-run.mjs` as the fixed entry point for migrated
`igapyon-miku-scm` workflows.

## Design Boundary

The runner maps one reviewed workflow ID to one existing static helper
implementation. It does not accept an executable, shell command, command
fragment, arbitrary environment variable, or pass-through option.

The Agent's responsibility is limited to:

1. selecting a documented workflow ID
2. supplying that workflow's fixed minimal options
3. using structured JSON when a subsequent fixed step needs it; for sync,
   explaining the result, publication state and next action in the user's
   language, and otherwise returning the stable `human_output` unchanged

Repository resolution, validation, fixed command execution, digest checks,
attempt records, and postcondition checks remain inside tracked and tested
Node code.

Every repository-relative operational path exposed in a result, plan, handoff,
or human output is serialized with POSIX `/` separators. The fixed runners may
use host-native `path` APIs internally, but a reviewed path never changes when
the same workflow runs on different platforms. Platforms other than macOS or
native Windows produce a notice and attempt the same fixed commands.

Normal execution does not require the Agent to read this document or the
workflow's normative spec. The manifest's `runtime_references` is the complete
additional Markdown set after routing; an empty list means none.

## Initial Workflow Registry

The canonical machine-readable catalog is
`scripts/miku-scm-workflow-manifest.mjs`; see
[workflow-routing.md](workflow-routing.md).

| Workflow ID | Mutation level | Approval gate | Delegate |
| --- | --- | --- | --- |
| `repository.status` | READONLY | none | `miku-scm-local-snapshot.mjs` |
| `github.issue.read` | READONLY | none | `github-issue-read.mjs` |
| `github.read.batch` | READONLY | none | `miku-scm-github-readonly.mjs` |
| `github.issue.create.preflight` | READONLY | preflight | `github-issue-create.mjs` |
| `github.issue.create.apply` | remote | apply | `github-issue-create.mjs` |
| `github.issue.update.preflight` | READONLY | preflight | `github-issue-update.mjs` |
| `github.issue.update.apply` | remote | apply | `github-issue-update.mjs` |
| `github.issue.comment.preflight` | READONLY | preflight | `github-issue-comment.mjs` |
| `github.issue.comment.apply` | remote | apply | `github-issue-comment.mjs` |
| `github.issue.label.preflight` | READONLY | preflight | `github-issue-label-update.mjs` |
| `github.issue.label.apply` | remote | apply | `github-issue-label-update.mjs` |
| `github.issue.close.preflight` | READONLY | preflight | `github-issue-close.mjs` |
| `github.issue.close.apply` | remote | apply | `github-issue-close.mjs` |
| `github.issue.handoff.list` | READONLY | none | `miku-scm-handoff.mjs` |
| `github.issue.handoff.apply` | remote | apply | `miku-scm-handoff.mjs` |
| `github.issue.handoff.batch.apply` | remote | apply | `miku-scm-handoff.mjs` |
| `github.issue.handoff.dismiss` | local | apply | `miku-scm-handoff.mjs` |
| `repository.maintenance.diagnose` | READONLY | none | `repository-maintenance.mjs` |
| `repository.maintenance.plan` | READONLY plus operational artifact | preflight | `repository-maintenance.mjs` |
| `repository.maintenance.apply` | local | apply | `repository-maintenance.mjs` |
| `repository.post-merge.next-work` | local | apply | `post-merge-next-work.mjs` |
| `repository.sync.pull` | local | apply | `sync-pull.mjs` |
| `repository.sync.push.prepare` | local | apply | `sync-push.mjs` |
| `repository.sync.push.apply` | remote | apply | `sync-push.mjs` |
| `work.commit` | local | apply | `work-commit.mjs` |
| `pr.publish.preflight` | READONLY plus operational artifact | preflight | `post-recommit-publish.mjs` |
| `pr.publish.apply` | remote | apply | `post-recommit-publish.mjs` |
| `pr.recommit.preflight` | READONLY | preflight | `pr-soft-reset-recommit-preflight.mjs` |
| `pr.recommit.apply` | local | apply | `pr-soft-reset-recommit-preflight.mjs` |
| `pr.recommit.push` | remote | apply | `pr-recommit-push.mjs` |
| `version.status` | READONLY | none | `miku-scm-version.mjs` |
| `version.increment.validate` | READONLY | preflight | `miku-scm-version.mjs` |
| `writing.issue.prepare` | READONLY | none | `miku-scm-writing-prepare.mjs` |
| `writing.pr.prepare` | READONLY | none | `miku-scm-writing-prepare.mjs` |
| `writing.release.prepare` | READONLY | none | `miku-scm-writing-prepare.mjs` |
| `writing.about.prepare` | READONLY | none | `miku-scm-writing-prepare.mjs` |

The preflight and apply IDs are deliberately separate. Selecting a preflight
workflow can never enable mutation by adding `--apply`. Selecting an apply
workflow still requires all reviewed digests enforced by its delegate.

Every request, plan, snapshot, attempt, success result, and failure result
records `workflow_contract`, `contract_version`, and
`contract_pair_sha256`. The generated contract lock supplies these values
without loading detailed Markdown at runtime. The pair SHA-256 is calculated
from the canonical workflow contract ID, contract version, runner SHA-256, and
normative-spec SHA-256. It identifies a known runner/spec pair; contract tests,
not hashes, prove behavior.

`repository.post-merge.next-work` has no separate preflight artifact because
the human's explicit merge report is its operation-specific approval. It still
requires `--published-head`, `--confirmed-merged` and `--apply`. The delegate
checks the supplied full published SHA against the frozen branch and requires
an empty index. It then fetches the base, checks that it contains the frozen
HEAD, checks the recommended tag, creates the next branch, and verifies exact `0 0` alignment in one invocation.
Remaining unstaged changes and untracked files are stashed before branch
creation and restored on the new branch using the created stash's exact SHA.
The stash is retained after success or failure. Failure results record the
stopped stage, final branch, and stash recovery details; they never retry.

`work.commit` is likewise one local apply invocation. The exact
`miku-scm git add commit` request authorizes its fixed speed-first scope:
every non-ignored current change is staged, checked, revalidated by digest,
and committed without an Agent round trip. It stops before staging conflicts,
frozen branches, sensitive-path candidates, and coupled-version mismatches;
after staging it reports a known `partial` state rather than guessing a retry.
See [work-commit.md](work-commit.md).

Sync keeps mechanical operations in the runner. `repository.sync.pull`
preserves local work and queries the exact PR merge state only on `-done`.
`repository.sync.push.prepare` commits staged changes when present and returns immutable
PR evidence; the Agent writes once, then `repository.sync.push.apply`
consumes the plan/draft digests and shares the existing recommit/publication
core. Prepared operations release execution locks. Repeating sync push safely
reuses an unchanged preparation, refreshes unapplied stale evidence, or recovers
verified preflight-only unpublished work on the same branch and remote. Explicit
selectors remain available for diagnostics. Unknown remote outcomes require
inspection before any resend. See [sync-pull.md](sync-pull.md) and
[sync-push.md](sync-push.md).

PR publication retains its two-part human boundary. Use
`pr.publish.preflight` with the reviewed full local commit SHA and
`--save-plan`. After the human says `ok push`, pass the returned plan path and
SHA-256 unchanged to `pr.publish.apply`. The apply workflow does not accept
ordinary publication arguments and cannot rebuild or broaden the plan.
Publication and repository-maintenance plans also record the apply workflow's
contract identity. Apply stops before mutation when the reviewed plan names an
older or different contract pair.

PR recommit keeps a READONLY inspection ID and a separate local apply ID.
`pr.recommit.apply` requires explicit `--base`, `--pr-draft`, and `--apply`
options so the runner cannot silently select a different reviewed range or
draft. In one delegate call it collects the evidence, revalidates branch,
HEAD, base ancestry, worktree/index state, and PR draft SHA-256, creates the
backup branch, performs the soft reset against the verified base commit,
recommits with the verified draft bytes, and reports the new HEAD. A
backup-creation failure leaves `mutation_invoked: false`; a later local
mutation failure is reported as unresolved and must be inspected rather than
retried blindly.

`pr.recommit.push` is a distinct remote apply workflow, not a `--push` option
on `pr.recommit.apply`. It internally fixes the remote destination state before
backup, reruns that expectation after recommit, saves the exact publication
plan, and invokes its checked publication apply path in the same runner call.
It reports `partial` when recommit succeeded but publication stopped before a
remote mutation. See [github-pr-recommit-push.md](github-pr-recommit-push.md).

Version inspection and increment validation remain READONLY. Status may report
format candidates, but it never resolves repository policy from numeric shape
alone. Increment validation requires an explicit policy plus the required
timezone or Semantic Version level and returns proposed values without editing
them.

Issue mutation preflights save approval handoffs, but a preflight is not
approval. Finish the requested preparation, select only the returned
handoff IDs, run the READONLY `github.issue.handoff.review`, display the full
review, and wait for a separate message whose complete trimmed text is exactly
`approve` or `miku-scm approve`. Reject `はい`, `OK`, `お願いします`, `いいね`,
`承認`, quoted/negated text, and prose that merely contains `approve`. Bind the
actual approval to the review digest for the current repository, ordered
handoffs, immutable content, and current wrapper contracts. Use the single
apply workflow for one operation and the ordered batch workflow for one
reviewed multi-operation plan. Do not select a lone global pending handoff,
ask the user to copy an opaque ID, or invoke low-level Issue apply workflows
directly.

`miku-scm pending` routes to the READONLY handoff list. It summarizes pending
and attention-needed records but is not a review or approval. An exact
`miku-scm dismiss <selector>` changes only a local pending record. A batch
validates all selected work before its first mutation, applies in review order,
and stops on failed refresh, `not-applied`, `conflict`, or `unresolved`. For a
later mutation to the same Issue, it compares the fixed reader's title, body,
state, labels, and comments with the reviewed snapshot plus exact verified
effects from successful earlier steps. It refreshes only allowlisted snapshot
expectations; it does not accept unexplained changes. Safe resume requires the
stored approval receipt and proven no-mutation state. An interrupted claim or
unknown remote outcome requires reconciliation and must not be retried.
See [approval-handoff.md](approval-handoff.md).

Writing prepare workflows collect bounded, versioned evidence and a fixed
writing contract in one READONLY runner call. They do not draft prose or
authorize mutation. See [writing-mode.md](writing-mode.md).

## Invocation

### Product version

Print the runner's product name and version without repository input, network
access, subprocesses, or artifact writes:

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs --version
```

The output is one plain-text line containing only `<version>`, regardless of
the workflow output format default. The repository's root `pom.xml` is the
authoritative version source. The bundled runner carries the same value so an
installed Skill remains self-contained, and the test suite rejects drift
between the two.

### Help and machine-readable discovery

Help is a metadata-only path. The runner resolves it before creating a run
directory, parsing workflow options, calling a delegate, starting a subprocess,
or accessing the network. Both forms below are equivalent:

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  help repository.status

node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  repository.status --help
```

List every workflow with its purpose, required flags, mutation level, approval
gate, network access, and detailed-help command:

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  --list-workflows
```

Place an explicit format before the help or workflow selector. JSON help is a
versioned contract intended for Agent discovery:

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  --format json help repository.status
```

Help and list output default to human text. Workflow execution defaults to
JSON. Workflow-scoped help must remain exit-zero and side-effect-free for every
manifest entry. It must not create the normal
`workplace/miku-scm/runs/<run-id>` audit directory.

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  github.issue.read \
  --repo igapyon/igapyon-agent-skills \
  --issue 293
```

Use `--format human` before the workflow ID to print only the deterministic
human summary while retaining the complete JSON under the run directory:

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  --format human repository.status
```

For `github.issue.read --list`, the human output shows the Issue count and one
line per result in the returned order. Each line contains the Issue number,
state, and full title; title whitespace is collapsed to keep each Issue on one
line. The structured JSON result also includes each Issue's validated label
metadata. An empty list prints `Issues: none`.

    Issue count: 2
    Issues:
    #17 [CLOSED] 日本語のIssueタイトル
    #4 [OPEN] Second title

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  github.issue.create.preflight \
  --repo igapyon/igapyon-agent-skills \
  --draft workplace/miku-scm/new-issues/issue-new-202607272148.md \
  --label enhancement \
  --parent 292
```

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  github.issue.handoff.list

node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  github.issue.handoff.apply --handoff <handoff-id> --apply

node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  github.issue.handoff.batch.apply \
  --handoff <first-handoff-id> \
  --handoff <second-handoff-id> \
  --apply

node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  github.issue.handoff.dismiss --handoff <handoff-id> --apply
```

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  repository.post-merge.next-work \
  --published-head <verified-published-full-sha> \
  --confirmed-merged \
  --apply
```

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  pr.publish.preflight \
  --expected-head <reviewed-full-sha> \
  --save-plan
```

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  pr.publish.apply \
  --apply-plan workplace/miku-scm/ok-push/<plan>.json \
  --expected-plan-sha256 <reviewed-sha256>
```

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  pr.recommit.preflight \
  --pr-draft workplace/miku-scm/pr-drafts/<draft>.md
```

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  pr.recommit.apply \
  --base origin/devel \
  --pr-draft workplace/miku-scm/pr-drafts/<draft>.md \
  --apply
```

```sh
node skills/igapyon-miku-scm/scripts/miku-scm-run.mjs \
  version.increment.validate \
  --version-file pom.xml \
  --coupled-version-file skills/igapyon-mikuku-agent/references/VERSION.md \
  --policy miku-date-coupled \
  --timezone Asia/Tokyo \
  --validate-increment
```

After human approval, use `github.issue.create.apply` with the exact
`apply_arguments` returned by the preflight. The runner does not construct,
repair, or broaden those arguments.

Issue update, comment, label, and close use the same boundary: run the matching
`.preflight` ID, show its complete reviewed evidence, and after explicit human
approval pass the returned `apply_arguments` unchanged to the matching
`.apply` ID. Their helpers remain authoritative for exact GitHub snapshots,
conflict detection, attempt records, bounded READONLY verification, and
mutation non-retry. Every apply argument set also fixes the reviewed apply
workflow contract pair SHA-256.

The exact ordered handoff batch is the sole exception for state expectations
made stale by an earlier successful operation in that same approved sequence.
It reruns only the fixed later preflight, suppresses creation of a redundant
handoff, and compares the refreshed argument vector against the original under
the narrow allowlist in [approval-handoff.md](approval-handoff.md). This
internal option is not part of the CLI and never authorizes semantic changes.

## Run Artifacts

Each invocation creates:

```text
workplace/miku-scm/runs/<run-id>/
  request.json
  plan.json
  snapshot.json
  result.json
  attempt.json
```

`attempt.json` is present only for an apply workflow. It points to the
delegate's authoritative attempt record when one is returned; it does not
replace that record.

The schemas are versioned as `miku-scm.runner/v1` and
`miku-scm.runner-result/v1`. Absolute option values are not copied into
`request.json`, and credential-like options are redacted. Current workflows
do not accept credentials or authentication configuration.

Failures also create `error-event.json` under the run directory. See
[safety-cost-and-errors.md](safety-cost-and-errors.md).

## Compatibility

Existing helper commands remain supported and authoritative during migration.
The runner calls their exported parser and implementation directly, so their
fixed command arrays, approval boundaries, conflict checks, attempt records,
and no-retry behavior remain unchanged.

Add a workflow to the registry only with:

- one fixed workflow ID
- a documented mutation level and approval gate
- an existing or newly reviewed static implementation
- parser tests that reject unknown options
- contract tests for the exact allowed command surface
