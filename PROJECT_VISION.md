# Project Vision

## Intent
The CEO manages a virtual organisation of AI employees the way one manages a real company: walk the office, see who is doing what, call a meeting, approve decisions, review delivered work. The company runs on the CEO's Windows PC and pauses safely when the PC sleeps or goes offline (Claude inference still needs an authorised connection to Anthropic).

## Goals
1. **Truthful operations.** Every dashboard, avatar pose, and chat answer comes from real backend state. Nothing animates or reports "working" unless an event caused it.
2. **Multi-project from day one.** Strict per-project isolation of repos, secrets, memory, budgets.
3. **Controlled autonomy.** Agents act freely inside authorised workspaces; merges, deploys, budget raises, elevated permissions and risky security tests need CEO approval. Agents never approve their own work.
4. **Persistent Second Brain.** Employees accumulate project/department/individual memory with governance (sources, versions, confidence, human correction).
5. **Independent QA and security** as part of delivery, with release gates.
6. **Provider-agnostic AI gateway** with routing, budgets, circuit breakers and safe fallback.
7. **Dynamic organisation.** Departments, rooms and employees are data, not code.

## Non-goals
- Not fine-tuning Claude. "Learning" = memory, retrieval, versioned instructions, evaluations.
- Not a competing task tracker. Plane stays the task source of truth.
- Not a public website. The CODERSTUFF agency site stays separate and untouched.
- No credential extraction, account rotation to evade limits, or session-token copying.

## Anti-goals (a failure even if it "works")
- A pretty 3D demo with mock data.
- Agents silently expanding their own permissions or prompts.
- Cross-project data leakage.
- Duplicate commits/deploys after a provider failover or crash.

## Principles
Server-authoritative state · least privilege · idempotent jobs · audit everything · no fake integrations (unconfigured = "live verification pending") · smallest number of services that preserves isolation · working vertical slice before breadth.
