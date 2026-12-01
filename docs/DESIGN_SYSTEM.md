# Design system

Semantic CSS variables are defined in `frontend/src/styles/index.css`. Dark mode uses the ink `#101019` canvas and `#181824` cards. Light mode uses `#f6f6fc` and white. Lavender marks interactive emphasis. Mint, rose, amber, and blue provide financial and status cues with text or an icon.

Inter Variable is bundled locally. Use grouped tabular INR values for comparisons. Panel corners use 14px radii, controls use 8–9px, and chart gridlines use the border token. Fields, buttons, links, and drawer controls support visible keyboard focus. Honor reduced motion and mobile safe-area insets.

Phase 2 module layouts use `styles/finance.css` and shared stat, icon, dialog, and transaction display components. Type labels accompany amount signs and colors. Dialogs trap focus and return focus to the trigger or main content. A category donut displays positive net category slices. Its center total and category rows include refund credits.

Phase 3 builds on the same tokens through `styles/phase3.css`. Event tabs use selected state and arrow-key navigation. Wizard steps announce the current stage and receive focus on navigation. Duplicate and extraction states use text labels alongside color.

Phase 4 adds a seven-column recurring calendar, labeled progress indicators, keyboard-scrollable report tables, and browser-print styles in `styles/planning.css`. Planning forms reuse the focus-managed financial dialog with field labels and inline validation. Use short status text alongside color for thresholds and obligations.

Future authenticated screens should use the existing violet tokens, field labels, focus styles, and responsive shell. The development API reference uses Swagger's own developer tooling styles.
