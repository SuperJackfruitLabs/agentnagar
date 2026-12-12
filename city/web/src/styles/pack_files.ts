// Which of a 3D pack's files it loads at run time, read from its style.json
// as Pack3D reads it. This file follows no GDScript file: Godot loads a
// scene the moment a pack asks for it, and a page has to ask for them all
// before the pack is built (Pack3D.assetPaths), and a build of the site has
// to know which to copy (tools/pack_files.ts). Both ask here, so the two
// lists are one. It imports nothing, so the build's own script can read it.

/**
 * Every file of `style` a 3D pack loads, as paths under the pack's folder:
 * the occupants' models, the seats' furniture, the rooms' floor tiles, the
 * props' pieces, the paving, lawn and path tiles, the clouds and the boat,
 * the presence icons, and what the pack itself asks for by name
 * (`townPieces`: its town's pieces, the far versions its kit has of its
 * planting, its face atlases; a bare name is a kit piece under `kitPrefix`,
 * a name with a folder a path as it stands).
 */
export function packFiles(style: Record<string, any>, kitPrefix: string, townPieces: readonly string[]): string[] {
  const out = new Set<string>();
  const glb = (v: unknown): void => {
    if (typeof v === "string" && v.endsWith(".glb")) {
      out.add(v);
    }
  };
  const piece = (name: unknown): void => {
    if (typeof name === "string" && name !== "") {
      out.add(name.includes("/") ? name : `${kitPrefix}${name}.glb`);
    }
  };
  for (const entry of Object.values(style.occupants ?? {}) as Record<string, any>[]) {
    glb(entry.scene);
    for (const v of Object.values(entry.by_id ?? {})) {
      glb(v);
    }
  }
  for (const entry of Object.values(style.seats ?? {}) as Record<string, any>[]) {
    glb(entry.scene);
    glb(entry.desk);
    glb(entry.terminal);
  }
  for (const entry of Object.values(style.rooms ?? {}) as Record<string, any>[]) {
    glb(entry.floor);
  }
  for (const entry of Object.values(style.props ?? {}) as Record<string, any>[]) {
    glb(entry.scene);
    glb(entry.perch);
    for (const v of entry.scenes ?? []) {
      glb(v);
    }
    for (const v of entry.meadow ?? []) {
      glb(v);
    }
  }
  for (const name of style.paving?.tiles ?? []) {
    piece(name);
  }
  if (style.lawn !== null && typeof style.lawn === "object") {
    piece(style.lawn.tile);
  }
  piece((style.paths ?? { tile: "path" }).tile);
  for (const v of style.clouds ?? []) {
    glb(v);
  }
  glb(style.boat);
  for (const entry of Object.values(style.headlines ?? {}) as Record<string, any>[]) {
    if (typeof entry.icon === "string") {
      out.add(entry.icon);
    }
  }
  for (const name of townPieces) {
    piece(name);
  }
  return [...out].sort();
}
