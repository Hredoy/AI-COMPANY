# Phase 12d: Virtual Office interaction (design and plan)

Part of `2026-11-10-phase12-office-experience-roadmap.md`. The office shows who is doing what; this makes it explorable: click a person, find people, see what needs attention.

## Intent
From the 3D office, answer "who is this, what are they doing, and what do I do next" in one click, without leaving the page.

## Goals (built as separate steps, each finished and shown before the next)
1. **Select and inspect.** Click a person in the 3D office to open a side panel: name, id, role, department, live status with the true activity, task, project, blocker, when the status began, the last session outcome; buttons to open Chat or Tasks. Escape, the close button or a click on empty floor closes it.
2. **Show the selection in the scene.** A ring under the selected person; the cursor becomes a pointer over people.
3. **Find people.** A search box (name, id, role) and filters (department, status); people who do not match are dimmed, and Enter selects the first match.
4. **Needs attention.** A list of people who are blocked, offline or whose last session failed; clicking one selects them.
5. **Camera.** Presets (overview, focus the selected person) with smooth movement.
6. **Minimap.** A small plan with live dots; click to select.

## Non-goals
Editing anything from the office (assigning, hiring), employee-to-employee chat, history charts.

## Anti-goals
Anything shown that the live state does not support; a panel that blocks the 3D view on small screens without a way to close it; keyboard users unable to reach the same information (the 2D directory fallback keeps working).

## Constraints
The panel reads only what the API and the live feed already provide (`RosterItem`, `EmployeeState`); no new endpoints in these steps. Text only, rendered as text. Uses the existing design system (`src/ui`, theme variables).

## Decided here (my calls, to be checked)
- The panel is an overlay on the right of the canvas, closable, not a route.
- Opening Chat or Tasks from the panel only switches the page (preselecting the person there is a later improvement, because those pages own their own selection).
- A manually injected test event is shown with a "Test event" tag, as in the nameplates.
