# ICOR Handwriting

**Beta.** ICOR for Life 3.0 is in beta: it shows how the ICOR methodology works in Obsidian, and it will change as we learn. An update can bring breaking changes; before a breaking update touches your notes, ICOR for Life tells you what changes, makes a backup and waits for your OK.

**Works best with the ICOR for Life folder.** ICOR Handwriting is part of the ICOR for Life suite, and it is built for the free ICOR for Life folder: the scaffold with the folders, the schema, the templates and the AI instructions the plugins share. Get it at [myicor.com/obsidian](https://myicor.com/obsidian). In a vault without that folder, some features won't find what they expect, and things may not work as this README describes.

**Write by hand in your vault, and keep what you wrote.**

A handwritten note you open like a scratchpad: a notebook page that grows
downward as you write, or a canvas without edges. Your ink stays yours, as a
picture any app can show, and the note waits in your inbox until you read it
back into your system, by hand or with your AI.

Part of the [ICOR for Life](https://myicor.com/obsidian) suite. Formerly called ICOR Ink; the plugin id `icor-for-life-ink` stays, so nothing changes for an existing install.

## What it is for

- **Two modes, per note.** A **notebook**: a page of fixed width with always a
  screen of paper under your last line. A **canvas**: pan and zoom without end.
- **Paper, per note.** Blank, lines, grid or dots, with its line height, grid
  size or dot spacing. A default for new notes in the settings.
- **Pen, pencil and ink.** A pen that feels pressure (the Apple Pencil on
  Obsidian for iPad; a mouse or trackpad on the desktop), a pencil with grain
  that darkens as you press and shades broad and light when you lay it well over,
  and ink like a fountain pen; three widths, four
  colours that follow the theme, your four latest picked colours, a picker for
  any other and an eyedropper, undo and redo. Tap the pen again for its card: a
  sample stroke, pressure and smoothing for each pen, and the fountain pen's
  nib angle (left-handed too).
- **Select and change.** Draw around writing with the lasso (freehand or a
  rectangle), or draw a loop around it with the pen and tap Select. Drag to
  move, a corner to resize, the handle above to turn. The bar under the
  selection recolours, changes the width, duplicates, copies, reads it To text
  or deletes; ⌘C, ⌘X, ⌘V, ⌘D and ⌘A work too, across notes.
- **Highlighter.** A see-through marker that lies under your writing, never over
  it; hold at the end and it straightens. Three widths, four colours.
- **An eraser that cuts.** It takes away only what it touches and leaves the
  rest with clean ends, or takes whole strokes; three sizes, and it can leave
  the highlighter (or the ink) alone. Or scribble over writing with the pen
  and it is gone, no eraser needed.
- **In your vault, not beside it.** *Insert handwriting here* (a command and
  the editor's menu) puts a handwritten note right where you are writing,
  open in ICOR Handwriting beside it; once read, its typed text shows there too. Double-click
  ink embedded in any note to open it in ICOR Handwriting. Link writing on the page to a
  note: it is underlined with the note's name, a tap with the hand opens it,
  and the handwritten note lists its links, so backlinks and the graph see
  them. Send a selection's text to any note, with a link back to the ink.
- **Write on a PDF.** In the paper menu, pick a PDF from the vault and its
  pages become the notebook's pages, drawn sharply at any zoom; your ink stays
  in the note's own file, the PDF is never changed.
- **Writing magnifier.** Write large in a pane at the bottom and it lands
  small on the page, in a box you see there; reach the end of the box and it
  moves on, like a typewriter, then to the next line.
- **Paper.** Blank, lines, lines with a margin, grid, dots, Cornell notes
  (a cue column and, on pages, a summary at the foot), isometric and music
  staves. Narrow or wide ruling is the line height in millimetres.
- **Pages and paper.** A notebook can be one endless page or A4, Letter or A5
  sheets one after another, with a fresh sheet always waiting after the last
  one you wrote on and the page number at the bottom. Paper follows the theme,
  or is white, cream or dark (the ink turns light on dark paper). Line height,
  grid and dot spacing in millimetres.
- **Shapes.** Draw a rough line, arrow, circle, rectangle or triangle and hold
  the pen still at the end: it snaps to a clean shape. A nearly level line
  comes out level (and nearly upright upright, nearly diagonal diagonal);
  closed shapes get a light tint inside. Tap a shape with the lasso and drag a
  corner, an end or a side to change it; on grid, dot or isometric paper,
  corners snap to the paper and to other shapes, when drawn, dragged or moved. Still holding after it snaps, move the pen
  to grow, shrink or turn it, or to set a line's end. Moving a selection, it
  lines up with the edges and middles of other ink, with a guide line.
- **To text.** The page, or what the lasso holds, read through ICOR Agents
  where it is there, or by the AI you choose (Claude, Gemini or GPT, with your
  own key) and shown right there as typed text. On its own, on the iPad as on
  the computer.
- **iPad first, with the Apple Pencil.** Pressure, tilt (laid flat the pencil
  shades with the side of its lead), every point it reports, cleaned and
  evenly spaced, drawn as a round nib, so
  ink once drawn never moves, and hover on the iPads that have it.
- **Palm rejection.** Once a pen has written on a device, a palm or a finger
  never draws there again: one finger scrolls, two pinch. Two fingers tapped
  undo, three redo.
- **A thumb switch** for what the Pencil's double-tap does in native apps
  (iPadOS keeps the double-tap and the squeeze for them): one tap between the
  pen and the tool before it.
- **Any pen.** Android tablets with a stylus and Windows pens work the same
  way; a pen's eraser end and barrel button erase while held.
- **Focus and a bar you can move.** One row of tools; drag it by its grip
  anywhere on the page, or to the left or right edge to stand it upright
  (double-click the grip to put it back). Focus (F) hides the rest of Obsidian,
  and on a computer goes full screen, so only the page is left.
- **Process.** The check at the end of the bar (⌘↵ on a computer): open a note beside the ink and
  type it up, hand it to your AI (with ICOR Agents) to read the handwriting
  and describe the sketches, link it as context into a note or a running
  Workbench project, or archive it.

## Getting started

"New handwritten note" in the left ribbon or the command palette. The note
lands in your inbox (`00 Inbox/`, or `01 Inbox/` in an older vault) as "2026-12-02 Handwritten note" and opens in ICOR Handwriting. Name it
in its title at the top (Name this note puts the cursor there, the date stays in front),
or take the name To text read, offered as one quiet line under the title: "Name it “Roof plan”? ↵". No dialog; its ink
file follows the name. Open it again from anywhere and it
opens in ICOR Handwriting; the note icon in its header shows it as a note (its properties
and `## AI Expansion`), the pen icon brings it back.

Keys in ICOR Handwriting: P pen, N pencil, I ink, K highlighter, E eraser, L lasso, M magnifier, F focus (Escape leaves it), ⌘Z undo, ⇧⌘Z redo, Delete removes what
the lasso holds, Space and drag pans, ⌘ and scroll (or a pinch) zooms.

## The files

Every handwritten note is two files, both plain and both synced by Obsidian
Sync with its default settings:

- **The note**, `00 Inbox/2026-11-30 Handwritten note.md`, of type
  `handwriting`. Its properties hold the mode and the paper (`ink_mode`,
  `paper`, `paper_size`) and link the ink (`ink_file`); its body shows the ink
  as a picture, then `## AI Expansion`, where the text read from it goes.
- **The ink**, `10 Files/Images/Handwriting/2026-11-30 Handwritten note.svg`.
  A real SVG: every stroke a path, on a white page, so a browser or any image
  viewer shows it. The pen points themselves (with their pressure) are in the
  same file, in `<metadata id="icor-ink">`, so ICOR Handwriting opens it again exactly as
  drawn.

Without the plugin, the note is still a note that shows your drawing.

## Settings

Settings, ICOR Handwriting opens on **Start here**, then **Writing**, **Paper** and a
folded **Advanced**. Each row says what it does in one line; the "i" beside a
row says more.

- **Start here**: **Reading handwriting** says how To text reads on this
  device: "Reads through ICOR Agents · Ready" where ICOR Agents can read a
  picture (one AI setup for the suite, on your subscription or ICOR Agents'
  own key); "ICOR Agents is off" with **Turn it on** where it is installed but
  off; otherwise your own key. Then the **Mode** (Notebook or Canvas) and the
  **Paper** a new note starts on.
- **Writing**: draw with a finger (until a pen is used), scribble to erase,
  circle to select, fill shapes, snap shapes, open notes for writing.
- **Paper**: the line spacing, shown in millimetres.
- **Advanced, For phones and tablets**: your own key, for a device without
  ICOR Agents. Which AI To text asks (Claude, Gemini or GPT), its key
  (pasted once, kept in Obsidian's keychain on the device, never shown again,
  never in a file or in the vault; add it on each device you write on; each
  row links to the page that makes one:
  [Anthropic](https://platform.claude.com/settings/keys),
  [Google AI Studio](https://aistudio.google.com/apikey) or
  [OpenAI](https://platform.openai.com/api-keys)), and the model: the
  cheapest that reads pictures (`claude-haiku-5-5`, `gemini-2.5-flash-lite`,
  `gpt-5-nano`, a fraction of a cent per page on your own account) or another
  you name.
- **Spent with your key, and spending limits**: what To text has cost with your
  key today and this month on this device, against a daily and a monthly limit
  of its own ($2 and $20 by default; 0 turns one off), apart from any limit
  your provider has. It checks them before every reading and refuses one once
  a limit is reached, and refuses a model it has no price for while a limit is
  on. Each reading also shows what it cost and where today and the month stand.
- **Advanced, Keychain and Folders**: the name the key is kept under, and
  where new notes go, where Archive files them, and where the ink goes, each
  picked from your folders. Left as they are, they follow the vault's folder
  order in `_System/schema.json`: the inbox (`00 Inbox`), the handwriting
  type's folder (`04 Notes/Handwriting`) and `10 Files/Images/Handwriting`.

## What it touches

- **Writes** a new note and its SVG when you start one; the SVG as you write;
  the note's properties when you change its paper or process it; a PNG of the
  ink beside the SVG when you choose Read with AI or To text; the typed text
  To text brings back, under `## AI Expansion`; one embed line at the end of
  a note you link the ink into, and a new note when you choose to type it up in
  one. *Insert handwriting here* puts one embed line where your cursor is.
  The handwritten note's `## Links in the ink` section, kept to the links on
  its page. *Send as text* adds the read text at the end of the note you pick,
  as a callout. Archive moves the note with Obsidian's own rename, so links
  follow.
  One line per reading with your key in `usage.jsonl` in the plugin's own folder:
  the day, the AI and model, the tokens and what they cost. No text, no picture.
- **Reads** a PDF you choose to write on, to draw its pages (with Obsidian's
  own PDF.js); it never changes the PDF.
- **Never** changes an SVG that is not an ICOR Handwriting file, and never deletes a note.
- **To text** sends a picture of the page, or of what the lasso holds, and
  the instruction to read it, to the AI you chose in the settings, with your
  own key: `api.anthropic.com`, `generativelanguage.googleapis.com` or
  `api.openai.com`. Only when you press To text, and nothing else: no note
  text, no other files, no telemetry. The provider bills your own account. On
  Gemini's free tier, Google may use what you send to improve its products.
- **Through ICOR Agents**, wherever ICOR Agents (a plugin of its own) can
  show its AI a picture, To text hands the picture to ICOR Agents' lead bot
  instead, on your subscription or ICOR Agents' own key, and nothing goes out
  from ICOR Handwriting itself. Its own key is used only where ICOR Agents is not there or
  cannot read a picture. **Read with AI** hands the note to ICOR Agents, only
  when you press it.

**That one request is ICOR Handwriting's only network connection; it starts no process.**

## Good to know

- **Desktop and mobile.**
- **On INKLINE's plugin kit**: its toolbar, buttons and fields look the same as
  in every ICOR plugin and under any theme; the paper's lines are the theme's
  hairlines, so they read in the Ink and Paper rooms.
- **Beta.** If something looks off, open an issue.

## Development

`npm run gate` runs the typecheck, the build, the lint and the tests.

The pen's outline is drawn by [perfect-freehand](https://github.com/steveruizok/perfect-freehand)
(MIT, Steve Ruiz).

## Part of the ICOR for Life suite

ICOR Handwriting is one of the plugins of [ICOR for Life](https://myicor.com/obsidian): your life and work in Obsidian as plain markdown, organised by ICOR (Input, Control, Output, Refine). Each plugin works on its own. Together they work best, because they share one structure for your notes, one look and one place for your AI.

- [ICOR Objects](https://community.obsidian.md/plugins/icor-for-life-objects): your notes as connected objects, each of the right type in its folder.
- [ICOR Journal](https://community.obsidian.md/plugins/icor-for-life-journal): your journal entries as a calm journal you can browse.
- [ICOR Planner](https://community.obsidian.md/plugins/icor-for-life-planner): your week on one board, with tasks, starred email and calendars.
- [ICOR Agents](https://community.obsidian.md/plugins/icor-for-life-chat): a chat panel and bots that work from your vault.
- [ICOR Connect](https://community.obsidian.md/plugins/icor-for-life-connect): your myICOR membership inside your vault.
- [ICOR Canvases](https://community.obsidian.md/plugins/icor-for-life-canvases): ink, nested canvases, and where every note sits on them.
- **ICOR Handwriting** (this plugin): handwritten notes in a notebook or on a canvas, with a pen that feels pressure.
- [ICOR Focus](https://community.obsidian.md/plugins/icor-for-life-focus): a map of where your attention goes.
- [ICOR Outliner](https://community.obsidian.md/plugins/icor-for-life-outliner): lists that behave like an outline.
- [ICOR PDF Annotation](https://community.obsidian.md/plugins/icor-for-life-pdf-annotation): highlights on a PDF as notes in your vault.
- [ICOR Scratchpad](https://community.obsidian.md/plugins/icor-for-life-scratchpad): a floating scratchpad behind a shortcut you pick.
- [ICOR SQLite Viewer](https://community.obsidian.md/plugins/icor-for-life-sqlite-viewer): the SQLite databases in your vault, read-only, with dashboards.
- [ICOR Terminal](https://community.obsidian.md/plugins/icor-for-life-terminal): a real terminal inside your vault.
- [ICOR Interface](https://community.obsidian.md/plugins/icor-for-life-interface): the vault's look in one place, drawn by the INKLINE theme.

They are made for the ICOR for Life vault, which sets up the folders, the note types and the AI they share. Get it, and learn the ICOR way, at [myicor.com/obsidian](https://myicor.com/obsidian).

## Licence

Source available, not open source: this plugin is under the [PolyForm Shield License 1.0.0](LICENSE), held by Paperless Movement, S.L. (myICOR).

In plain words:

- **Use it for anything**: privately, at work, in your business, free of charge.
- **Change it** for your own use, and share your changes with the people you help.
- **Don't build a competing product or service on it**: no plugin, app, suite, course or coaching service, free or paid, that does what ICOR for Life or myICOR does. Coaching and setting up ICOR for Life for others is part of the myICOR membership.

Versions released before 0.2.1 stay under the MIT License, as they were published.

The licence covers the code only. "ICOR", "ICOR for Life", "myICOR" and "Paperless Movement" are trademarks of Paperless Movement, S.L.; a fork needs its own plugin id and name.

The bundled [perfect-freehand](https://github.com/steveruizok/perfect-freehand) keeps its own MIT License (Steve Ruiz) and is not under this licence.

Contributions come in under the same terms as the project, the PolyForm Shield License 1.0.0.
