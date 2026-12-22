# Milestone 4: Workforce

Status: active
Source: docs/milestone-4.md (plan)

## Objective
Permission gateway, approvals, sandbox, FDE skill, CTO/COO teams.

## Requirements
Done when a restricted action cannot run without Emon's approval. Model output is only a proposal.

## Current State
Built, reviewed and running. Not committed.

## Relevant Files
app/app/Services/{Gateway,Sandbox,Team,Skills}.php, app/app/Jobs/RecordResult.php, docker/sandbox/,
skills/core/fde/SKILL.md, app/resources/js/Approvals.jsx, app/tests/Feature/{Gateway,Team}Test.php

## Decisions / Constraints
- Tests are written despite no --tests flag: Emon's project brief asks for tests.
- No n8n, send or payment tools in this milestone.
- Sandbox runs code as nobody under a root loop; check it with `php artisan company:sandbox-check`.

## Reviewer Risks
Approval bypass; sandbox escape, hang or leftovers; team loops and daily cap; RLS on new tables.

- Emon chose (2026-12-22): any JARVIS reply may be read aloud, not only voice ones.

## Last Session
Built all of it and fixed 7 review findings. Another person or tool was editing voice/screen files at
the same time (JarvisScreen.jsx, Voice.jsx, wake.js, routes.js, CompanyController speech methods).

## Remaining Work
- No real team run yet; approval screen not clicked in a browser.

## Validation
All tests pass; sandbox check passes; one real Codex intake run.

## Review Status
code-review (inline): 7 findings, all fixed.
