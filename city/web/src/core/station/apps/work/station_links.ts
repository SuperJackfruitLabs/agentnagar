// Follows city/godot/core/station/apps/work/station_links.gd.
//
// Which Superpipeline agent works at each station, as the player said, kept
// on this device. No route links an AgentPod station to its Superpipeline
// agent (spec section 10, "found while planning Part B"), so the Work app
// asks once per station and keeps the answer here: station ID to agent ID,
// "" for None. IDs only, nothing else.
//
// Godot keeps them in a ConfigFile at `user://station_links.cfg`, a
// `[links]` section of station = agent. A page has no files; the links are
// kept in the page's storage (`localStorage` in play), under `PATH` as its
// key, as a JSON object of the same section. Tests give their own storage
// and path, as Godot's give their own path.

/** What the links are kept in: the two calls of the Web Storage interface used. */
export type LinkStorage = Pick<Storage, "getItem" | "setItem">;

/** Where the links are kept; tests give their own path. */
export const PATH = "user://station_links.cfg";
export const SECTION = "links";

/** The page's own storage, or null where there is none (a test run in Node). */
export function pageStorage(): LinkStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The file at `path`: its sections, or null when it cannot be read. */
function load(storage: LinkStorage | null, path: string): Record<string, Record<string, string>> | null {
  const text = storage?.getItem(path);
  if (text === null || text === undefined) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, Record<string, string>>) : null;
  } catch {
    return null;
  }
}

/** The agent kept for `stationId` in `path`: its ID, "" for None, or null when none was chosen. */
export function readLink(path: string, stationId: string, storage: LinkStorage | null = pageStorage()): string | null {
  const file = load(storage, path);
  const section = file?.[SECTION];
  if (section === undefined || section === null || typeof section !== "object" || !Object.hasOwn(section, stationId)) {
    return null;
  }
  return String(section[stationId]);
}

/** Keeps `agentId` ("" for None) for `stationId` in `path`, beside the other stations' links. */
export function storeLink(path: string, stationId: string, agentId: string, storage: LinkStorage | null = pageStorage()): void {
  const file = load(storage, path) ?? {};
  const section = typeof file[SECTION] === "object" && file[SECTION] !== null ? file[SECTION] : {};
  section[stationId] = agentId;
  file[SECTION] = section;
  storage?.setItem(path, JSON.stringify(file));
}

/** The functions above under the GDScript class's name. */
export const StationLinks = { PATH, SECTION, readLink, storeLink } as const;
