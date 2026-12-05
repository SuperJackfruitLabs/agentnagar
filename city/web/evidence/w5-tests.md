# W5: the Godot tests, ported and not

| Godot | Web | Ported | Not ported |
|---|---|---|---|
| `test_map_model.gd` | `map_model.test.ts` | 11 of 11 | |
| `test_map_screen.gd` | | 0 of 37 | not done: the phase stopped short (w5-notes.md) |
| `test_map_flow.gd` | | 0 of 18 | not done; its Go-as-a-player tests need the player (W3) |
| `test_map_base.gd` | | 0 of 18 | not done; its pixel-art tests are W7's |
| `test_panels.gd` | `panels.test.ts` | 1 of 8 (W1's) | the overlay, Sample, scrolling, the surfaces' levels and the list's reading: not done; the two in-play tests are W3's |
| `test_things_to_use.gd` | `things_to_use.test.ts` | as W1 | the two display tests: not done |
| `test_pack_contract.gd` | `pack_contract.test.ts` | as W1 | `test_every_pack_declares_and_draws_surfaces`: not done |
| `test_style_host.gd` | `style_host.test.ts` | as W1 | the three map-picture tests: not done |

Changed W4 tests, because the map is now built: `title.test.ts` and
`game_menu.test.ts` held Map & read and Map hidden and the d-pad's order
without them; they now hold Godot's own assertions (shown, "down to the
map"). `main.test.ts` listed `map` among the options said as not acted on;
it now lists `map` and `place` as acted on.

`npm run typecheck` passes; `npx vitest run --maxWorkers=2`: 48 files,
393 tests, all passing; `npm run build` passes.
