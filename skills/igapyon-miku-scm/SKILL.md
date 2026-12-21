---
name: igapyon-miku-scm
description: Simplify Git/GitHub synchronization with `miku-scm sync pull` and `miku-scm sync push`, including commits, PR text, backups, and verification. Also supports approved Issue operations, PR/Release/About drafting, maintenance, and version/tag/Release audits. Use only when the user explicitly requests an `igapyon-miku-scm` or `miku-scm` workflow, explicitly says `recommit` or `draft recommit push` to invoke the miku-soft PR-text drafting, soft-reset, and optional push flow, or requests Git/GitHub/version/repository-maintenance work under miku-soft SCM rules. Do not activate for generic Git/GitHub questions, ordinary repository inspection, or release-note writing without an explicit miku-soft SCM request.
---

# igapyon-miku-scm

Simplify routine Git/GitHub synchronization through two requests:
`miku-scm sync pull` brings shared changes into the local work branch, and
`miku-scm sync push` sends local work to the remote work branch. These are the
main entry points for the fixed miku-soft SCM workflows.

`sync pull` preserves local work when its checks allow it; on a merged `-done`
branch it prepares the next work branch. `sync push` connects any necessary
ordinary commit, one PR draft from the full branch range, a backup, recommit
using the PR text, and verified publication. Individual stages, Issue
operations, and release audits are also available through the routes below.

Fixed runners own Git/GitHub mechanics and execution records; the agent writes
public prose from collected evidence. A normal sync push creates or verifies a
Draft PR after the push is confirmed. Reviewing, marking it ready, merging, tag
changes, and Release publication remain human steps.

This Skill's directory is the **skill root**; a workflow's `--repo` is the
**target repository**. Never derive the runner path from `--repo`. GitHub
includes Enterprise and compatible hosts; use the selected remote's host and
stop at the operation that cannot access it.

If no concrete SCM task was requested, acknowledge activation and ask what the
user wants. Explanations, review, planning, and naming questions do not authorize
repository inspection or mutation.

## Route the request

| User request | Workflow |
| --- | --- |
| `miku-scm sync pull` | `repository.sync.pull --apply` |
| `miku-scm sync push` | `repository.sync.push.prepare --apply`, draft once, `repository.sync.push.draft.prepare`, then the exact returned apply workflow and argument array |
| `miku-scm sync push --resume-pr <operation-id>` | `repository.sync.push.pr.resume --repo <path> --operation <id> --apply` for that completed push |
| `miku-scm git add commit` | `work.commit --apply` |
| `miku-scm draft recommit push` or its `pr recommit push` alias | `pr.recommit.push` fixed flow; keep its explicit rewrite gate |
| bare `recommit` | PR text drafting and preflight; keep the local history rewrite gate |
| `miku-scm github merge done` | On a frozen branch, use `repository.sync.pull --apply`; a reply to a pending merge question continues its saved operation |
| `miku-scm recover done` | `repository.done.recover --apply`, following [the frozen branch procedure](references/runtime-done-recovery.md) |
| `miku-scm pending` / `miku-scm dismiss <selector>` | `github.issue.handoff.list` / `github.issue.handoff.dismiss` |
| GitHub Issue create/update/comment/label/close | Complete all preflights, review the exact handoff, then wait for exact approval before the matching apply |
| Other supported request | Select one exact ID from `scripts/miku-scm-workflow-manifest.mjs` |

For exact compound requests, finish their listed successful steps in the same
turn without asking between them. A failed gate or uncertain result stops the
sequence. Do not infer a different workflow from similar wording. `draft` means
saved PR text and a GitHub Draft PR; the human reviews and merges it. This Skill alone owns the
`draft recommit push` aliases; do not route them through `igapyon-github-writer`.

