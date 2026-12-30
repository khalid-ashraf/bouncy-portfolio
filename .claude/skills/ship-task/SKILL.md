---
name: ship-task
description: Starts one portfolio task in its own new thread, in the same thread group as the orchestrator. The new thread does the work with /run-task.
argument-hint: "[task number, such as 04]"
disable-model-invocation: true
---

# Ship task $ARGUMENTS

You are the **orchestrator**. You decide whether a task can start, start it in its own thread, and look after the plan. The task's thread does everything else.

Khalid typed this command. That is his approval of the task, and his explicit request for one new thread that runs `/run-task`, with the subagents, commits, pushes, PR and PR comments described there. It is **not** approval to merge, deploy or change the plan.

If no task number was given, name the next open task and stop.

## Rules
- **Never do the task's work here.** Do not build, test, review, fix, open its PR or start its subagents, even if the change is small or the launch fails.
- **One task at a time.** Every task works in this same folder, because the planning files exist only here. While a task is under way, do not switch branches or change files in it.
- **One thread per task.** Fixes, questions and the merge stay in that task's thread. If Khalid brings one of them here, give him the thread's link, or pass on his exact words with `t3_thread_send` if he asks you to. The exception is a merge: he gives that decision in the task's thread or on GitHub.
- The T3 Code tools may load late, so search for them by name before you call one missing. If this session really has no `t3_thread_launch`, stop. Tell Khalid to open a new session in this folder and type `/run-task NN` there.

## 1. Check that it can start
1. Read "How to run a task" and the task's entry in `portfolio-tasks.md`. If its issue is closed, stop and say so.
2. Look for a thread that already has this task: `t3_thread_list` with `titleContains: "Ship task NN:"` and `allProjects: true`. If there is one, give Khalid its link and stop. Do not open a second one.
3. Look for another task under way: an open PR from a `task/` branch, a local `task/` branch, or a current branch other than `main`.
   - If its PR is still open, or it has no PR yet, stop. Say which task it is and link its thread.
   - If its PR was merged, it only needs cleaning up. Send its thread "The PR is merged. Do 'After the merge'." and use `t3_thread_wait` until it is done. If it has no thread, do "After the merge" from `.claude/skills/run-task/SKILL.md` yourself.
4. Check that the issue of every task it needs is closed.
5. For task 10 and later, check that Khalid's decisions from the PAUSE are recorded in the plan. If not, go through the PAUSE with him here, record what he decides, and only then go on.
6. Check for a clean `git status` on `main`, then run `git pull --ff-only`.

If a check fails, stop and tell Khalid what is in the way.

## 2. Start the thread
1. Get this thread's id from `currentThreadId` in `t3_thread_list`. Read its `group` with `t3_thread_read`.
2. Find the project whose `workspaceRoot` is this folder with `t3_project_list`.
3. Call `t3_thread_launch` once with:
   - `title`: `Ship task NN: <task name>`
   - `message`: `/run-task NN`, and nothing else, so that it runs as a command
   - `projectId`: that project
   - `modelSelection`: `{ "instanceId": "claudeAgent", "model": "claude-opus-5-6", "options": { "effort": "high" } }`, because that thread builds the task itself. If there is a newer Opus or this one is gone, use the newest from `orchestrator_capabilities` and say so.
   - `workspaceStrategy`: `{ "type": "root" }`. Never a worktree, because the planning files would be missing.
   - `clientRequestId`: `ship-task-NN`. If the call fails or times out, retry with the same one, so that it cannot open two threads.
4. If this thread has a group, call `t3_thread_group` with `action: "group"`, the new thread's id, and the group's `id`, `name` and `icon` exactly as you read them. If it has none, skip this. Do not create a group.
5. Read the new thread back. Confirm that it started, and that its group matches this one. If only the grouping failed, leave the thread running and tell Khalid.

## 3. Report and stop
Give Khalid the thread's link, and say that its questions, its PR and the merge decision will come up there. Then end your turn. Do not wait for the task or keep checking on it.

If he asks later how it is going, read the thread and its PR, and answer from those.
