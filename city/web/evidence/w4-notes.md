# W4: the interface

Phase W4 of the [web client design](../../../docs/superpowers/specs/2026-12-05-city-web-client-design.md):
the Godot client's screens as HTML over the canvas, and the flow between
them. Everything here was run on 2026-12-05 on the laptop `w1-notes.md`
names (Apple M1, Chrome 158, ANGLE Metal), against the Godot client's web
package v0.0.4 in the same Chrome. **Every feed is a fixture; nothing here
is accepted.**

## What is built

File for file with `city/godot/core/ui/` and `core/input_router.gd`:

| Web (`src/`) | Godot | What it is |
|---|---|---|
| `core/ui/ui_theme.ts` | `ui_theme.gd` | the skin from a style's `ui` block, as CSS custom properties on the interface's root |
| `core/ui/screen.ts`, `screen_stack.ts` | `screen.gd`, `screen_stack.gd` | screens as elements, each a labelled dialog; the stack gates the world and moves the focus |
| `core/ui/settings.ts` | `settings.gd` | the settings, in `localStorage` |
| `core/ui/input_glyphs.ts` | `input_glyphs.gd` | which device was used last, and the names and glyphs of its buttons |
| `core/input_router.ts` | `input_router.gd` | the input map, events from keys, pointer and controllers, intents |
| `core/ui/play_hud.ts` | `play_hud.gd` | the clock, fixture notice, prompt, hints, notices, error panel |
| `core/ui/dev_panel.ts` | `dev_panel.gd` | F3's panel, in its own skin |
| `core/ui/screens/*.ts` | `screens/*.gd` | title, game menu, settings, rebinding, join and look, About, style picker |
| `core/ui/ui.css` | (Godot's Theme) | the one layout, skinned only through the theme's properties |
| `main.ts` | `main.gd` | boot into the title or play, Esc and Start, the router, the status line, joining |

The skin: `UiTheme.fromStyle` merges a style's `ui` block over Godot's
default and turns it into custom properties (`--ui-panel`, `--ui-accent`,
`--ui-text-size`, the faces, radii, borders, shadow, the focus colour and
glow) and data attributes on the root (`data-focus` ring, glow or
underline; `data-panel` and `data-button` rounded, square or nine). The
nine-slice frame is a CSS `border-image` of the style's frame texture at its
margin, and Godot's modulates of a frame button (hover, press, disabled)
are SVG colour matrices. The faces are the style's own font files, loaded as
FontFaces at the weight a FontVariation names. Text sizes follow Godot's
rules, pixel faces snapping to their grids. The style picker lists the
packs `StyleHost` has registered; nothing names the six.

## How to reach each screen

The launch options of `core/args.gd`, in the query string
(`http://localhost:5273/?…` under `npm run dev`):

| Screen | Options | Then |
|---|---|---|
| Title | none (a plain launch), or `?title&style=voxel` | |
| Join, how to enter | the title | Explore (on a first launch) |
| Join, your look | the title | Explore, then Visitor or Observer; or Settings, Interface, Look |
| Play (HUD) | `?style=voxel&as=none` (watching), or `?style=voxel` (joining as a visitor) | |
| Game menu | `?style=voxel&as=none&open-menu`, or Esc / Start in play | |
| Visual style | the game menu | Visual style |
| Settings | the title or the game menu | Settings; Q and E (LB and RB) for the pages |
| Rebinding | Settings, Controls | Rebind… |
| About | the title or the game menu | About |
| Developer panel | `?dev` (or Settings, Developer, on) | F3 |

`open-menu`, `dev`, `title`, `as`, `look` and `fps` are acted on; `fpv`,
`camera=fpv`, `map` and `place` are said on screen as not in this build.

The capture tool's hook for a skin whose pack is not in this build:
`node tools/capture.mjs <url> --skin=<style folder>` gives the interface
that style's `ui` block (`Main.previewSkin`) while the voxel pack draws
the world.

## Passes through every screen

Each pass ran in the installed Chrome, started as `w1-notes.md` shows on
its own profile and debugging port, the page driven only through the
DevTools protocol by `tools/capture.mjs --steps=<file>`: keys as
`Input.dispatchKeyEvent`, a controller as a synthetic standard gamepad the
page reads through `navigator.getGamepads` (`--pad`), touches as
`Input.dispatchTouchEvent` (`--touch`). After every step the tool logs the
top screen, the dialog's name, the focused control and its value.

### Keyboard alone (1280 × 720, `?crowd=60&dev`, a cleared store)

| Pressed | What happened |
|---|---|
| (load) | Title; focus on Explore |
| ↑, ↓ | focus wraps to About, back to Explore |
| Enter | Join, "How will you enter?"; focus on Visitor |
| ↓, ↑, Enter | Observer, Visitor; Visitor chosen: "Your look", focus on the outfit (1 of 8) |
| →, ↓, →, ↓ | outfit 2 of 8; hair (1 of 4); hair 2 of 4; Start |
| Esc, Esc | back to the question (focus on Visitor); back to the title (focus on Explore) |
| ↓, Enter | Settings, Graphics; focus on Quality (High) |
| →, ← | Quality Low, High |
| E | Controls; focus on Mouse look sensitivity (1) |
| →, ←, ↓, ↓, Enter, Enter, ↓ | 1.25, 1; Stick; Invert look Y on, off; Rebind… |
| Enter | Controls (rebinding); focus on Move forward's key (W) |
| Enter, K | "Press a key…"; Move forward is K |
| Enter, W | "Press a key…"; Move forward is W again |
| ↓, →, Tab, Shift+Tab | Move back's key (S); its controller button (Left stick down); Move left's; back to Move back's |
| Esc | rebinding closed; focus back on Rebind… |
| E, ↓, →, ← | Interface; Text size 125%, 100% |
| Q | Controls |
| Esc | settings closed; the title, focus on Settings |
| ↓, Enter | About; focus on Open the source |
| ↓, ↓, Page Down, ↑ | the notices' text; scrolled a line, a page, a line back |
| E | the licence |
| Esc | the title, focus on About |
| ↑, ↑, Enter, ↓, ↓, Enter | Explore; Just watch: play, the HUD, no focus in the interface |
| Esc | the game menu, header "Watching"; focus on Resume |
| ↓, Enter, Esc | Visual style (focus on the Voxel card); back, focus on Visual style |
| ↓, Enter, Esc | Settings; back, focus on Settings |
| ↓, Enter, Esc | About; back, focus on About |
| Esc | the menu closed: play |
| Esc, Enter | the menu; Resume: play |
| F3 | the developer panel shown |
| Esc, ↑, Enter | the menu; up wraps to Quit to title; the title, focus on Explore |

### A controller alone (1280 × 720, `?crowd=60`, `--pad`)

| Pressed | What happened |
|---|---|
| (load) | Title; focus on Explore |
| D-pad up, down | About, Explore (the glyphs' device became "pad") |
| left stick down, centre, up, centre | Settings, then Explore: one move per push past the dead zone |
| A | Join; focus on Visitor |
| down, up, A | Observer, Visitor; "Your look", the outfit |
| right, down, right | outfit 2 of 8; hair; hair 2 of 4 |
| B, B | back to the question; back to the title |
| down, A | Settings, Graphics: Quality (High) |
| right, left | Low, High |
| RB | Controls; Mouse look sensitivity (1) |
| right, left, down, down, A, A, down | 1.25, 1; Invert look Y on, off; Rebind… |
| A | rebinding; Move forward's key (W) |
| right, A | its controller button (Left stick up); "Press a button…" |
| X | "Also used by Name tags. Swap?"; focus on Swap |
| A | swapped: Move forward is X, Name tags has none |
| Y, B | (Y does nothing on a button); B: rebinding closed, focus on Rebind… |
| RB, RB, A | Interface (Name tags off), Accessibility: Calm mode on |
| LB, LB | Interface, Controls |
| B | the title, focus on Settings |
| down, A, down, down, right, RB | About; the text, scrolled a line and a page; the licence |
| B | the title, focus on About |
| up, up, A, down, down, A | Explore; Just watch: play |
| Start | the game menu, focus on Resume |
| down, A, B | Visual style (the Voxel card); back to the menu |
| down, A, B | Settings; back to the menu |
| Start | the menu closed: play (Start closes it, as Back does) |
| Start, A | the menu; Resume: play |
| Start, up, A | the menu; Quit to title; the title, focus on Explore |

### Touch (390 × 844 at a pixel ratio of 2, a phone's screen, `--touch`)

Explore, Visitor, the outfit's and the hair's ›, Start: play, joined as a
visitor ("Visitor · joining" while the player waits for the tram in). A tap
on the hints ("Esc Menu · M Map") opened the game menu. Visual style, Back;
Settings; the Interface tab; the Name tags switch (on); the Controls tab;
Rebind…; Back; Back; About; the Licence tab; Back; Resume: play. Every tap
reached its control, the tab bar scrolling to bring a tab into view.

## Captures

All at 1280 × 662 (the Godot captures' size), a pixel ratio of 1, from the
same Chrome; the Godot web package v0.0.4 on the left, run with the same
options (`?args=-- --title --style=voxel --crowd=60` and the like) and
driven by the same keys.

- `w4-<screen>-vs-godot-web.jpg`, for the title, the Join screen and its
  look, the HUD, the developer panel, the game menu, the style picker, the
  six settings pages, rebinding and About.
- `w4-skin-<style>-{title,menu,settings}.jpg`: the title, the game menu
  and the settings in each of the six skins, at 1280 × 720. Only the voxel
  pack is in this build, so the five others' skins were applied through the
  capture tool's hook (`--skin`): their `ui` blocks, faces and frames,
  over the voxel district.
- `w4-touch-{title,menu}.jpg` and `w4-touch-{look,settings}.png`: at 390 × 844.

The repository's own `city/godot/evidence/interface-vs-sheets.png` sets the
Godot client's title, HUD and game menu beside the style sheets at
1920 × 1080; the web client's skins were compared with it by eye.

## What matches

Compared by eye screen by screen against the web package, in the voxel
skin, and fixed where they differed:

- **Wording**, word for word, including the skin's capitals ("Map & Read",
  "Quit To Title", "Reset To Defaults", "Open The Source"), the hints and
  the rebinding hints and question.
- **Order and focus**: the same buttons in the same order, the same first
  focus on every screen, the same neighbours for the arrow keys and the
  d-pad (wrapping where Godot wraps, left and right stepping a row's value),
  focus returning to the control that opened a screen when it closes.
- **Back and Esc**: Esc and B step back one screen; on the title they do
  nothing; Start closes the game menu and steps back from deeper; a
  rebinding wait takes Esc and B as Godot does.
- **Layout**: the title card at 64 px from the left with the name, the gap
  and the buttons as Godot spaces them; centred panels; the settings' 300
  and 260 px columns with every row a button's height; the rebinding table's
  columns; the look step's figure beside its rows; the picker's 320 × 180
  previews three to a row; the HUD's chips at their corners.
- **The skin**: panel, border, button fill, ink and focus ring (3 px, 2 px
  out) in voxel; in the five others, rounded and square panels, the brass and
  pixel frames, the faces, the glow round the focused control in neon noir
  and pixel art.
- **The figure** on the look step: the voxel person in the chosen outfit
  and hair, lit and turning, as Godot draws it.
- **Joining**: Explore and Visitor join through `CityWorld.join`; the
  viewer becomes the player (`person:you`), the developer panel's status
  line names them, and the menu's header says "Visitor · joining" until
  they arrive.

## What differs, and why

**Allowed by the design (the interface is HTML; the browser decides)**

- **No Quit**, on the title or in the menu: a page cannot close itself
  (Godot's own web build hides it too).
- **No Display, Vsync or Frame cap rows**, and so no "Keep this display
  setting?" question: the browser decides the window and presents at the
  display's rate. Their settings are still read and kept, so a settings
  file means the same to both clients; `fps` in the query string still caps
  the frames drawn.
- **Settings live in `localStorage`** under one key,
  `agentnagar.city.settings`, as a JSON object of the same sections and keys
  as Godot's `settings.cfg`; bindings are saved as Godot saves them (a
  physical keycode or a button number per action), with Godot's numbers.
- **Calm mode** is on when the setting is, or when the reader's system asks
  for less motion (`prefers-reduced-motion`); the setting's switch shows
  only the setting.
- **Screen readers**: every screen is a dialog named by its heading, holds
  the focus while on top, and covered screens are inert; buttons are
  buttons, switches are checkboxes with the switch role, sliders are range
  inputs with their amount, lists are selects, tabs are tabs; notices are a
  polite live region and errors an alert.

**Not built yet (the map, W5)**

- **Map & read** on the title and **Map** in the menu are hidden, as Godot
  hides them where the map cannot open; the web package shows them. M says
  "The map is not in this build yet."

**Differs: the page**

- **The focus ring hides after a click or a tap** and comes back with the
  next key or d-pad press; Godot shows it after a click too.
- **A list opens the browser's own menu** when clicked or accepted; Godot
  draws its own popup. Left and right step it, as in Godot.
- **On a touch screen the hints are the way to the game menu**: a tap on
  "Esc Menu · M Map" opens it. Godot's client has no touch control for it.
- **Below 640 px** (a phone upright) panels keep to the window, a row's
  control goes under its label, and the tab bar scrolls; Godot's narrow
  layout, below 900 px, is kept above that.
- **The About texts** are read from the site's `licenses/` folder, which the
  build does not carry yet (W8); without them the view says where they are
  and shows Three.js's licence where Godot shows its engine's. The version
  reads "Development build" unless the build is given one (`VITE_CITY_VERSION`).
- **The developer panel** is drawn in a monospace face; the web package's
  falls back to Godot's own face.
- **The look step's figure** is drawn by a small renderer of its own; its
  person is made as Godot's `StylePack.preview_figure` makes it, by
  `previewFigure` in `screens/join.ts` until the style packs carry it.

**Not done**

- **The player** (W3): nothing walks, acts or goes first person. A joined
  player's avatar is drawn where the core has it; `Main.attachPlayer` is
  where the controller attaches, and the HUD's prompt and hints are ready
  for it. Interact, More, Stop, Change look and the walk click reach
  `Main.playerIntent`, which does nothing yet; F says "First person is not
  in this build yet."
- **The station computer** (W6): its settings page is there, as in the web
  package; Disconnect and the console say the station computer is not in
  this build.

## The three targets, with the interface in

Method as `w1-notes.md`: the built site (`npm run build`) served by
`python3 -m http.server` on this machine, Chrome with its GPU in the
background, a window of 1280 × 800 (a viewport of 1280 × 713 at a pixel
ratio of 2). Another builder was driving a Chrome with the GPU on the same
laptop at the same time, so each run is preceded by the empty canvas
(`tools/baseline.html`) in the same window; a run whose baseline fell under
59 frames a second would not count. None did.

| | Target | W1 | W4, measured |
|---|---|---|---|
| Download before the first frame, brotli | 6 MB or less | 1.37 MB | **1.40 MB**: met |
| Time to the first frame | 3 s or less | 0.99 to 1.04 s | **1.04 to 1.12 s**: met |
| Frames a second, public view, crowd of 60, voxel | 55 or more | 59.8 | **59.8 and 59.9**, beside an empty canvas at 60.0: met |

Download (`node tools/capture.mjs "http://127.0.0.1:8782/?style=voxel&as=none&crowd=60" --cold --files | node tools/sizes.mjs dist`),
98 files:

| Kind | Files | As sent | brotli -q 9 |
|---|---|---|---|
| Script (the client and Three.js) | 1 | 886,400 | 217,043 |
| Module (the world core) | 1 | 2,372,700 | 492,885 |
| Models | 83 | 5,000,032 | 570,310 |
| Textures | 1 | 501 | 179 |
| Fonts | 1 | 159,184 | 100,820 |
| Data (with the interface's CSS) | 10 | 242,872 | 18,064 |
| The page | 1 | 1,445 | 645 |
| **All** | **98** | **8,663,134** | **1,399,946** |

The script grew by 90,628 bytes as sent and 25,480 with brotli for the
interface; the CSS is 10.4 kB.

First frame, cold cache, five loads of `?style=voxel&as=none&crowd=60`:
1,036, 1,049, 1,071, 1,115 and 1,121 ms; three plain launches, which open
on the title: 1,009, 1,011 and 1,034 ms.

Frames (`--settle=3000 --measure=20000`), each beside the baseline taken
just before it:

| Run | Query | fps | Median ms | p95 ms | Frames over 33 ms | Draw calls | Triangles | Page's work a frame, median / p95 ms |
|---|---|---|---|---|---|---|---|---|
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.0 | 0 | | | |
| Day, crowd 60, the HUD | `?style=voxel&as=none&crowd=60` | 59.8 | 16.7 | 17.9 | 1 (67 ms) | 651 | 1,345,508 | 4.3 / 5.3 |
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.2 | 0 | | | |
| Day, crowd 60, the game menu open | `?style=voxel&as=none&crowd=60&open-menu` | 59.9 | 16.7 | 18.2 | 1 (67 ms) | 651 | 1,345,508 | 4.3 / 5.1 |
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.1 | 0 | | | |
| Day, crowd 60, the HUD | as above | 59.9 | 16.7 | 18.1 | 1 (50 ms) | 651 | 1,345,508 | 4.3 / 5.0 |
| Empty canvas | `baseline.html` | 60.0 | 16.7 | 18.1 | 0 | | | |
| Day, crowd 60, the game menu open | as above | 59.9 | 16.7 | 18.1 | 1 (67 ms) | 651 | 1,345,508 | 2.6 / 5.0 |

As in W1, every run is bound by the display's 60 Hz; the single long
frame of each run is W1's, unexplained there too. The draw calls are 651
against W1's 650; the interface draws nothing on the canvas, and the one
call more was not traced.

## Tests

`npm run typecheck`, `npm test` (43 files, 342 tests) and `npm run build`
pass. What is ported, and each Godot test that is not with its reason, is
in [`w4-tests.md`](w4-tests.md).

## What the design did not settle

- **A document for the tests**: happy-dom 21.0.4, pinned, as the one
  development dependency added. It is lighter and quicker to start than
  jsdom and has the focus, events and form controls the screens' tests
  need; neither lays a page out, so what needs layout was looked at in
  Chrome. Only test files that make elements use it (a comment at their
  head); the others still run in plain Node.
- **Godot's GUI in a page**: the focus moves by the neighbours each screen
  sets (`Screen.link`), not by the page's order, so the arrow keys, Tab and
  the d-pad go where Godot's do. Accept presses the focused control as
  Godot's does.
- **Godot's input map in a page**: `input_router.ts` carries the project's
  actions with Godot's keycodes and button numbers, so a binding saved by
  one client means the same in the other. Keys are matched by where they
  sit for movement and by what they type for the rest, as the project's
  events say.
- **Controllers** are read once a frame through the Gamepad API, in the
  standard layout, and reported as Godot's joypad events (the triggers as
  axes, as Godot has them).
- **Switching to a pack not yet fetched** fetches its files first
  (`Main.switchStyle`); only voxel is in this build.
- **Files outside this phase's own**, changed as little as each allows:
  `core/args.ts` (what is still said as not acted on), `tools/pack_files.ts`
  (the build copies the controller glyphs, each pack's preview and its
  frame texture, and a face named as a font file), `tools/capture.mjs` (the
  options above), `tests/suite.ts` (`bootedMainInPage`, `STYLE_DIRS`), and
  the head of three tests that boot `Main`, which now run in a document.