Before editing the target worktree, committing, synchronizing, or switching to
the next branch after a merge, check the current branch. For `*-done` and
`rescue/done/*`, apply [the frozen branch procedure](references/runtime-done-recovery.md)
before any normal runner call. If you used a temporary worktree for recovery,
follow [the return to normal work](references/runtime-done-recovery.md#return-to-normal-work)
before reporting that normal work can resume.

After a successful sync push that leaves
`*-done` checked out, report the Draft PR result, name that branch, say it is
frozen, and tell the user to run `miku-scm sync pull` after the PR merge before
starting new work.

## Fixed runner rules

Invoke `node <skill-root>/scripts/miku-scm-run.mjs --format <json|human>
<workflow-id> <fixed-options>`. `--format` is global and must precede the ID.
Use JSON when a later step consumes returned fields; otherwise prefer human
output. Never rerun a workflow to change its output format. Mechanical workflows
other than sync return the runner's `human_output` unchanged. For sync, explain
the result and next action in the user's language.

For every user-facing result from an SCM workflow that operates on a local
repository, append a separate context block after the runner evidence:

```text
project root: <canonical worktree root>
daybook root: <known active daybook root, or 未解決>
```

Use the real worktree root reported by the runner. If it is not reported, resolve
the supplied `--repo` path to its Git top level with a read-only query. Resolve
the daybook root only from the current execution's established daybook context;
if it is not known, say `未解決` without guessing or starting separate daybook
discovery for this field. Keep these local paths out of public PR, Issue,
Release, About, and comment text. Preserve non-sync runner `human_output`
unchanged and put the context block outside it; for sync, explain the result in
the user's language before the same context block.

**Repository selection during daybook use.**

Follow the active `igapyon-miku-daybook` skill's root resolution and Git
operation rules as the authoritative source for daybook context. The launch
root, project root, and daybook root may be different directories.
If the repository selection or root separation rules in this Skill conflict
with those in `igapyon-miku-daybook`, follow the daybook specification and
warn the user about the discrepancy.

- Honor an explicit user target first. Otherwise select the repository for the
  work being continued, including a subsequent sync for that same work.
- For new work without an established target, use the resolved project root.
  If it is unresolved and the launch root is the daybook root, use the daybook
  root. Use the daybook root for Git requests about records stored there.
- If the target remains ambiguous, ask before invoking the workflow. Verify the
  selected Git root and branch read-only and show both before invoking the runner.
  Always pass its absolute Git root explicitly as `--repo` during daybook use.
  Keep that target throughout confirmation, resume, and recovery, including
  the exact returned apply arguments for sync push.
- Keep references to project results in daybook records. When the roots differ,
  keep daybook links, paths, and resume pointers out of project files and
  repository-facing text. The context block above is conversational output only.

For a sync sequence, keep IDs and digests from this conversation. Only
`prepared` advances sync push. Use its bounded PR evidence first. If a major
change needs more detail, request the necessary paths in one read-only
`repository.sync.push.evidence.read` call before drafting. The read-only
`repository.sync.push.draft.prepare`
checks the saved plan and exact draft bytes, then returns the workflow ID and
complete argument array for apply. Execute that array once. A changed base
requires an explicit sync pull and fresh preparation. A no-op is `up-to-date`;
do not draft or publish. For pull's `confirmation_required`, show the exact
saved branch, HEAD and base, then wait for the user's answer and continue the
same operation only for a clear affirmative answer about that target.

Use the full result file only when output was cut or lacks required evidence.
Read only `result.json` and `plan.json` from that same run; verify their run,
workflow, target repository and operation identity. Never select a global latest
run or recompute expectations from changed state.

If an operation is unresolved or a remote write may have started, inspect its
saved receipt and the remote before any new attempt. Never resend automatically,
discard work, remove backups/stashes, or force-clear an operation lock. Preserve
the worktree, index, backup and recovery evidence when a workflow stops. Follow
the selected workflow's `runtime_references`; load its larger design/recovery
references only for an exception or maintenance task. See
[`workflow-routing.md`](references/workflow-routing.md).

## Authority and safety

- A read-only result or preflight is not permission to mutate. The user's
  explicit request and the workflow's gate must both cover the next action.
  Approval never transfers between workflows.
- Before tracked-content changes or ordinary commits, inspect the target branch
  and worktree. Do not mutate a frozen `-done` branch or discard unrelated work.
  `work.commit` includes ordinary non-ignored changes. Sync push commits only
  staged changes and leaves unstaged and untracked work in place.
- Potentially sensitive paths stop before committing. Show the returned paths and
  wait for explicit consent; then pass `--allow-sensitive-path` for each agreed
  path. The original commit/push request is not that consent. Local file consent
  never authorizes an Issue write.
- A standalone apply consumes the unchanged reviewed artifact and digest.
  Revalidate before applying; never retry an uncertain remote mutation.
- Public PR, Issue, Release, About and comment prose is drafted once from the
  matching `writing.*.prepare` evidence, then returns to its fixed mechanical
  preflight. Writing does not authorize mutation. Keep tag recommendations
  separate from tag changes; normal Release handoff is the human's GitHub UI.
- Never invoke `gh` directly. Use the fixed helper or its documented anonymous
  read route. Do not silently sync or overwrite the separately installed
  `igapyon-github-writer` Skill.
- Apply `igapyon-repo-conventions` only when the user explicitly requests it.

### Issue approval

For every Issue write, complete all requested preflights, use only their
returned handoff IDs, run `github.issue.handoff.review`, display the complete
review, and stop. Continue only after a **separate current user message** whose
trimmed content is exactly `approve` or `miku-scm approve`, or an exact selector
documented in [`approval-handoff.md`](references/approval-handoff.md). `はい`,
`OK`, `お願いします`, `いいね`, `承認`, uppercase, quotes, code, negation, and
prose containing `approve` are not approval. Bind approval to the current
conversation's ordered IDs, content digests, repository and workflow contract.
Use the single or batch handoff apply workflow in the reviewed order. Never
choose from global pending handoffs or expose opaque IDs as a user task. A
changed payload or contract requires a new review and approval.

An Issue request authorizes preparation only. A pending list is not a review;
`miku-scm dismiss <selector>` only changes local handoff disposition. In a
batch, any failed refresh, not-applied, conflict, or unresolved result stops
later writes. Keep confirmed success, not applied, and unknown outcomes distinct.

## Wording-specific rules

- Bare `recommit` means PR writing and preflight for the resolved branch range;
  draft from exactly `<base>..HEAD`. For a normal PR request with no explicit
  target, use the complete branch range when at least two commits are ahead;
  a one-commit branch stays a single-commit PR. Explicit commits/ranges win.
  It does not by itself authorize the local history rewrite.
- Exact `draft recommit push` (including the documented `pr recommit push`
  alias) runs the fixed preflight. Draft only when the missing draft is the sole
  blocker; then use the exact saved draft and base for its one apply.
- `miku-scm git add commit` uses the current request/TODO as a concise commit
  title when available. A version-only change may use the runner's deterministic
  title. Do not reconstruct the fixed Git command sequence.
- For current Issue status, read the default Open set once. Read closed/all only
  when explicitly needed for history or completion metrics. Labels prioritize a
  shortlist; inspect Issue content before inferring scope or completion.
- Treat platform and line-ending conventions as advisory. Report a notice and
  use available fixed commands on other platforms. Preserve source bytes and
  review digests when normalizing CRLF/CR draft text to LF.
- Draft locations are conventions: if a source uses another location, warn and
  import a working copy while retaining the source. Missing operational ignore
  setup is handled through Git's local `info/exclude`, not a tracked ignore edit.
- On a merged `-done` branch, `sync pull` carries staged, unstaged and untracked
  changes across next-branch creation. Keep its stash if one was created.
  The legacy `repository.post-merge.next-work` entry requires an empty index.

## Detailed references

Use only the selected route's runtime references for normal execution. For
design, maintenance, legacy behavior, or exceptional recovery, read the exact
documents below:

- Sync behavior and recovery: [`sync-pull.md`](references/sync-pull.md),
  [`sync-push.md`](references/sync-push.md).
- Issue handoff: [`approval-handoff.md`](references/approval-handoff.md) and
  the exact Issue workflow reference.
- Repository and branch rules: [`scm-rules.md`](references/scm-rules.md),
  [`local-git-readonly.md`](references/local-git-readonly.md),
  [`repository-maintenance.md`](references/repository-maintenance.md).
- Frozen `-done` recovery: [`done-recovery.md`](references/done-recovery.md).
- PR/Release/About writing and audit: [`github-writing-rules.md`](references/github-writing-rules.md),
  the exact topic reference, and relevant version/tag/release references.
- Runner design, errors, cost and tests: [`workflow-routing.md`](references/workflow-routing.md),
  [`deterministic-workflow-runner.md`](references/deterministic-workflow-runner.md),
  [`safety-cost-and-errors.md`](references/safety-cost-and-errors.md),
  [`runtime-and-test-suites.md`](references/runtime-and-test-suites.md),
  [`performance-benchmark.md`](references/performance-benchmark.md).

When changing this Skill, its references, scripts, contract specs or tests, use
the miku-scm fast suite while iterating and the full suite before handoff. After
changing a migrated runner, normative spec, manifest or contract test, run
`node scripts/miku-scm-workflow-contracts.mjs` and repeat it with `--check`.
For ordinary SCM work on a target repository, do not run miku-scm's own tests or
probe its installed copy. Verify the target only as requested or by that
repository's documented checks. For every task, inspect `git status -sb` and
the relevant diff; keep unrelated changes intact.

The generated
[`scripts/miku-scm-workflow-contract-lock.mjs`](scripts/miku-scm-workflow-contract-lock.mjs)
binds workflow ID, contract version, runner, normative spec, contract test and
SHA-256 pair. The generated
[`references/workflow-contracts.md`](references/workflow-contracts.md) is for
inspection; regenerate both through the contract tool, never edit them by hand.
