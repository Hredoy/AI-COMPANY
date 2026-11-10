# Phase 12c 3D Office Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Named, believable, truthful, walking characters in a furnished office, at a usable frame rate.

**Architecture:** Pure, unit-tested logic (navigation graph, pose targets, label content, quality fallback) in `apps/web/src/office/`, thin React Three Fiber components on top. Truthful state flows only from `useOfficeState` through `poseFor`/`statusLabel`.

**Tech Stack:** React 19, @react-three/fiber 9, drei 10, three 0.187, vitest 5 + Testing Library (jsdom). Tests: `pnpm --filter @aico/web test`; type check/build: `pnpm --filter @aico/web build`.

**Spec:** `docs/superpowers/specs/2026-11-10-phase12c-3d-office-design.md`

## Global Constraints
- No new runtime dependencies. Existing tests keep passing. 2D fallback (`Directory`) untouched.
- `poseFor` stays the only mapping from state to pose; an `available` or unknown person never animates as working.
- Activity text only from `EmployeeState` (`activity`, `task_ref`, `blocker`); none before the first snapshot (`loaded === false`).
- Nav graph derived from `SceneModel.rooms` bounds; seeded layout (`lobby, devops, director, server, engineering, design, conference, ceo, qa` from `apps/api/database/seeders/OfficeSeeder.php`) is the fixture.
- Quality setting key in localStorage: `aico.office.quality` (`high` | `low`); all storage access in try/catch.
- Auto-fallback: median of 120 frames above 25 ms switches to low once.

## Review Focus
- Two people needing the same chair or corridor point at once: no overlap deadlock, both arrive.
- Room with no workstation, employee without a seat: omitted, not invented (existing rule).
- State flips mid-walk (working to available to meeting): path re-plans from the current position without teleporting.
- Hidden tab / large `dt` after tab switch: no tunnelling through walls (clamp dt).
- Very long names or activity text: truncated with full text in `title`; never overflows the scene.
- WebGL context lost or unavailable: existing 2D fallback still shows.

## File Structure
- Create `apps/web/src/office/nav.ts` (+ `nav.test.ts`): graph and path.
- Create `apps/web/src/office/motion.ts` (+ `motion.test.ts`): pure pose targets and walker step.
- Create `apps/web/src/office/labels.ts` (+ `labels.test.ts`): nameplate/bubble content and level of detail.
- Create `apps/web/src/office/quality.ts` (+ `quality.test.ts`): setting storage and fallback decision.
- Create `apps/web/src/office/Character.tsx` (replaces `Avatar.tsx` visuals), `Props.tsx`, `Environment.tsx`, `Nameplate.tsx`.
- Modify `apps/web/src/office/OfficeCanvas.tsx`, `apps/web/src/views/Office.tsx` (quality toggle), `pose.ts` (add `meetingSeatFor` only if needed).
- Modify `DEVELOPMENT_STATUS.md`, `docs/architecture/IMPLEMENTATION_ROADMAP.md`.

### Task 1: Navigation graph and pathfinding

**Files:** Create `apps/web/src/office/nav.ts`, `nav.test.ts`.

**Interfaces:**
- Produces: `type Pt = { x: number; z: number }`; `interface NavGraph { nodes: Pt[]; edges: number[][] }`; `buildNavGraph(rooms: SceneRoom[]): NavGraph`; `findPath(graph: NavGraph, from: Pt, to: Pt, rooms: SceneRoom[]): Pt[]` (starts at `from`, ends at `to`; straight line when both lie in the same room or no corridor is needed); `roomAt(rooms: SceneRoom[], p: Pt): string | null`.

- [ ] **Step 1: Write failing tests** with the seeded rooms as fixture: `roomAt finds the room containing a point`; `path inside one room is a single straight segment`; `path from engineering to conference passes through the right corridor (x between 5.0 and 6.5)`; `path from lobby to ceo uses a corridor and never crosses a point outside every room and corridor` (sample points along each segment, every sample must be inside a room or a corridor strip); `unreachable target returns the direct segment` (a room with no neighbours).
- [ ] **Step 2: Run** `pnpm --filter @aico/web test -- nav`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `nav.ts`: corridor strips are the gaps between room columns found from bounds; one door node per room on the edge facing the nearest corridor at the room's mid-z; corridor nodes at each door's z; Dijkstra.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): office navigation graph`.

### Task 2: Motion and pose targets

**Files:** Create `motion.ts`, `motion.test.ts`.

**Interfaces:**
- Consumes: `Pose` from `pose.ts`, `Pt`.
- Produces: `interface Limbs { legL: number; legR: number; kneeL: number; kneeR: number; armL: number; armR: number; headY: number; hipY: number }`; `limbsFor(pose: Pose, walking: boolean, sitting: boolean, t: number, phase: number): Limbs`; `stepAlong(path: Pt[], pos: Pt, speed: number, dt: number): { pos: Pt; yaw: number; arrived: boolean; walking: boolean }` (dt clamped to 0.1 s); `separate(pos: Pt, others: Pt[], radius: number): Pt` (small push-apart used while walking).

- [ ] **Step 1: Write failing tests:** `typing pose moves both arms and keeps legs still when sitting`; `walking swings opposite legs`; `offline and idle never type` (arms static for `idle`/`offline`/`available`-mapped poses); `stepAlong advances toward the next waypoint and reports arrived at the end`; `stepAlong clamps a huge dt so it cannot skip waypoints`; `separate pushes two overlapping points apart and leaves distant points alone`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the three functions (pure; no three.js imports).
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): office motion helpers`.

