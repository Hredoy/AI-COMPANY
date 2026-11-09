# Virtual Office Design

Source reference: `apps/office-prototype/` (clone of the live CODERSTUFF HQ site; original untouched). Its original brief is kept at `apps/office-prototype/ORIGINAL_DESIGN.md`.

## 1. What carries over
Low-poly dollhouse single-floor layout, room/wall/door geometry, walkway graph, procedural chibi characters (formal shirt/tie, skin/hair/glasses/headset variants), pose system, guided camera director, minimap, Low-quality toggle, no-WebGL fallback.

## 2. What changes
| Prototype | Platform |
|---|---|
| Landing + receptionist Aria + visitor | Removed. App opens in the office overview with a 2D toggle. |
| Hardcoded rooms/staff in `data.js` | `office_rooms`, `office_workstations`, `employee_avatars` from the API |
| Scripted booking/support/CEO Q&A panels | Real panels: employee profile, workstation task, approvals, chat |
| Server-room "tech stack" racks | Racks = real services (Postgres, Redis, orchestrator, workers) with live health |
| Global `window.HQ`, no build | TypeScript + React + React Three Fiber + Drei, Vite |

## 3. Rooms (data-driven)
Initial set from the plan: Engineering (24 desks), Conference, MD/CEO Office, Server Room, Support, Marketing, Accounts & HR, Director's Office, Kitchen; plus SQA and Cybersecurity added. A room has `kind`, bounds, door nodes, seat/desk slots, accent colour, and a `department_id` (nullable). New departments allocate a room from a template; layout editing is admin-only and versioned.

## 4. Avatars
`employee_avatars` stores appearance params only (skin, hair style/colour, outfit, tie, glasses, headset, accessory). The same params always render the same character, so identity survives project, session and department moves. Gender presentation is a free configurable parameter, never inferred from a name. GLB styles may be added later as an alternative `style` without schema change.

## 5. Server-authoritative state
`office-state` owns, per employee: `status` (available · starting · working · waiting · in_meeting · blocked · offline), `activity`, `location` (room + slot), `pose`, `current_task_id`, `session_id`, `since`. Derived only from bus events; each event is idempotent by id. The client:
- loads a full snapshot on connect and on reconnect,
- applies `state_delta` messages,
- falls back to polling the snapshot every 15 s when the socket is down, with a visible "stale" badge.

### Event → state mapping
| Event | Status | Pose / movement |
|---|---|---|
| session.started | working | walk to desk → sit → type |
| session.waiting | waiting | sit, idle |
| task.blocked | blocked | blocked marker + blocker text on desk screen; CEO notification |
| session.completed | available | celebrate once, then idle (no "done" shown until QA/approval states say so) |
| session.failed / interrupted | offline or blocked | no activity pose |
| meeting.joined | in_meeting | walk to conference seat; speaker gets talking pose from `meeting.turn` |
| heartbeat missing > lease | offline | greyed avatar |

Rule: no pose may imply progress that is not in server state. "Completed" is shown as *implementation finished, awaiting QA*, not *approved*.

## 6. Interactions
Hover tooltip; click → profile drawer; double-click → workspace (task, logs, memory, chat); click desk → task; click conference screen → meeting panel; CEO-desk screens open dashboards. Camera: orbit, zoom, pan, department jump, floor overview, room shots; first-person walkthrough later and optional.

## 7. Performance budget
Target 60 fps on integrated GPU at 24+ avatars. Shared geometries/materials, instanced furniture, shadows only in High quality, no post-processing in Low, cap pixel ratio, avatar LOD (billboard/simple beyond distance). Verify with a frame-time test before adding features. Prototype already keeps geometry shared (`G`, material cache `M`).

## 8. Accessibility
The 2D view consumes the same snapshot/delta feed: employee list by department with status, task, and actions. Keyboard navigable; `prefers-reduced-motion` shortens camera moves.

## 9. Delivery stages
1. Port scene + rooms + avatars to R3F rendering a *seeded* roster with simulated events, clearly labelled "simulated".
2. `office-state` service + WebSocket; replace simulation with real events.
3. Workstation screens, profile drawer, click-to-inspect.
4. Conference room bound to the meeting orchestrator (speaker highlight from `meeting.turn`).
5. Additional departments and rooms; layout config UI.
