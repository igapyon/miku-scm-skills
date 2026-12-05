# Sync pull

An exact `miku-scm sync pull` request authorizes
`repository.sync.pull --repo <path> --apply`. Optional fixed options are
`--remote <name>` and `--base <branch>`. This fetches the shared base into the
local work branch; it never pushes or increments a version. Do not activate
the operation for naming, design, or explanation requests.

## Requirements and base selection

Use Node.js and Git 2.45 or newer in an existing work branch. Operation and branch-base records are retained under
`workplace/miku-scm/sync/`. If they are not ignored, report a warning and add
`/workplace/miku-scm/` to Git's local `info/exclude`, then continue. No tracked
`.gitignore` edit or prior setup is required.
The automatic `-done` transition additionally requires a hosted remote with a
compatible PR API. It uses GitHub CLI when installed, or anonymous HTTPS reads
when `gh` is missing. Unavailable PR reads can use the human-confirmation path
below. A normal branch does not require PR access.

The default remote is `origin`. Resolve the shared base in this order:

1. Explicit `--base <branch>` (also accepts `<remote>/<branch>`).
2. The current branch's upstream on that remote, unless it is the published
   work branch itself.
3. The base prefix of a standard miku work-branch name.
4. The selected remote's local symbolic `HEAD`.

If unresolved, stop and request the intended `--base`; do not guess a
different branch. The current branch must differ from the base branch.

Fetch uses `git fetch <remote>` and honors the configured branch refspecs and
`remote.<name>.tagOpt`, including normal automatic tag following. Supported
refspecs map `refs/heads/` into the selected remote's `refs/remotes/` namespace,
using exact names or one wildcard, with optional negative branch refspecs.
The base must map to its expected remote-tracking ref and must not be excluded;
unsupported mappings stop before fetch. No excluded branch is fetched by override.
Narrowed mappings support no-op, fast-forward and verified next-work transitions.
Divergent replay requires complete remote-head coverage without exclusions;
otherwise stop before backup/stash because publication evidence is incomplete.

## Transition

The helper fixes the real worktree, remote identity and expanded fetch/push
URL digests and fetch/tag configuration, branch, HEAD, binary index/working
diffs and untracked contents.
It stores the execution lock `miku-scm-sync.lock` beside the persistent
operation journal under ignored `workplace/miku-scm/sync/`. Each worktree
has its own lock. Finish running sync operations before upgrading the runner.
If a lock remains in the common Git directory, finish or recover that operation
with the version that created it before using the new runner.
Existing merge, rebase,
cherry-pick, conflicts, detached HEAD, shallow history, sparse checkout and
submodules stop before work mutation.

For a normal branch there are **no GitHub PR reads**. Fetch once, then:

- base already included: preserve the worktree/index without a stash;
- HEAD behind base: fast-forward with `--no-overwrite-ignore`;
- divergent unpublished work: replay only the commits after the independently
  recorded branch creation/sync base. Require that base to remain an ancestor
  of both HEAD and the fetched base. Missing provenance, local merges, fetched
  refs sharing replay commits, or publication receipts stop automatic replay.
  The replay commits are checked against deduplicated fetched remote tips and
  matching local receipt heads with at most one `rev-list --stdin` query per
  group, excluding the recorded base in each query. Malformed or failed history
  evidence stops the pull; unresolved publication attempts remain in scope.

An exact-base no-op or safe FF records provenance. An ahead no-op with no
record does not invent one. Verified successful runner records from the older
`repository.post-merge.next-work` workflow can supply the original base.
For an ordinary manually created branch without that record, an initial pull
while HEAD still equals the shared base can establish it. Once histories have
diverged without provenance, stop for separate recovery; do not infer a
creation base from the current upstream or merge-base.
Only fetched refs and local receipts are checked for publication; do not claim
knowledge of every remote repository.

Before integration, check ignored file/directory/symlink and case collisions
in the base **and every intermediate replay tree**. An ignored directory that
contains tracked descendants is not itself a collision; ignored untracked paths
that intersect a checkout path remain blockers. Keep ignored contents out of
the stash. Create a unique backup at the old HEAD, stash staged/unstaged
and untracked work once, identify that stash by its unique message and exact
SHA, and retain it. Restore with `stash apply --index <exact-sha>` once.
Restoration conflicts are partial completion, never success.

Each ignored-path guard collects distinct candidate paths and checks them with
`git check-ignore --stdin -z --no-index` in NUL-delimited batches of at most 512
paths and 256 KiB of UTF-8 input, including the final NUL. It indexes each
case-folded directory listing once. These caches belong to one guard call only;
the checks before and after stash and before next-work checkout still collect
fresh evidence. Exit code 1 is accepted only with empty output; exit code 0
must report NUL-terminated ignored paths from that batch. Other exit codes or
malformed output stop sync rather than treating an unavailable check as a
non-ignored path. The guard never falls back to one process per path.

Replay uses exactly:

