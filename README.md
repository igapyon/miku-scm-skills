# miku-scm-skills

[日本語](#日本語)

Simple Git/GitHub synchronization with two requests: `miku-scm sync pull` and `miku-scm sync push`.

Keep your work in sync through Codex: pull shared changes into your work branch, then push your local work to the remote work branch. `igapyon-miku-scm` handles the Git steps behind these two requests, including commits when needed, PR text, backups, and verification. You can also install the independent `igapyon-github-writer` Skill to prepare GitHub text from local evidence.

## Sync with two requests

Use these requests in a cloned repository on an active work branch, with a shared base such as `main` or `devel`.

These are **requests to Codex**, not shell commands:

```text
miku-scm sync pull
miku-scm sync push
```

| Request | Sync direction | What it does |
| --- | --- | --- |
| `miku-scm sync pull` | Shared base → local work branch | Bring in shared changes while preserving local work when the checks allow it. After a PR is merged, prepare the next work branch. |
| `miku-scm sync push` | Local work → remote work branch | Commit changes when needed, prepare PR text, back up and consolidate commits, push and verify the result, then create or verify a Draft PR. |

Pull to bring in shared changes, make your changes, then push to send your work. The Skill handles the required sequence of Git operations for each request.

### What sync push handles

One `miku-scm sync push` request connects these steps:

1. Commit staged changes, if any, running the supported repository-declared checks.
2. Draft a PR title and body from the complete base-to-HEAD change range.
3. Create a backup branch and consolidate the work into a commit using that PR text as its message.
4. Push to the work branch after checking the expected remote state, verify the result, and mark the local branch with `-done`.
5. Create or verify the Draft PR and report its URL. If the PR step cannot complete, report its status and the next action.

The helper creates a Draft PR after it verifies the push, when `gh` is installed and can access the repository. If `gh` is not on PATH, push still completes and the result includes the saved draft path and manual compare URL. You review and merge the PR in GitHub. After merging, ask `miku-scm sync pull` again: it checks the merged PR and updated base before creating the next work branch. If PR creation has an uncertain result, resume only its saved operation with `repository.sync.push.pr.resume`; it will reconcile by reading and will not create a duplicate PR.

`sync push` publishes your existing work-branch commits plus the changes you staged with `git add`. Unstaged changes and untracked files stay in the worktree. Potentially sensitive staged paths require separate consent. If the shared base has advanced, it stops and asks for `sync pull`; it does not silently pull or increment a version. With nothing to publish, it returns `up-to-date`.

## Why use it?

- **Two requests for everyday sync.** Receive shared changes with `sync pull` and send your work with `sync push`. Fixed Node.js runners handle the Git sequences, checks, and result reporting behind each request.
- **A consistent explanation for review.** PR text covers the changes being consolidated and becomes the final commit message. Saved Markdown drafts can be reviewed and pasted into GitHub.
- **Changes stay tied to what was checked.** Before applying a prepared operation, the runner rechecks the relevant branch, commit, draft, and remote state. An unexpected change stops the operation.
- **Recovery evidence stays available.** Recommit creates a backup; pull retains a stash when it needs to carry local changes. Run records distinguish work that was not applied, partial completion, and an uncertain outcome that needs inspection.

## Design principle

Keep miku-scm simple enough to understand, verify, and recover. Extra automation can introduce more failure paths and make the workflow less reliable.

Prefer standard Git commands and the existing workflows. Add branches in the workflow or new saved state only when they address a concrete need and their behavior can be verified. If an exceptional case cannot be handled safely, preserve the current state, stop, and report what is needed to continue.

## Choose a Skill

The two Skills are independently installable:

| Skill | Use it for |
| --- | --- |
| [`igapyon-miku-scm`](skills/igapyon-miku-scm/SKILL.md) | Simple synchronization with `sync pull` and `sync push`, plus individual commit/recommit steps, approved Issue operations, local branch maintenance, and version/tag/Release audits. Includes PR, Release, and About drafting. |
| [`igapyon-github-writer`](skills/igapyon-github-writer/SKILL.md) | PR, Release, and About Markdown from local Git history and documents, with draft saving, branch-status reports, and approved local backup/recommit workflows. It never invokes `gh` or accesses the network. |

Both Skills require explicit invocation. Installing both does not make a writing request authorize a push. `miku-scm draft recommit push` belongs to `igapyon-miku-scm`.

## More requests to try

| Request to Codex | Result |
| --- | --- |
| `miku-scm git add commit` | Check and commit the current ordinary non-ignored changes locally, without publishing. Useful for checkpoints before the final PR commit. |
| `miku-scm draft recommit push` | Draft PR text when needed, back up, consolidate already committed work, and push. Use this when an ordinary commit is unnecessary. |
| `miku-scm: draft a completion comment for Issue #123` | Prepare and display the exact proposed comment. Posting waits for a separate exact `approve` or `miku-scm approve` reply. |
| `miku-scm: check tag and Release status` | Compare the committed version, tag, Release, and expected distribution assets without changing them. |
| `miku-scm: diagnose unused local branches` | Inspect completed and backup branches. Deletion requires a reviewed plan and separate approval. |
| `github-writer: write PR text for the current branch` | Draft and save PR Markdown from committed branch changes using local evidence only. |
| `github-writer: write GitHub About text` | Draft a short repository description from the README and project metadata. |

Reviewing and merging the PR, changing tags, and publishing Releases remain human steps. The older `miku-scm pr recommit push` spelling remains an alias.

## Install

Download `igapyon-miku-scm-skills-<version>.zip` from [GitHub Releases](https://github.com/igapyon/miku-scm-skills/releases), extract it, and copy either or both directories below into `$CODEX_HOME/skills/` (normally `~/.codex/skills/`):

```text
skills/igapyon-miku-scm/
skills/igapyon-github-writer/
```

To install from a source checkout, manually copy the desired directory from `skills/` into `$CODEX_HOME/skills/`. The checkout is the source of truth; copy in this direction only.

See [INSTALL.md](INSTALL.md) for installation steps. After installation, use the Skill's name in a Codex request, as shown above.

## Requirements

- Node.js 22 or newer is required by the included runners. Git is required by both Skills.
- `miku-scm sync pull` requires Git 2.45 or newer. GitHub CLI availability is workflow-specific; Issue operations require existing `gh` authentication. Sync push uses existing Git authentication and creates a Draft PR when `gh` is on PATH and authenticated.
- `igapyon-github-writer` uses local Git evidence only and prohibits `gh`.
- Installing a released ZIP does not require npm dependencies. Repository tests and bundle generation use Node.js built-ins and system `zip` / `unzip` tools.

The SCM workflows follow [miku-soft branch and version conventions](skills/igapyon-miku-scm/references/scm-rules.md). They resolve the shared base from repository configuration and branch records, or ask when it is unclear.

---

# 日本語

`miku-scm sync pull` と `miku-scm sync push` の2つの依頼で、Git/GitHubの同期を簡単に。

Codexへの依頼で、共有された変更を作業ブランチへ取り込み、ローカルの作業をリモートの作業ブランチへ送れます。`igapyon-miku-scm` が、この2つの依頼に必要なGit操作をまとめて実行します。必要に応じたコミット、PR文面作成、バックアップ、結果の確認も同期の流れに含まれます。ローカルの情報からGitHub向けの文章を作る、独立した `igapyon-github-writer` Skillもインストールできます。

## 2つの依頼で同期する

クローン済みのリポジトリで、`main` や `devel` などの共有ベースブランチを持つ作業ブランチに切り替えて使います。

次の例は、シェルコマンドではなく **Codexへの依頼** です。

```text
miku-scm sync pull
miku-scm sync push
```

| 依頼 | 同期の方向 | 実行すること |
| --- | --- | --- |
| `miku-scm sync pull` | 共有ベース → ローカルの作業ブランチ | 確認条件を満たす場合に、ローカルの作業を保ちながら共有された変更を取り込みます。PRのマージ後には、次の作業ブランチを準備します。 |
| `miku-scm sync push` | ローカルの作業 → リモートの作業ブランチ | 必要に応じてコミットし、PR文面を作成して、バックアップとコミットの集約を経てpushし、結果を確認してからDraft PRを作成または確認します。 |

pullで共有された変更を取り込み、作業を加えたらpushで送る。それぞれの依頼に必要な一連のGit操作をSkillが担当します。

### sync pushがまとめて行うこと

1回の `miku-scm sync push` の依頼で、次の処理をつなげて実行します。

1. ステージ済みの変更があれば、リポジトリが定義した対応するチェックを実行してコミットします。
2. ベースからHEADまでの変更全体をもとに、PRのタイトルと本文を作成します。
3. バックアップブランチを作り、PR文面をコミットメッセージに使って変更を1つのコミットにまとめます。
4. リモートの状態が想定どおりか確認して作業ブランチへpushし、結果を確認して、ローカルのブランチ名に `-done` を付けます。
5. Draft PR を作成または確認して URL を返します。PR の工程が完了できない場合は、その状態と次の操作を案内します。

pushの確認後、`gh` がインストールされ、リポジトリにアクセスできる場合は、ヘルパーがDraft PRを作成します。`gh` がPATHにない場合もpushは完了し、保存した文面のパスと手動作成用の比較URLを返します。利用者はGitHub上でPRをレビューしてマージします。マージ後にもう一度 `miku-scm sync pull` と依頼すると、マージ済みのPRと更新されたベースを確認してから、次の作業ブランチを作成します。PR作成結果が不明な場合は、`repository.sync.push.pr.resume` で同じ操作の照合だけを再開します。この再開では重複するPRを作成しません。

`sync push` は、作業ブランチのコミット済みの変更と、`git add` でステージした変更を公開します。未ステージの変更や未追跡ファイルは作業ツリーに残ります。機密情報を含む可能性があるステージ済みのパスには、別途同意が必要です。共有ベースブランチが進んでいる場合は停止して `sync pull` を案内し、暗黙のpullやバージョン更新は行いません。pushする変更がなければ `up-to-date` を返します。

## 使うメリット

- **日々の同期を2つの依頼で進められます。** `sync pull` で共有された変更を取り込み、`sync push` で作業を送れます。それぞれに必要なGit操作の手順、チェック、結果の表示は、固定されたNode.jsスクリプトが担当します。
- **レビュー向けの説明とコミットメッセージがそろいます。** PR文面は、まとめる変更の内容を説明し、そのまま最終コミットのメッセージになります。Markdownの下書きを確認してGitHubへ貼り付けられます。
- **確認した内容に結び付けて実行します。** 準備済みの操作を適用する前に、対象のブランチ、コミット、下書き、リモートの状態を再確認します。想定外の変化があれば停止します。
- **復旧の手掛かりが残ります。** 再コミット時はバックアップを作り、pullでローカルの変更を退避する必要があるときはstashを保持します。実行記録では、未適用、一部完了、結果が不確実で確認が必要な状態を区別します。

## 設計原則

miku-scm は、動作を理解しやすく、結果を確認しやすく、失敗時に復旧しやすい設計にします。便利さのために仕組みを複雑にしすぎると、かえって品質や安定性を損なうことがあります。

Git の標準機能と既存の手順を優先します。分岐や保存する状態を増やすのは、具体的な必要性があり、動作を検証できる場合に限ります。安全に処理できるか判断できない例外では、作業状態を保全して停止し、再開に必要な情報を示します。

## Skillの選び方

2つのSkillは、それぞれ独立してインストールできます。

| Skill | 用途 |
| --- | --- |
| [`igapyon-miku-scm`](skills/igapyon-miku-scm/SKILL.md) | `sync pull` と `sync push` による簡単な同期、個別のコミット・再コミット、承認を伴うIssue操作、ローカルブランチの整理、バージョン・タグ・Releaseの監査。PR・Release・Aboutの文面作成も含みます。 |
| [`igapyon-github-writer`](skills/igapyon-github-writer/SKILL.md) | ローカルのGit履歴や文書に基づくPR・Release・AboutのMarkdown作成、下書き保存、ブランチ状況の確認、承認を伴うローカルのバックアップ・再コミット。`gh` の実行やネットワーク接続は行いません。 |

どちらも明示的に呼び出して使います。両方をインストールしていても、文章作成の依頼がpushの許可になることはありません。`miku-scm draft recommit push` は `igapyon-miku-scm` が担当します。

## ほかの依頼例

| Codexへの依頼 | 結果 |
| --- | --- |
| `miku-scm git add commit` | ignore対象を除く現在の通常の変更をチェックし、ローカルでコミットします。pushは行いません。最終的なPR用コミットにまとめる前の、途中経過の保存に使えます。 |
| `miku-scm draft recommit push` | 必要に応じてPR文面を作成し、バックアップを取って、コミット済みの変更をまとめてpushします。通常のコミットが不要な場合に使います。 |
| `miku-scm で Issue #123 に対応完了のコメント案を作って` | 投稿するコメント案を準備し、全文を表示します。投稿には、別のメッセージで正確に `approve` または `miku-scm approve` と返答する必要があります。 |
| `miku-scm でタグとReleaseの状況を確認して` | コミット済みのバージョン、タグ、Release、想定される配布物を、変更せずに照合します。 |
| `miku-scm で不要なローカルブランチを診断して` | 完了済みブランチとバックアップブランチを調べます。削除には、計画の確認と別途の承認が必要です。 |
| `github-writer で今のブランチのPR文面を作って` | ローカルの情報だけを使い、ブランチのコミット済みの変更からPR用Markdownを作成・保存します。 |
| `github-writer で GitHub About を書いて` | READMEとプロジェクトのメタデータから、短いリポジトリ説明文を作成します。 |

PR のレビューとマージ、タグの変更、Release の公開は人が行います。従来の `miku-scm pr recommit push` という表記も別名として使えます。

## インストール

[GitHub Releases](https://github.com/igapyon/miku-scm-skills/releases) から `igapyon-miku-scm-skills-<version>.zip` をダウンロードして展開し、以下のどちらか、または両方のディレクトリを `$CODEX_HOME/skills/`（通常は `~/.codex/skills/`）へコピーします。

```text
skills/igapyon-miku-scm/
skills/igapyon-github-writer/
```

ソースをチェックアウトしている場合は、`skills/` から希望するSkillのディレクトリを `$CODEX_HOME/skills/` へ手動でコピーします。チェックアウトしたリポジトリを正本として、コピーはこの方向にのみ行います。

詳しい手順は [INSTALL.md](INSTALL.md) を参照してください。インストール後は、上の例のようにSkill名を含めてCodexへ依頼します。

## 動作要件

- 同梱の実行スクリプトにはNode.js 22以降が必要です。どちらのSkillにもGitが必要です。
- `miku-scm sync pull` にはGit 2.45以降が必要です。Issue操作では設定済みの `gh` 認証を使います。sync pushでは設定済みのGit認証でpushし、PATH上に `gh` があり認証済みならDraft PRを作成します。
- `igapyon-github-writer` はローカルのGit情報だけを使い、`gh` は実行しません。
- リリースされたZIPからのインストールにnpm依存パッケージは不要です。リポジトリのテストと配布物の生成には、Node.js標準機能とシステムの `zip` / `unzip` を使います。

SCMワークフローは、[miku-softのブランチ・バージョン規約](skills/igapyon-miku-scm/references/scm-rules.md) に従います。共有ベースブランチはリポジトリ設定とブランチの記録から解決し、不明な場合は利用者に確認します。
