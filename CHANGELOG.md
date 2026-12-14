# Changelog

All notable changes to ICOR Ink. Versions follow [Semantic Versioning](https://semver.org/).

## [2.0.2] - 2026-12-14

- Before transcription, confirm which handwriting image will be sent, who will process it and where the result will go.

## [2.0.1] - 2026-12-08

- ICOR kit 1.15.0: clean for the directory's source and CSS scan (Obsidian's createEl, no unnecessary type assertions, no text-decoration-color, clip-path, column-gap or :has in the settings look); nothing behaves differently
- Focus mode marks its own tab group instead of a `:has()` selector; nothing looks different

## [2.0.0] - 2026-12-08

- **The ICOR for Life 3.0 launch version.** Handwriting is rebuilt for the ICOR kit and the INKLINERL design, and works with inline objects in every note and the Context sidebar across the suite. Nothing in your notes, settings or data changes.

## [1.15.4] - 2026-12-01

### Added

- **Shapes snap to isometric paper** (Tom: "in isometric, rearranging shapes doesn't snap to isometric intersection points"). On isometric paper, a shape's corners now snap to the points where the paper's three line families meet: when a shape is drawn, when a corner is dragged, and when shapes are moved. Moving shapes now snaps to grid and dot paper too: the corner that comes nearest a point of the paper lands on it, within a few pixels, ahead of the alignment guides.

## [1.15.3] - 2026-12-01

### Fixed

- **The paper syncs with the ink** (Tom: "the page background grid, lines etc is not syncing. on iPad I have isometric while on my local version I have lines"). When a note's ink file changed on another device, an open note took only its strokes and kept its own paper, pages, paper colour and PDF, then wrote those back over the other device's choice at its next save. Now it takes the other device's sheet with the strokes, unless it has a paper change of its own that is not saved yet.

## [1.15.2] - 2026-12-01

### Fixed

- **The eraser no longer freezes Obsidian** (Tom on the iPad: "the moment I touch a line obsidian freezes and about 30 seconds later it catches up"). The eraser that cuts worked out every touched stroke again, against its whole path so far, for every pen sample: up to 240 times a second, with more work each time, until the iPad locked up. Now each stroke it touches keeps what is already gone, each frame looks only at the eraser's newest stretch, and only strokes that changed get new pieces, at most once a frame. Erasing across a full page in an iPad simulator now runs at about 60 frames a second. A pencil's shading stays with each piece as before.

## [1.15.1] - 2026-12-01

### Fixed

- **Lifting the pen no longer erases the page** (Tom: "if I release the pen it deletes everything"). Scribble to erase took any stroke that turned back on itself four times for a scribble, and then erased the scribble and everything mostly inside its outer box. A big sketching stroke that looped over the page wiped the page. Now a scribble must be compact (no longer than about two words of handwriting, and narrow across its passes), and it erases only ink its passes really cover.
- **Ink stays put while you write, for good** (Tom: "still jittering"). Pen and pencil are now drawn as a round nib along the line: a circle at every point, as wide as the pressure there, and the band between neighbouring circles. A stretch depends on its own two points only, so nothing behind the pen's tip can change. Where the pen is about to be is no longer drawn ahead of it: that guess, redrawn every frame, made the tip swing.
- **No slowdown the more you draw** (Tom: "the more I draw the worse performance gets"). A finished stretch of the line you are drawing goes onto the page once, and each frame draws only the end still moving, so a long stroke costs the same per frame as a short one. Each stroke's outline for the file is worked out once instead of for the whole page on every save. A finished stroke is thinned before it is drawn, with no visible change. In an iPad simulator, a move late in a long stroke went from 6 ms to under 0.5 ms; saving 156 strokes takes 5 ms and repainting them 3 ms.

### Added

- **Copy the last stroke's pen data** is in the paper menu now, not only in the command palette.

## [1.15.0] - 2026-12-01

### Fixed

- **Clean ink from the Apple Pencil** (Tom on the iPad: "the jittering while drawing is still there … the results look very broken"). Safari on the iPad sometimes hands over pen samples it already delivered, out of order, and Ink drew them all, so the line went back over itself: beads, saw teeth and fans. Ink now takes only samples newer than the last one, in time order. A sample without its pressure or tilt keeps the last real one. The samples are thinned to an even spacing and eased, and pressure may only change gradually, so the width swells and thins like a nib instead of jumping.
- **Ink stays put while you write.** The stroke is drawn in pieces: a finished piece is worked out once and never again, and only the last stretch at the tip is redrawn. Where the pen is about to be is drawn for that frame only, never kept. The pencil's tone is set from the start of the stroke, so the line no longer flickers lighter and darker.