### Task 3: Labels and level of detail

**Files:** Create `labels.ts`, `labels.test.ts`.

**Interfaces:**
- Consumes: `EmployeeState`, `statusLabel`.
- Produces: `interface PlateInfo { name: string; role: string; dot: 'ok' | 'busy' | 'warn' | 'muted'; bubble: string | null; full: string }`; `plateFor(name: string, role: string, state: EmployeeState | undefined, loaded: boolean): PlateInfo`; `detailAt(distance: number): 'full' | 'name' | 'dot'`.

- [ ] **Step 1: Write failing tests:** `unknown dot and no bubble before the first snapshot`; `available person has an ok dot and no bubble`; `working person shows activity and task_ref in the bubble`; `blocked person shows the blocker text`; `manual-origin state adds a test tag`; `long text is truncated to 60 chars in bubble and kept in full`; `detailAt returns full near, name mid, dot far`.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): office nameplate content`.

### Task 4: Quality setting and fallback

**Files:** Create `quality.ts`, `quality.test.ts`.

**Interfaces:** Produces `type Quality = 'high' | 'low'`; `loadQuality(): Quality` (default `high`; tolerates blocked storage); `saveQuality(q: Quality): void`; `shouldFallBack(frameMs: number[]): boolean` (true when 120 samples and median above 25).

- [ ] **Step 1: Write failing tests:** `defaults to high`; `survives storage that throws`; `round-trips low`; `fallback needs 120 samples`; `fallback triggers on slow median and not on a single spike`.
- [ ] **Step 2-4:** run (FAIL), implement, run (PASS). **Step 5: Commit** `feat(web): office quality setting`.

### Task 5: Characters, props, environment, canvas wiring

**Files:** Create `Character.tsx`, `Nameplate.tsx`, `Props.tsx`, `Environment.tsx`; Modify `OfficeCanvas.tsx`, `Office.tsx`; Modify tests `Office.test.tsx` as needed.

**Interfaces:** Consumes Tasks 1-4. Produces `<Character params pose walking sitting speaking />` driven by `limbsFor`; `<Nameplate info={PlateInfo} />` (drei `Html`, `detailAt` by camera distance); `<Environment rooms quality />` (floor, cutaway walls with door gaps matching the nav doors, desks with monitors, chairs, conference table, plants, racks in `server`, coffee corner in `lobby`); `OfficeCanvas` props gain `quality: Quality` and `onFrameSamples`.

- [ ] **Step 1: Write failing tests:** `Office shows every employee name in the DOM overlay when WebGL is mocked` (extend the existing Office test setup); `an employee in a meeting is routed to the conference room` (pure helper `targetFor(...)` exported from `motion.ts` or a small `targets.ts`, tested with the seeded fixture); `a working employee targets the desk and an available one stands beside it`; `quality toggle persists`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the components. Characters: port proportions from `E:\coderstaff\site\js\people.js` (torso capsule, head sphere, hip/knee/arm groups, hair styles, glasses, headset). Walkers use `findPath` + `stepAlong` + `separate`, re-planning when the target changes. Shadows and bloom only in `high`. `frameloop` stays `always`; sample frame times in `useFrame` and call `onFrameSamples`.
- [ ] **Step 4: Run** `pnpm --filter @aico/web test` and `pnpm --filter @aico/web build`. Expected: all pass, build clean.
- [ ] **Step 5: Commit** `feat(web): characters, props and walking office`.

### Task 6: Live check and docs

- [ ] **Step 1:** Run the stack in demo mode (`scripts\dev.ps1 -Demo`), open the office, dispatch a task, and confirm with a screenshot (headless browser if WebGL works there, otherwise ask the user to look): names visible, walker takes the corridor, working person types with the true activity text, available person shows no bubble.
- [ ] **Step 2:** Measure frame time with 24 people (`onFrameSamples` median) in High and Low; record numbers.
- [ ] **Step 3:** Update `DEVELOPMENT_STATUS.md` and the roadmap row; commit `docs: Phase 12c status`.

## Self-Review
Spec coverage: nameplates and bubble (T3, T5), characters (T5), nav through doors (T1, T5), meeting seating and targets (T5), environment and quality (T4, T5), performance measurement (T6). Names consistent across tasks. Side panel, filters and minimap stay in 12d.
