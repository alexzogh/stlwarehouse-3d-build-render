# STLWarehouse Studio — Design System (MASTER)

Design tokens and component specs for the offline Tauri desktop tool.

## Target

- **Product type:** 3D modeling / CAD / render desktop application (editor tool,
  not a landing page). Catalog matches: *Photo Editor & Filters* and
  *Construction/Architecture* product rows.
- **Style:** `minimalism-and-swiss-style` (active) + dark-mode pro-tool variant.
  Catalog keywords: clean, functional, grid-based, high contrast, essential
  elements only, no decorative shadows/gradients.
- **Stack:** vanilla HTML + CSS (Tauri webview), no framework.

## Color tokens (dark)

| Token | Value | Role |
|---|---|---|
| `--bg-app` | `#0e1014` | app chrome / deepest layer |
| `--bg-surface` | `#15181e` | sidebar, top bar, status bar |
| `--bg-raised` | `#1c2029` | inputs, buttons, object rows |
| `--bg-hover` | `#232936` | hover states |
| `--border` | `#262d3a` | hairline borders |
| `--border-strong` | `#3a4356` | emphasized borders, slider tracks |
| `--text` | `#e9ecf2` | primary text (contrast > 7:1 on surface) |
| `--text-muted` | `#9aa4b5` | secondary text (> 4.5:1) |
| `--text-faint` | `#677182` | disabled / hints |
| `--accent` | `#4f8dff` | blueprint blue: primary actions, focus ring, active tab |
| `--accent-hover` | `#71a3ff` | accent hover |
| `--accent-soft` | `rgba(79,141,255,.14)` | accent washes |
| `--success` | `#3ecf8e` | ok statuses |
| `--danger` | `#f4536b` | destructive actions |
| `--selection` | `#ffc400` | object selection — **must match the 3D BoxHelper color** (viewer.js `0xffc400`) |

Single-accent rule (Swiss): one interactive accent (blue). Amber is reserved
for 3D selection semantics only; red for destructive; green for success.

## Typography

- **UI stack:** `Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`
  (system fallbacks — the app is offline; no webfont download).
- **Numeric stack:** `"JetBrains Mono", "Cascadia Mono", Consolas, monospace`
  for transform fields, measurement labels, status readouts.
- Scale: base 14px; panel titles 11px uppercase, letter-spacing .08em, muted;
  brand 14px/600; status bar 11px.

## Layout

- **Top command bar (48px):** brand · segmented section tabs (role=tablist) ·
  undo/redo · file actions (icon buttons) · shortcuts popover.
- **Left tool sidebar (340px default, resizable and collapsible):** collapsible `<details>` panels grouped per
  workspace. Library, Build, Surface, Print and Studio share a single scene.
- **Viewport + bottom status bar (28px):** model info, dimensions, Properties inspector toggle and history. The inspector floats over the viewport on narrow displays.

## Components

- **Buttons:** raised surface, 1px border, 6px radius, 150–180ms hover
  (background/border shift only — no shadows). `.btn-primary` = accent fill.
- **Icon buttons:** 32×32, transparent until hover.
- **Segmented tabs:** container `--bg-raised`, active segment lighter + text.
- **Fields:** label-left / control-right rows; selects custom-arrow; ranges
  custom 4px track + 14px accent thumb; checkboxes rendered as switches.
- **Object rows:** icon + name; selected = amber left bar + soft amber wash.
- **Panels:** `<details>` with chevron that rotates 90° when open.

## Motion & a11y

- Transitions 150–200ms ease; `prefers-reduced-motion: reduce` disables all.
- `:focus-visible` 2px accent ring, 2px offset, on every operable control.
- `cursor: pointer` on all clickable elements.
- Native semantics: `<button>`, real checkboxes, `role=tablist/tab` with
  `aria-selected`, `aria-pressed` on gizmo toggles, `role=status` +
  `aria-live=polite` on status lines.
- Text reflows; no clipped labels; `word-break` on info/status lines.

## Anti-patterns (avoid)

- No emoji icons (inline SVG sprite only), no gradients/shadows on chrome,
  no purple/pink AI gradients, no color-only status meaning, no hover-only
  actions, no keyboard traps.

## Pre-delivery checklist

- [x] No emojis as icons (SVG sprite)
- [x] cursor-pointer on clickable elements
- [x] Hover transitions 150–200ms
- [x] Text contrast ≥ 4.5:1 (muted text verified on surface)
- [x] Visible focus states
- [x] prefers-reduced-motion respected
- [x] Selection color matches 3D viewport highlight