### Changed

- **The pencil shades only when laid well over**: from 45 degrees down, fully at 20, the way native apps do. 1.14.0 started at 55 degrees, where many people write.

### Added

- **Copy the last stroke's pen data** (a command): the raw samples as the device sent them, to send along when a line looks wrong.

## [1.14.0] - 2026-12-01

### Added

- **Shading with the pencil** (Tom: "pencil should get tilt recognition so shading works too"). Lay the Apple Pencil flatter than about 55 degrees and the pencil draws with the side of its lead: the line grows up to four times broader and lighter, point by point, as it does on paper. Held upright it writes as before, and its pressure still only darkens it. The tilt is kept with each point, so the shading stays when you erase part of it, and it is drawn, selected and erased as far as it shows. A shape snapped from a pencil stroke is an even line as before.
- **Focus** (F, the button beside undo, or the command *Focus on the page*). Hides the rest of Obsidian (ribbon, sidebars, tabs, title and status bar) so only the page and Ink's bar are left; on a computer it also goes full screen. F, Escape or the button again brings everything back.
- **Move the bar.** Drag the grip at the bar's start to put the bar anywhere on the page; near the left or right edge it stands upright along that side, which suits an iPad held upright. Ink remembers the place on this device. Double-click the grip to put it back at the top.

### Changed

- **One row of tools.** The bar no longer wraps to a second row: the colour picker, the recent colours and the eyedropper are one button away, behind *More colours*, and Process is a compact marked button with a double check at the end of the bar. When the window is narrow the bar scrolls sideways, or stands it upright along a side.

## [1.13.0] - 2026-12-01

### Added

- **Write on a PDF.** In a notebook's paper menu, *Write on a PDF…* picks a PDF from the vault: its pages become the notebook's pages, one under the other with a band between them and the page number at the bottom, drawn with Obsidian's own PDF.js, sharp at any zoom. Your ink is kept in the note's ink file as always; the PDF is only read, never changed. The ink file remembers the PDF and its pages' sizes, so its picture is page-shaped even on a device the PDF has not reached yet (where Ink says so). *Back to plain pages* or a page size leaves the PDF. The file's picture shows your ink, not the PDF's pages (an SVG cannot show a PDF).

## [1.9.0] - 2026-12-01

What no handwriting app outside the vault can do (Tom: "a deep Obsidian integration and therefore a real use case to use the plugin over external tools").

### Added

- **Insert handwriting here.** A command and an item in the editor's menu: a new handwritten note is embedded where your cursor is, in any note, and opens in Ink beside it. The drawing shows in your note as you write, and once To text has read it, its typed text shows there too.
- **Double-click embedded ink** in any note, its picture or the embedded handwritten note, and it opens in Ink beside that note.
- **Links on the page.** Select writing, tap Link and pick a note: the ink is underlined in the link colour with the note's name beside it. Tap it with the hand, or Open on the selection bar, and that note opens. The handwritten note keeps a *Links in the ink* section listing them, so the linked notes show the handwriting in their backlinks and the graph draws the line.
- **Send as text to a note.** Select writing, tap Send and pick a note: the AI reads it (with your subscription or key, within your limits) and the text is added at the end of that note as a callout naming the handwritten note it came from. It is kept under AI Expansion too.

## [1.3.1] - 2026-12-01

### Added

- **What reading handwriting costs, and limits of Ink's own** (Tom: "whenever we add API tokens for AI access, we need an easy to access usage information, and token costs indicator + usage limits that are independent of what is set on the provider's monthly limits"). Every reading with your key records its tokens and what they cost, from a price table read from Anthropic's, Google's and OpenAI's own pricing pages, in `usage.jsonl` in Ink's plugin folder. Under the typed text, To text shows what the page cost (usually a hundredth of a cent or less) and today's and the month's spend against your limits. **Reading handwriting** in the settings shows the same, with the month's readings and tokens, and a **daily** and a **monthly spending limit** in dollars for this device: $2 and $20 by default, the same as ICOR AI Chat, and 0 turns one off. Ink checks them before each reading and says, once one is reached, that it starts again tomorrow or next month or where to raise it. A model Ink has no price for is refused while a limit is on, because a limit that cannot count is no limit.

### Changed

- **Your subscription comes first** (Tom: "if a subscription is connected, it needs to be always the preferred access instead of API access whenever possible"). On a computer where ICOR AI Chat 1.0.5 or newer finds Claude Code or Codex signed in, To text asks AI Chat's lead bot, which opens the picture there on your subscription, even when a key is set; the key is for your phone and tablet and for a computer without one. The settings say which applies on this computer.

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
