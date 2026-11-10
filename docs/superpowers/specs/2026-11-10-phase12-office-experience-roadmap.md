# Phase 12: Office experience, attachments, UX and gap-filling (roadmap)

This is a roadmap of five independent sub-projects, to be built one at a time, each with its own design, plan, tests and review. Phase 11b (Windows service) is paused until the user answers the Task Scheduler vs true service question.

## Findings that drive the plan
- **Reference** (`E:\coderstaff\site`, also in `apps/office-prototype`): procedural chibi people with legs, knees, hands, hair styles, glasses, headsets; walk cycle along paths; sit, type and wave poses; speech bubbles; name labels; minimap; chase camera; furniture props; bloom with a Low-quality switch.
- **Current app** (`apps/web/src/office`): box-shaped avatars (`Avatar.tsx`), straight-line walking between desk and a spot beside it (walks through furniture and walls), one small room label per room and no employee names, a flat floor with transparent room tiles, no props, no click interaction, no side panel. State is truthful (poses come from live events only) and must stay so.
- **Attachments:** none exist in the API or the web app.
- **UI:** `index.css` is only the Tailwind import; each view styles itself ad hoc.
- **Automatos comparison:** its extras worth borrowing are repository code graph, knowledge graph, reusable playbooks, cost visibility. Its model catalogue and Composio tools are not needed now (OmniRoute gateway profiles already cover models).

## Principles (carry over, binding on every sub-project)
- The office shows only what is true. An employee's activity text comes from real events or API data; nothing is invented. Ambient animation (breathing, blinking, looking around) is cosmetic and allowed; fake work is not. Demo/simulated sessions stay labelled.
- Agents never call the API back; the worker receives what it needs through the dispatch payload or files placed for it.
- Uploaded content is untrusted data: never executed, never treated as instructions by agents, never served inline as HTML/SVG.

## Order (decided by the user on 2026-11-10)
| # | Sub-project | Note |
|---|---|---|
| 1 | **12c 3D office** (spec and plan: `2026-11-10-phase12c-3d-office-design.md`, plan of the same date) | User asked for this first. |
| 2 | **11b Task Scheduler "service"** | User chose Task Scheduler: scripts that start the stack at logon with logs and restarts, plus a daily backup task. Install is user-run; nothing is registered by tests. |
| 3 | **12f LLMs menu** | See below. |
| 4 | 12a Attachments for tasks and meetings | |
| 5 | 12b Design system and app shell | The 3D work uses minimal styling until this lands; the LLMs menu uses the existing look. |
| 6 | 12d Office interaction UI | Builds on 12c. |
| 7 | 12e Gap-fill | |

## 12f LLMs menu (connections, status, connect, live test)
**Goal:** one screen to see every model connection (execution profiles from `config/profiles.json`: Claude Code subscription, Codex, API-key gateways such as OmniRoute) with real status, fix what is not connected, and run a live test.
- Status per profile from the worker-manager's existing preflight (logged in? login expiring? gateway reachable? key variable present?) with the reason text, never the secret.
- Connect: guided steps per kind (run `claude auth login` for subscription profiles, set the named environment variable for API-key profiles, enter a gateway base URL), validated server-side; secrets are written only to the user's own env/profile store, never echoed, never stored in the database or sent to the browser.
- Live test: a tool-less one-turn prompt through the profile (the existing `chat` task class), showing latency, model name and the reply, with cost recorded and a timeout; clearly labelled as a real call.
- Needs an API read endpoint over the worker-manager preflight and a guarded test endpoint (CEO/admin only, rate-limited, audited). Design to be written when this sub-project starts; the exact secret-handling choice is the main thing to settle then.
## 12a Attachments (tasks and meetings)
**Goal:** attach files when creating or editing a task or a meeting; agents working the task, or speaking in the meeting, can read them.
- Data: `attachments` (id, attachable_type `task|meeting`, attachable_id, project_id, original_name, stored_name, mime, bytes, sha256, uploaded_by, created_at). Files under private storage, never web-served directly.
- API: multipart upload (size limit and allowlist of types: text, markdown, json, csv, pdf, common images; configurable), list, download (attachment disposition, `X-Content-Type-Options: nosniff`), delete (uploader or CEO/admin/manager). `ProjectAccess` applies; audited.
- Agents: on dispatch, the API places read-only copies in a per-task directory the worker mounts at a fixed relative path in the worktree area (not committed), and the prompt lists file names and sizes and says the contents are untrusted data. For meetings, text-like files are extracted (size-capped) into the turn context with the same warning; images and PDFs beyond the cap are listed by name only until a vision/PDF path is verified.
- Web: drag-and-drop and file picker in the task and meeting forms, chips with remove, upload progress, error text verbatim.
- Out of scope: virus scanning, OCR, versioning.
- Review focus: path traversal in names, oversized files, mime spoofing, SVG/HTML downloads, cross-project access, deleting a file an agent is reading, duplicate uploads.

