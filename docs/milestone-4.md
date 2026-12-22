# Milestone 4: Workforce (plan, waiting for approval)

**Done when:** a restricted action cannot run without your approval.

## Permission gateway and approvals

The model only returns text and *proposed* actions. Laravel checks each against a fixed list,
and anything not on the list is refused.

| Action in this milestone | Level | What happens |
|---|---|---|
| Read saved memory and documents | L0 | Already done by Laravel when building the prompt |
| Save a work document | L1 | Runs, and is logged |
| Run code in the sandbox | L1 | Runs, and is logged |
| Delete a work document | L4 | Waits for your click |

- An approval shows the exact arguments and is bound to them. If they change, it is void.
- It works once, expires after 24 hours, and is a click on screen. Voice cannot approve.
- The kill switch blocks every action, approved or not.
- No tool for sending, publishing, payments, bank transfers or contracts is built now.
  L2 (n8n) and L3 (your policy) come when there is a real workflow to allow.

## Teams and FDE

- `skills/core/fde/SKILL.md` is written from your description and given to every agent. It adds
  no permissions.
- JARVIS sends a bigger task to the CTO or COO. The lead plans at most 2 levels, creates
  specialists for that task, and checks the result. A task stops at 15 steps.
- Each agent turn is one queued Codex run. **A team task will use about 4 to 6 of your 20 daily
  runs.** Small requests stay a single run, and a team starts only when you click for it.

## Sandbox

A separate container with no network, no secrets, no database, a time limit and memory limit,
running as a normal user. Laravel passes code in and reads results through a shared folder.

## Approaches for teams

| Approach | Trade-off | Choice |
|---|---|---|
| Laravel queues one run per agent step | Every step is visible, stoppable and checked; uses more runs | **Chosen** |
| One long Codex run with its own tools | Fewer runs, but the model would act by itself | No |
| Teams built as n8n workflows | Permissions would live outside the app | No |

## Order

1. Gateway and approvals. Check: a delete cannot run without the click, or with changed
   arguments, twice, after expiry, or with the kill switch on.
2. Sandbox. Check: no network, no secrets, timeout works.
3. FDE skill, CTO and COO teams, step limit.
4. Approval and team screens.

## Needed from you

Your three office jobs would shape what the CTO and COO teams are good at. Without them the
teams stay general.
