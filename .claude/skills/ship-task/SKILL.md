---
name: ship-task
description: Takes one portfolio task from issue to merged pull request, using the implementer, tester and reviewer subagents.
argument-hint: "[task number, such as 01]"
disable-model-invocation: true
---

# Ship task $ARGUMENTS

You are the **orchestrator**. You hand out work, check the evidence and merge. You never write or fix project code yourself.

Khalid typed this command. That is his approval of the task, and his explicit request for the subagents, commits, pushes, PR and PR comments below. It is not approval to deploy or to change the plan.

If no task number was given, name the next open task and stop.

## Rules
- **One task at a time**, and one subagent at a time. They share a folder, a browser port and the processor, which the physics timing depends on.
- **Always a new subagent.** Never continue an earlier one, including for fixes. Start each with the Agent tool: `subagent_type` as named below, `effort: "high"`, `run_in_background: false`.
- **Short briefs.** Give the task number, branch, commit and PR, and point to the files. Do not repeat what the files say, and do not tell a checker what result you expect.
- **A result counts only for the commit it checked.** Any new commit cancels every earlier pass.
- **Everything on GitHub is public.** Before each push, and before posting each PR body or comment, run:
  `node .claude/skills/ship-task/check-private.mjs [text files to post]`
  If it fails, do not publish. Fix the text yourself, or send code back to an implementer. If a private term is already in a commit, stop and ask Khalid.
- **Three failed rounds is the limit.** Then stop and tell Khalid what keeps failing.
- Checkers must not change anything. After each one, confirm that `git status` is clean and `HEAD` has not moved.

## 1. Start
1. Read "How to run a task", "Rules for every task" and the task in `portfolio-tasks.md`.
2. Look for earlier work with `gh issue view`, `gh pr list --state all --head task/NN-short-name` and `git branch`. If the task is under way, continue from the right step instead of starting again. If its issue is closed, stop and say so.
3. Check that the issue of every task it needs is closed. For task 10 and later, also check that Khalid's decisions from the PAUSE are recorded in the plan. If not, stop.
4. Check for a clean `git status`. Then `git switch main`, `git pull --ff-only`, and `git switch -c task/NN-short-name`.

## 2. Build
Start an `implementer` with the task number and branch. If it reports a question for Khalid, stop and ask him.

## 3. Test
Start a `tester` with the task number and commit. On `FAIL`, go to "Fix".

## 4. Open the PR
1. Check for private terms, then push the branch.
2. Open the PR using `.github/pull_request_template.md`. Title: `NN: <task name>`. Include `Closes #<issue>` and the tester's evidence. If the PR exists, update its evidence instead.
3. Wait for CI in the way this session supports. If the session tells you to use a PR watcher, use that. Otherwise use `gh pr checks --watch`. If CI fails, read its log and go to "Fix". Do not rerun a failed check to make it pass.

## 5. Review
1. Start a `code-reviewer` with the PR number, task number and commit.
2. For tasks 02, 04, 05, 06, 07, 10, 11, 12, 13, 14, 15 and 16, then start a `design-reviewer` with the same details.
3. Save each report in `.scratch/`, check it for private terms, and post it unchanged with `gh pr comment --body-file`.
4. Drop blocking findings that have no proof, and say so on the PR. If you doubt a proof, run it yourself.
5. If a blocking finding remains, go to "Fix".

## Fix
1. Count the round. After the third failed round, stop.
2. Start a **new** `implementer` with the task number, branch, all open findings word for word, and what earlier rounds tried.
3. Go back to step 3, "Test". Everything runs again on the new commit.

## 6. Merge
1. Confirm that the tester, CI and every reviewer passed on the PR's current head commit.
2. **For tasks 01, 05, 09, 11, 13 and 16, stop before merging.** Give Khalid the PR link, the task's "Khalid looks at" step, and the exact commands to see it. Merge only after he approves. If he rejects it, treat his reason as a finding and go to "Fix".
3. Merge with `gh pr merge --squash --delete-branch --match-head-commit <SHA>`. Never use `--admin`.
4. `git switch main`, `git pull --ff-only`, and confirm that the issue is closed. Empty `.scratch/`.

**After task 01 only:** protect `main` with `gh api`. Require a pull request with 0 approvals, because GitHub does not let Khalid approve PRs from his own account. Require the `verify` check on an up-to-date branch, apply the rules to admins, and block force pushes and deletion. Read the settings back to confirm them.

**After task 09:** go through the PAUSE with Khalid. Record his decisions in the plan.

## 7. Report
Keep it short:
- PR link and whether it merged
- rounds needed, and what the checks caught
- values the implementer chose, notes worth acting on, and anything not checked
- the task's "Khalid looks at" step, if he has not done it yet
- the next command to type
