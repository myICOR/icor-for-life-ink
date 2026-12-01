# Changelog

All notable changes to ICOR Ink. Versions follow [Semantic Versioning](https://semver.org/).

## [1.2.1] - 2026-12-01

### Fixed
- **Ink files are about a third the size, so Sync carries them faster** (Tom: "it takes forever, or never shows up at all"). A page of handwriting was 676 KB, nine tenths of it the drawn outline, and Sync uploads the whole file after every stroke. The outline now drops points that add nothing (it stays within a fifth of a pixel of the full one) and is written in shorter numbers. The same page is now 221 KB, and it looks the same. Older files shrink the next time you draw in them.
- **Two devices drawing in one note no longer wipe each other's ink.** When Sync brings the other device's version while you have strokes not saved yet, Ink merges the two: their strokes come in, and what you added, erased or moved is kept on top. Before every save, Ink also checks whether the file changed and merges instead of writing over it.
- **A note that arrives before its ink file waits for it.** Sync carries the note and its SVG one by one. If the note came first and opened in Ink, Ink made a new, empty ink file and pointed the note at it, which could then win over the real drawing. Now Ink shows "Waiting for the ink to arrive through Sync…" (read-only) and opens the drawing as soon as it lands.

## [1.1.1] - 2026-11-30

### Fixed
- **The colour picker opens on the iPad** (Tom: "clicking it does nothing"). iPadOS opens its colour picker only for a real tap on the colour field, never for a click made in code, so the field now sits over the rainbow swatch and takes the tap itself. The colour picked last gets a swatch of its own next to it.
- **Pen, pencil and ink look different on the iPad** (Tom: "it's always the same style"). They were saved as their types but drawn too alike to tell apart. Pencil is now a thin, even, lighter line with a stronger grain. Ink is a broad nib: thick on strokes across the nib (down and to the right), a hairline along it (up and to the right), growing with pressure, as calligraphy does. Pen stays as it was.
- `package-lock.json` carries the plugin's version again.

## [1.1.0] - 2026-11-30

### Added
- **To text**, bottom left (Tom, 2026-11-30): the page, or what the lasso holds, is read by your own AI through ICOR AI Chat (its lead bot) and shown right in Ink as typed text you can copy. The text is also kept in the note under `## AI Expansion`, marked as the AI's reading with its day. On request only; your ink is never changed. Needs ICOR AI Chat with your AI set up, and internet.
- **Three ink types**: pen (pressure and tilt, as before), pencil (thinner, see-through, with grain; tilt shades) and ink, a fountain pen (thin to thick with pressure, tapered starts and ends). Keys P, N and I.
- **A colour picker** beside the four colours that follow the theme: any colour, from the system's own picker (on the iPad too). A picked colour stays the same in light and dark, and stays on its swatch for next time.
- **Shape converter**: draw a rough line, circle, ellipse, rectangle or triangle and hold the pen still for half a second at the end: it snaps to a clean shape, drawn as an even line. Undo brings your rough stroke back. Handwriting held still stays handwriting.

### Changed
- The bottom-left switch between pen and eraser is gone (it stood in for the Pencil's double-tap, which iPadOS keeps for native apps); To text takes its place.
- The ink file keeps each stroke's type and colour; a pencil stroke carries its own grain filter and a clean shape is an SVG line, so the file still reads right without the plugin. Files from 1.0 open unchanged.

### Fixed
- Grid in the paper menu has an icon again (the one it used is not in Obsidian's icon set).

## [1.0.0] - 2026-11-30

The first public release, under the PolyForm Shield License 1.0.0 (see `LICENSE`).

ICOR Ink is for writing and drawing by hand: a notebook that scrolls on without end or an infinite canvas, on blank, lined, grid or dotted paper, with a pen that feels pressure. It is made for the iPad and the Apple Pencil first. New notes land in your inbox as handwritten notes, ready to be read by hand or by your AI. Part of the ICOR for Life suite.
