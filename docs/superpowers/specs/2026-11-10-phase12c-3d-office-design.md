# Phase 12c: 3D office characters, movement and realism (design)

Part of `2026-11-10-phase12-office-experience-roadmap.md`. Chosen first by the user.

## Intent
The Virtual Office should feel like a real, lively office like the reference (`E:\coderstaff\site`, `js/people.js`, `js/props.js`, `js/world.js`): named people with believable bodies who walk through doors and sit at desks, and a viewer can see at a glance who is doing what. Anything shown as activity must be true.

## Goals
- Every employee has a visible nameplate (name, short role, status dot).
- A bubble/ribbon shows the true current activity: from `EmployeeState.activity`, `task_ref`, `blocker` (already in the live state; no event change needed). Meeting participants are seated at the conference table; the speaker is highlighted (existing `speaking` flag).
- Characters are the reference's procedural chibi (legs with knees, hands, hair styles, glasses, headset), with walk, sit, type, wave-free idle (breathing, blinking, glance) animation. Look stays deterministic from `AvatarParams`.
- Movement follows a navigation graph through doorways and corridors, never through walls or desks; people ease into turns and do not overlap when walking.
- Environment: floor, cutaway walls, desks with monitors and chairs, conference table, plants, coffee corner, server racks; soft shadows and tone mapping; Low/High quality switch with automatic fallback when frame time is poor (setting remembered in localStorage).
- 60 fps target with 24 avatars on a mid laptop; a measured frame-time check is part of the exit.

## Non-goals
glTF/asset pipeline, voice, first-person walking, side panel/filters/minimap (sub-project 12d), the design-system restyle (12b).

## Anti-goals
Fake work (an available person must never look busy; no invented activity text); walking through walls; a pretty scene that drops below usable frame rate; losing the 2D directory fallback when WebGL is unavailable.

## Constraints
- Stack stays React Three Fiber + drei + three (already installed); no new runtime dependencies unless clearly needed.
- Poses derive only from `poseFor(state)` in `office/pose.ts` (extend it, keep its truthfulness rules and tests).
- Positions come from the API layout (`layoutToScene`); the nav graph is derived from room bounds, not hard-coded to the seeded rooms, with the seeded layout (`OfficeSeeder::ROOMS`) as the test fixture. Seeded layout: two vertical corridors, x in (-4.5,-2.6) and x in (5.0,6.5), between the left rooms, the engineering/design block and the right rooms.
- Existing tests (`layout`, `pose`, `useOfficeState`, `Office`) keep passing.

## Decided here (my calls, to be checked)
- Nav graph: one waypoint per room door (on the edge facing the nearest corridor) plus corridor waypoints at each door's z; shortest path by Dijkstra; inside a room people walk straight to their target (rooms are open-plan).
- Idle people ("available") stand beside their desk with ambient animation; they do not wander (wandering would imply activity).
- Activity text comes only from the live state; before the first snapshot the bubble shows nothing and the nameplate shows an "unknown" dot.
- Quality auto-fallback: if the median of 120 frames is above 25 ms, switch to Low once and tell the user.

## Left to the builder
Exact dimensions of props, materials and colours; animation constants; label layout and level-of-detail thresholds (shrink role text and hide bubbles beyond a camera distance, always keep the name).