```text
git -c merge.renames=false -c merge.directoryRenames=false rebase --merge --reapply-cherry-picks --empty=stop --keep-empty --no-autostash --no-autosquash --no-update-refs --no-fork-point --onto <fetched-base-sha> <recorded-base-sha>
```

This keeps original empty commits, other branch refs and backups. A commit
that becomes empty stops for an explicit keep/drop choice.
The same two configuration overrides apply to rebase recovery and stash
restoration. Automatic rename/directory relocation can write paths absent
from the checked trees and overwrite ignored files. Preserve the original
paths and stop on any resulting conflict instead of inferring that relocation.

## Done branch exception

Local Git replacement refs or a graft file prevent the next-work transition.
Use `miku-scm recover done` to preserve the work locally.

Only on `-done`, invoke the tracked `miku-scm-sync-merge-check.mjs` read-only
helper. Its complete GitHub command surface is:

```text
gh api --method GET repos/<owner>/<repo>/pulls [--hostname <selected-host>] -f state=all -f head=<owner>:<published-branch> -f base=<base-branch> -f per_page=100
gh api --method GET repos/<owner>/<repo>/pulls/<positive-number> [--hostname <selected-host>]
```

The API host and repository names come from the selected remote, branch/base from
validated Git refs, and the PR number from the unique exact match. Use a
15-second timeout, no pagination, arbitrary fields or passthrough. There is no
`github.com` host restriction; API requests use the selected host. A result of
100 entries is incomplete and stops. Auth/JSON/API failures stop before
stash or branch creation.

Only an executable-not-found (`ENOENT`) result switches this fixed helper to
Node.js HTTPS reads of the same two PR endpoints and list filters. Derive the
API base from the selected remote host: `https://api.github.com` for GitHub.com,
`https://api.<subdomain>.ghe.com` for GHE Cloud, and
`https://<selected-host>/api/v3` for GHE Server or a compatible service, retaining
an explicit port. No host allowlist applies. This fallback sends no credentials,
reads no tokens, rejects redirects, limits each response to 1 MiB, and applies a
15-second deadline through body consumption. It uses no cache or pagination.
An installed `gh` failing authentication, authorization, or its API request does
not trigger anonymous fallback. Unavailable reads (including authentication,
non-public PRs, rate limits or connection failures) stop before stash or branch
creation and offer the human-confirmation path below. Invalid JSON, oversized
or incomplete responses and contradictory PR evidence remain hard stops.
Both transports apply all the exact PR and fetched-base checks below.

