# Milestone 5: Growth (plan, waiting for approval)

**Done when:** one skill improves and rolls back.

## Skills with versions

- Skills are stored as versions: proposed, active or retired. Agents get only the active one.
- A new version needs passing tests **and** your click. The click is bound to the exact text shown.
- **Roll back** makes the previous version active again with one click.
- Text from documents, web pages or code output can never become a skill by itself.

## Skill tests

Each skill has a few test cases in `evals/skills/`: a request, plus plain checks on the answer
(what it must and must not contain, no model judging the model). Old and new versions run the
same cases, and the new one must pass at least as many and fix at least one.

## Jobs

| Job | When | What it proposes | Codex runs |
|---|---|---|---|
| Nightly | Once a day, only if something new happened | A summary, duplicate memories to merge, contradictions | 1 |
| Weekly | Once a week | One skill change, from failed and repeated tasks | 1 |
| Skill test | When you click | Pass or fail for old and new | 2 per case |

Nothing is merged, deleted or activated without your click. Jobs run in the same queue, count
against the 20 a day, and stop with the kill switch. If the PC is off, they run when it is next on.

## Approaches

| Approach | Trade-off | Choice |
|---|---|---|
| Versions in the database, the file in git is version 1 | Instant rollback, shown on screen | **Chosen** |
| Versions as git commits | Containers would need write access to the repository | No |
| n8n runs the schedule | Splits the rules between two places | No |

## Order

1. Skill versions, approval and rollback. Check: without passing tests and a click, nothing changes.
2. Test cases and the runner for them.
3. Nightly and weekly jobs.
4. A Skills screen.
5. Improve one real skill with you, then roll it back.

## Needed from you

Name one thing JARVIS does badly today. That becomes the first skill to improve.