## 12b Design system and shell
**Goal:** modern, consistent, accessible.
- Design tokens (colour, spacing, radius, type scale, elevation) with light and dark themes; a small component set (button, input, select, dialog, drawer, tabs, table, badge, toast, skeleton, empty state, command palette Ctrl+K).
- App shell: collapsible sidebar with grouped navigation (Office, Work, People, Quality, Memory), top bar with project switcher, connection badge, user menu.
- Migrate existing views incrementally; no behaviour changes; existing tests keep passing.
- Accessibility: focus rings, keyboard navigation, contrast checks, reduced-motion respected.
- Dependencies: decide whether to adopt a headless library (Radix) or hand-roll; builder's call, default Radix primitives with Tailwind 4.

## 12c 3D office: characters, movement, realism
**Goal:** "good enough like the reference", with every employee named and visibly doing what they truly are doing.
- Characters: port the reference procedural chibi (`js/people.js`) to React Three Fiber: legs with knees, walk cycle, sit, type, wave, look-around idle; AvatarParams from the API drive look (add accessories and outfits; keep deterministic from employee id).
- Names: always-visible nameplate above each person (name, role, small status dot); level-of-detail so 24+ people stay readable (shrink or hide role at distance).
- Activity: a bubble or ribbon showing the true current activity from events (task title, "in meeting with X", "blocked: reason", "offline"), with a Simulated tag in demo mode. Needs the event payload to carry task id/title and an activity string (check `packages/events` and the PHP list, contract-tested).
- Movement: a navigation graph (doorways per room, hall waypoints) so people walk along corridors and through doors, not through walls; smooth turning; collision-light separation between walkers; meeting participants walk to the meeting table and sit around it.
- Environment: walls with cutaway, floor materials, desks with monitors, chairs, plants, meeting table, coffee corner, server racks in DevOps; soft shadows, tone mapping, optional bloom; Low/High quality switch with auto-fallback after a frame-time check.
- Performance: instancing for repeated props, avatars as lightweight groups; target 60 fps with 24 avatars on a mid laptop; frame-time test at the gate.
- Out of scope: glTF assets, voice, first-person walking.

## 12d Office interaction UI
- Click an employee: side panel with profile, current task and session state, recent log lines, cost so far, links to Task, Chat, Memory.
- Filters: by project and department; dim others; search by name.
- Camera presets: overview, focus a room, follow an employee; minimap with live dots; legend for status colours and markers.
- Activity feed (recent events), "needs attention" list (blocked, awaiting approval, failed session) that focuses the person on click.
- Keyboard accessible; reduced-motion safe; works with the 2D directory fallback.

## 12e Gap-fill candidates (ranked, each its own small design)
1. **Second Brain link graph** from Obsidian wikilinks (cheap, high value, extends Phase 8).
2. **Task templates / playbooks**: saved multi-task workflows a manager can instantiate.
3. **Cost and usage dashboard** per employee, project and model (overlaps Phase 11 analytics).
4. **Repository CodeGraph** (file and symbol index feeding retrieval); larger, later.
5. Deferred: external tool catalogue (MCP), voice, mobile app.

## Open questions for the user
- Phase 11 acceptance scenarios 1-14 and A-H are still not written down anywhere.