Node.js HTTPS has its own proxy and certificate configuration. For a proxy,
supported Node versions can use `NODE_USE_ENV_PROXY=1` with `HTTPS_PROXY` and
`NO_PROXY`; this is available in Node 24+ and 22.21+. For an enterprise CA, use
`NODE_EXTRA_CA_CERTS` or the supported system-CA option (`NODE_USE_SYSTEM_CA=1`
on Node 24.6+ or 22.19+). Configure these before starting the Node process.
Git's `http.proxy` and `http.sslCAInfo` are not automatically imported. Keep
certificate verification enabled. The helper reports bounded TLS/DNS/connection
codes, without printing response bodies or credentials. See the
[Node CLI documentation](https://nodejs.org/api/cli.html#node_use_env_proxy1).

### Human confirmation when PR reads are unavailable

If the freshly fetched base contains the frozen branch's current HEAD, the
helper saves `awaiting-merge-confirmation` and returns `not-applied` with
`confirmation_required: true`, the operation ID and the exact repository,
published branch, HEAD and base to confirm. When the base lacks that HEAD,
use exact PR verification or preserve the work locally with `miku-scm recover done`. Display its question and wait for
the user to confirm that a PR containing that HEAD was merged into that base.
The original `sync pull` instruction is not a merge report. A clear affirmative
reply in the same conversation authorizes:

```text
repository.sync.pull --repo <same-path> --confirm-merged <saved-operation-id> --apply
```

The Agent supplies the saved ID; the user need not copy it. A `github merge done`
reply answering this pending question continues this sync path, including staged
carryover. Do not route it through the separate compatibility entry
`repository.post-merge.next-work`, which requires its own published HEAD and
merge confirmation.
This is a human attestation; it is recorded and displayed as such, never as an
API-verified PR. No new PR reads or API authentication are needed to continue.
Verify the saved branch, HEAD, index, working contents, untracked files and remote
configuration, refetch the same base, and reject rewritten base history before
using the normal backup/stash/next-work/restore flow. Changed state invalidates
the confirmation and requires fresh inspection. Completed or superseded receipts
cannot be reused. A fresh explicit `sync pull` supersedes an unanswered question;
`--abort <saved-operation-id> --apply` cancels one without altering work.
Unmerged, mismatched or malformed PR evidence cannot be overridden this way.

### Automatic PR verification

Require exact head repository/ref/SHA and base repository/ref, then detailed
`merged: true`, `state: closed`, a valid `merged_at`, and a full
`merge_commit_sha` contained in the fetched base. This also supports squash
and rebase merges and deleted remote work branches. The suffix alone is not
merge evidence. Create one next branch from the pinned fetched base through
the shared next-work core, then carry work over; never replay the old PR.
If the current JST minute's branch name or its `-done` counterpart conflicts
with an existing Git ref, including an ancestor or descendant, use the first
free name from the following minutes.
Prepare the branch and its configuration before checkout so post-checkout
hooks see the final tracking configuration. Git's `branch.autoSetupMerge` and
`branch.autoSetupRebase` settings are preserved. Under the normal tracking
default, `git status -sb` reports `## <next-branch>...<remote>/<base>`; settings
that disable or restrict tracking are respected. Verify the shared ref before
branch creation and the created branch's SHA before checkout; a moved ref
stops the transition before switching to an unreviewed commit.
An already recorded transition in the same worktree cannot create more next
branches. If recovery used a temporary worktree, reuse the verified result
when [returning to the original worktree](runtime-done-recovery.md#return-to-normal-work).

Standalone `github merge done` on a frozen branch uses the same sync flow.
The direct `repository.post-merge.next-work` compatibility entry delegates
stash, branch transition and recovery to the shared sync-pull operation. It
requires both a human merge report and Git ancestry, and stops before backup or
stash when changes are staged or ignored checkout paths collide. Stopped work
continues with the returned operation ID through `miku-scm sync pull --resume`.
Successful push renames only the local branch with `-done`; PR lookup uses
the published branch name without that suffix. An open PR, an unmerged closed
PR, or unavailable matching evidence stops before stash or branch creation.
This transition also returns the version/recommended-tag check from the
shared next-work core; creating a tag or Release remains a separate operation.
When the pinned base commit declares `package.json.mikuScm.version`, resolve
its package SemVer and configured `v<version>` tag from that commit. An invalid
declaration leaves the transition successful, reports the version and tag as
unresolved, and adds a warning.

Successful next-work output shows `Previous branch: <old-branch>` and
`New work branch: <created-branch>` so the newly created work branch is explicit.
Up-to-date, fast-forward, rebase and incomplete results show
`Current branch: <branch>`; they do not claim a completed new-branch transition.

## Recovery

Report the retained operation, branch, backup and exact stash. The Agent
carries the returned operation ID; the user normally need not copy it.
A lock release warning accompanies the operation result. Check the lock
before starting another sync.
Only an explicit recovery request authorizes one of:

```text
repository.sync.pull --repo <path> --resume <operation-id> --apply
repository.sync.pull --repo <path> --resume <operation-id> --empty <keep|drop> --apply
repository.sync.pull --repo <path> --resume <operation-id> --resolved-carryover --apply
repository.sync.pull --repo <path> --resume <operation-id> --resolved-next-work --apply
repository.sync.pull --repo <path> --abort <operation-id> --apply
```

For an interrupted next-work transition with a complete preparation receipt,
resume verifies and switches to the same prepared branch without creating
another branch, fetching or stashing again. If preparation has no complete
receipt, its upstream differs from the saved value, or checkout/hook outcome
is unconfirmed, inspect the saved branch, pinned HEAD, tracking configuration
and hook outcome first. Only an explicit
confirmation of that resolution authorizes `--resolved-next-work`. When
already on the verified next branch, this continues without rerunning its hook.
This flag does not confirm a carryover resolution; that still requires
`--resolved-carryover` when applicable.
Resume verifies the same rebase original HEAD, branch and onto SHA, requires
conflicts resolved/staged, and continues without fetching or stashing again.
For an empty stopped commit require the explicit keep/drop selection. Abort
only the same rebase, verify the original HEAD, then restore its carryover.
`--abort` is not a general undo for an already completed fast-forward or
next-work transition; when rewinding cannot be proven safe, the helper stops
for inspection of the retained backup and stash.
After restoration starts, never reapply automatically or discard resolution
work. Inspect all paths in the retained stash, restore/resolve and stage them
as intended, then explicitly resume with `--resolved-carryover` only after the
user confirms that every carryover path is resolved. Ordinary resume never
assumes a failed or interrupted stash restoration succeeded.
An interrupted integration whose completion cannot be proven requires manual
inspection of the backup/stash. Do not guess or repeat a mutation. A stale
execution lock can be reclaimed only for the same saved operation with a
provably dead process; elapsed time alone is insufficient.

A schema 2 lock explicitly marked `initializing`, owned by a provably dead
process and with no operation directory, can be cancelled for that exact ID:

```text
repository.sync.pull --repo <path> --abort <reported-operation-id> --apply
```

The result is `cancelled`, with no work mutation; a fresh `miku-scm sync pull`
can then start. An existing operation is locked as `operation-recorded` and
uses normal recovery. Live owners, legacy/malformed records, different roots
or IDs, and an existing operation directory with missing state remain blocked
for inspection. The helper never infers safe cancellation from lock age.

Git failures retain a fixed cause category and an actionable next step in the
result. Diagnostics distinguish authentication, DNS, connection, repository,
permission and timeout failures without exposing raw stderr or credentials.
Partial operations still require their saved-operation recovery rather than
automatic mutation retries.
