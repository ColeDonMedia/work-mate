# Design

How Work Mate already looks. Follow it on every screen.

## Feel
Quiet, dark, soft corners. The character is the point; controls stay out of the way.

## Colors
Viewer and Avatar gallery (green theme):

- background: #0f1a17
- text: #eaf6ee
- muted: #86a090
- accent: #9fe2bb
- on-accent: #0f231a
- error: #f2a0a0
- success: #9fe2bb
- focus: #9fe2bb
- input-border: rgba(159, 226, 187, .55)

The Work Mate panel uses a violet theme: background `#0f1020`, card `#181a33`, accent `#8f86ff`, muted `#a29fc4`, danger `#ffb4b4`. Tokens live at the top of `src/panel.css`, `src/shelf.css` and `src/viewer.css`.

## Type
"Segoe UI Variable", then system-ui. Controls 12px, weight 500-600. Headings 16px, weight 650.

## Spacing
Steps of 2px: 6, 8, 10, 12, 16. Radius 8-16px; pills 999px.

## Components
Native buttons, inputs, selects and dialogs. One filled accent button per view. Inputs and selects take `--line-input`; other edges take `--line`.

## Speed
Controls respond at once. Transitions .15s on border and background only; longer fades respect reduced motion.

## Accessibility
Visible 2px focus ring, keyboard path for everything, forced-colors and more-contrast styles, reduced motion honoured. Target WCAG 2.2 AA.

## References
The app's own screens (see the README screenshots).

## Quality bar
New text in all 20 languages. No clipped controls at 320px. Errors say what to do next.
