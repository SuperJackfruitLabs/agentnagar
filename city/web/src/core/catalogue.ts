// The catalogue's kinds, as the world core carries them. This file follows
// no GDScript file: in Godot `StylePack.kinds()` asks a fresh CityWorld for
// its catalogue the first time it is called; a page has the world's module
// only once it has loaded, so the client reads the catalogue then and
// keeps it here for the packs and the geometry that ask for it.

import type { Dict } from "./gd";

let byId: Record<string, Dict> = {};

/** Takes the catalogue as `CityWorld.catalogueJson()` gives it. */
export function setCatalogue(json: string): void {
  byId = {};
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(json);
  } catch {
    parsed = null;
  }
  for (const k of (parsed as Dict | null)?.kinds ?? []) {
    byId[String(k.id)] = k;
  }
}

/** The catalogue's kinds by ID, in its order. */
export function kinds(): Readonly<Record<string, Dict>> {
  return byId;
}
