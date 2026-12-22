# Milestone 6: Departments

Status: active

## Objective
Add finance, marketing, sales and legal, one at a time.

## Current State
Plan in docs/milestone-6.md; waiting for Emon to pick the first department. No code.

## Relevant Files
app/app/Services/{Team,Setup,Skills,SkillTests,Context,Memories}.php, skills/, evals/

## Decisions / Constraints
- Existing workspace already has its agents: new leads need a migration, not only Setup.
- No bank, payment, contract or send tools.

## Reviewer Risks
Wrong arithmetic in finance output; department memory leaking across departments; a lead using another department's specialists.
