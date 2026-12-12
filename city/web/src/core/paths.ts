// Follows city/godot/core/paths.gd.
//
// Where the client finds the city fixtures and each style's files. There is
// one copy of each: the fixtures under city/fixtures and the styles under
// city/godot/styles. In development the dev server serves those folders at
// these addresses, and a build copies what is loaded at run time beside the
// page (see vite.config.ts), so the addresses are the same either way. The
// licence texts of paths.gd are read by the About screen from `licenses/`
// (screens/about.ts's licencePaths), which the build fills.

/** The page's own folder, with a trailing slash. */
export function base(): string {
  return import.meta.env?.BASE_URL ?? "/";
}

export function fixturesDir(): string {
  return base() + "fixtures";
}

/** The district fixture's folder: its manifest, feed and sample panels. */
export function districtDir(): string {
  return fixturesDir() + "/district";
}

/** Where the style packs are: one folder a pack, as under city/godot/styles. */
export function stylesDir(): string {
  return base() + "styles";
}

/** The world core's module (city/scripts/build-web.sh puts it there). */
export function worldModule(): string {
  return base() + "wasm/city_web.wasm";
}

/** The text at `url`, or "" when it cannot be read (as CityPaths.read). */
export async function read(url: string): Promise<string> {
  try {
    const r = await fetch(url);
    return r.ok ? await r.text() : "";
  } catch {
    return "";
  }
}

export function districtManifest(): Promise<string> {
  return read(districtDir() + "/manifest.json");
}

export function districtFeed(): Promise<string> {
  return read(districtDir() + "/feed.jsonl");
}
