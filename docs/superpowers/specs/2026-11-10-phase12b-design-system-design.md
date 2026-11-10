# Phase 12b: Design system and app shell (design and plan)

Part of `2026-11-10-phase12-office-experience-roadmap.md`. Requested by the user: a more modern, more realistic, more friendly UX/UI.

## Intent
One consistent look and a real application frame instead of a row of tab buttons: a light and a dark theme, a sidebar with grouped navigation, a command palette, toasts, and a few shared components, without rewriting every view at once.

## Goals
- **Themes:** dark (current look, default for new users with a dark OS setting) and light; a choice of Light / Dark / System, remembered, applied before the first paint (no flash). The light theme works for every existing view without editing them: the slate palette is remapped through CSS variables, and the few coloured fills that need white text get an explicit rule.
- **App shell:** left sidebar with grouped navigation (Workspace: Virtual Office, Tasks, Meetings, Chat; Knowledge: Memory; Company: Command Center, Communication; Admin: LLMs for CEO/admin), icons, the active item marked (`aria-current`), collapsible to an icon rail (remembered), a header with the page title, the Ctrl+K hint and the theme switch, and a user block with Sign out (new: the API logout exists, the UI never offered it).
- **Command palette** (Ctrl/Cmd+K, also from the header button): jump to any view the user may see, switch theme, sign out; type to filter, arrows and Enter, Esc closes, focus returns to where it was.
- **Toasts:** a small notification system (`useToast`) with polite live-region announcements and auto-dismiss, available to every view.
- **UI kit** (`src/ui`): Button (primary, secondary, ghost, danger; sizes), Badge (tones), Card, Skeleton, EmptyState, Kbd, `cn`. Login is rebuilt with it.
- **Quality:** visible keyboard focus everywhere, `prefers-reduced-motion` respected, text contrast of AA for body text in both themes, works from 360 px wide (sidebar becomes the icon rail).

## Non-goals
Rewriting every view onto the kit (they keep working and gain the themes); a mobile-specific layout; custom fonts; charts; the office interaction panel (12d).

## Anti-goals
A flash of the wrong theme on load; a keyboard trap in the palette; breaking any existing view or test; hiding the LLMs entry from the people who need it or showing it to those who cannot use it.

## Constraints
No new runtime dependencies (inline SVG icons, hand-written components). Tailwind 4 theme variables are overridden by `:root[data-theme='light']`. Settings keys in localStorage: `aico.theme` (`light|dark|system`), `aico.sidebar` (`open|rail`); every storage access in try/catch. The existing view tests keep passing.

## Decided here (my calls, to be checked)
- Default theme is System (follows the OS), not forced dark.
- The sidebar groups are fixed in code (not configurable); LLMs sits in an Admin group and is shown only to ceo/admin.
- Sign out clears the token and user even if the API call fails (a dead session must not trap the user).
- Light theme coloured badges keep their dark fills; only fills that carry inherited text colour (indigo buttons) get forced white text.

## Plan (tests first)
1. Theme: `ui/theme.ts` (resolve, apply, persist), no-flash inline script, `index.css` tokens and light remap, focus ring and reduced-motion rules.
2. UI kit components and the toast store.
3. App shell: `Sidebar`, `Header`, user block with Sign out, collapse; `App.tsx` uses it.
4. Command palette.
5. Login restyle.
6. Visual check in a harness (dark and light, several views), accessibility pass, docs, review.
