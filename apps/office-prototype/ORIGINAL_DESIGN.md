# CODERSTUFF HQ — Virtual Office Website (design brief)

> Branch: `claude/virtual-office-hq`. The previous cinematic scroll-film design lives on `claude/friendly-maxwell-ptediw`.

## 1. Concept
The website **is** a building. Visitors don't scroll a page — they *walk into CODERSTUFF HQ*, are greeted by a receptionist,
and are escorted to the room that matches their intent. Every business function is a room with a team of mini 3D employees.

## 2. Brainstorm → decisions
| Question | Options considered | Decision |
|---|---|---|
| Navigation model | free first-person walk (WASD) / click-to-move / **guided escort + minimap** | Guided escort: lowest friction, works on touch, always reaches the goal in ≤1 click. Minimap + "Where to?" menu = shortcuts. Drag-to-look for exploration. |
| Visual style | photoreal / **stylised low-poly "dollhouse cutaway"** / isometric 2.5D | Low-poly dollhouse cutaway: reads instantly as an office, cheap on GPUs, characters stay charming. Neon accents keep the CODERSTUFF identity. |
| Characters | glTF models / **procedural chibi characters** | Procedural (primitives): zero asset weight, unlimited variants (skin/hair/outfit/accessories), skeletal-style pose system (sit, type, walk, wave). |
| Receptionist AI | real LLM / **scripted dialogue engine** | Scripted now (static demo); the dialogue layer is isolated so an LLM/API can replace it later. |
| Layout | multi-floor / **single floor, rooms in a row off a central hall** | One floor → every room visible from one overview shot; reception sits in front like a real lobby. |
| Rendering | plain / **light shadows + bloom post pass** | Shadows + bloom for neon, with a Low-quality switch (no shadows/post). |

## 3. User journey
1. **Landing** – outside the building (overview shot, slow orbit) → `Enter HQ`.
2. **Reception** – Aria (virtual receptionist) greets, asks the visitor's name, then asks *what brings you here?*
3. Visitor picks an intent → Aria **escorts them** (camera chase-cam, glowing guide line on the floor) → room panel opens.
4. In any room, **"Where to next?"** brings Aria's menu back; minimap and room signs are shortcuts.

| Intent | Room | Team in room | Functionality (static demo data) |
|---|---|---|---|
| Book a project | **Project Studio** | PM + designer at holo table | 4-step booking wizard (type → budget/timeline → details → slot), confirmation ref + `.ics` download, saved in localStorage |
| I need support | **Support Center** | 4 headset agents | New ticket, FAQ, system status, scripted live chat |
| Check your tech stack | **Server Room** | Sysadmin + 6 labelled racks | Click a rack (3D or list) → technologies, proficiency, projects |
| Know your services | **Engineering Floor → Marketing Studio** | Dev team / marketing team | Service cards per department, spotlight a team member, "next department" tour |
| Talk with the CEO | **Chairman's Office** | CEO + assistant | Welcome note, ask-the-CEO chat (suggested questions), request-a-meeting form |

> Assumption: the brief said "check our **stake**" — interpreted as **tech stack** (Server Room). Easy to repurpose (e.g. "partners/investors") later.

## 4. Floor plan (x →, z ↓ toward camera)
```
 [Tech 16][Marketing 12][Support 12][Server 10][Studio 12][CEO 12]   z -18..-4 (open fronts face the hall)
 ──────────────────────── Central hall (z -4..6) ─────────────────
                      [ Lobby / Reception ]                           z 6..20 (camera enters from south)
```

## 5. Interaction details
- Hover a character → name/role tooltip; click → speech bubble quote. Click Aria → reopens menu.
- Drag = look around, wheel = zoom (small limits so the scene never breaks). Room lights brighten for the active room.
- Wandering staff patrol the hall for life; hosts stand and wave when the visitor arrives.

## 6. Architecture (no build step)
`data.js` (all content) · `people.js` (characters + walkers) · `props.js` (textures + furniture) · `world.js` (scene, rooms, camera director, post)
· `ui.js` (dialog, panels, minimap, labels) · `main.js` (flow/state). Everything hangs off `window.HQ`.

## 7. Quality, a11y, fallback
- Low-quality toggle; `prefers-reduced-motion` shortens camera moves; keyboard-reachable menu/minimap; all room functions are plain HTML panels.
- No WebGL → the same dialog + panels run over a static backdrop (teleport instead of walking).

## 8. Going dynamic later
Booking/ticket/meeting forms → POST endpoints · staff/services/stack/FAQ → CMS JSON (same shape as `data.js`) · Aria/CEO chat → LLM API.
