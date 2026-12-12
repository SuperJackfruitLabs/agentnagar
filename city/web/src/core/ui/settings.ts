// Follows city/godot/core/ui/settings.gd.
//
// The player's saved settings: graphics, controls, interface,
// accessibility, developer options, and the station computer's. Godot keeps
// them in a ConfigFile at `user://settings.cfg`; a page keeps them in
// `localStorage`, as one JSON object of sections under one namespaced key
// (`PATH`), kept whole on load so that a newer version's keys survive a
// save from an older one. A missing or corrupt entry loads as empty, and
// every read falls back to `DEFAULTS`.
//
// JSON has one kind of number where a ConfigFile has two; a value whose
// default is a whole number (`graphics/frame_cap`) reads back as one.

import * as FramePacing from "../frame_pacing";
import type { Dict } from "../gd";
import { Signal } from "./screen";

/** The key the settings are kept under in the page's storage. */
export const PATH = "agentnagar.city.settings";

/**
 * `frame_cap` of 0 tracks the display's own rate, -1 is unlimited (vsync
 * off), and any N > 0 caps the frame rate to N. `station` is the station
 * computer's: `live` stays off until the internal decision is accepted
 * (spec section 5.6), and with it off no code path opens a connection.
 */
export const DEFAULTS: Record<string, Dict> = {
  graphics: { display: "windowed", vsync: true, frame_cap: 0, quality: "high" },
  controls: { mouse_sensitivity: 1.0, stick_sensitivity: 1.0, invert_y: false, bindings: {} },
  interface: { names: false, text_size: 1.0, join_as: "", look: "0,0", style: "" },
  accessibility: { calm: false },
  developer: { tools: false },
  station: { live: false, hub_url: "", superpipeline_url: "", console_url: "", client_id: "agentnagar" },
};

/** The defaults that are whole numbers (a ConfigFile's int), by "section/key". */
const WHOLE_NUMBERS = new Set(["graphics/frame_cap"]);

/** Where the settings are kept: the page's `localStorage`, or a stand-in. */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A store that keeps nothing past the page (where `localStorage` is not to be had). */
export class MemoryStore implements Store {
  private readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

function pageStore(): Store {
  try {
    if (typeof localStorage !== "undefined" && localStorage !== null) {
      return localStorage;
    }
  } catch {
    // A page whose storage is refused (a sandboxed frame) keeps its
    // settings for the visit only.
  }
  return new MemoryStore();
}

type Kind = "bool" | "number" | "string" | "dict" | "array" | "null";

function kindOf(v: unknown): Kind {
  if (v === null || v === undefined) {
    return "null";
  }
  if (Array.isArray(v)) {
    return "array";
  }
  const t = typeof v;
  return t === "boolean" ? "bool" : t === "number" ? "number" : t === "string" ? "string" : "dict";
}

export class Settings {
  /** Overridable by tests, so each test writes its own entry. */
  path = PATH;
  store: Store;
  readonly changed = new Signal<[string, string]>();
  private cf: Record<string, Dict> = {};

  constructor(store: Store | null = null) {
    this.store = store ?? pageStore();
  }

  /**
   * Reads `path`. A missing or corrupt entry leaves an empty
   * configuration, so every value falls back to `DEFAULTS`; unknown
   * sections and keys already there are kept, so a later save writes them
   * back untouched.
   */
  loadFile(): void {
    let parsed: unknown = null;
    try {
      const text = this.store.getItem(this.path);
      parsed = text === null ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    this.cf = {};
    if (kindOf(parsed) === "dict") {
      for (const [section, keys] of Object.entries(parsed as Dict)) {
        if (kindOf(keys) === "dict") {
          this.cf[section] = { ...(keys as Dict) };
        }
      }
    }
  }

  save(): void {
    try {
      this.store.setItem(this.path, JSON.stringify(this.cf));
    } catch {
      // Storage full or refused: the settings hold for this visit.
    }
  }

  /**
   * Returns the stored value, or `DEFAULTS[section][key]` when it is unset
   * or of another type than the default (a hand-edited "125%" for a text
   * size, say), so a wrong value never reaches the code that reads it. A
   * key with no default is returned as stored.
   */
  getValue(section: string, key: string): any {
    const fallback = DEFAULTS[section]?.[key];
    const has = this.cf[section] !== undefined && Object.hasOwn(this.cf[section], key);
    const stored = has ? this.cf[section][key] : fallback;
    if (fallback === undefined) {
      return structuredCloneSafe(stored);
    }
    if (kindOf(stored) !== kindOf(fallback)) {
      return structuredCloneSafe(fallback);
    }
    if (typeof stored === "number" && WHOLE_NUMBERS.has(`${section}/${key}`)) {
      return Math.trunc(stored);
    }
    return structuredCloneSafe(stored);
  }

  /** Sets, saves, and announces the change. */
  setValue(section: string, key: string, value: unknown): void {
    this.cf[section] ??= {};
    this.cf[section][key] = structuredCloneSafe(value);
    this.save();
    this.changed.emit(section, key);
  }

  /**
   * `{vsync, max_fps}`. `cmdFps` is the `fps` launch option (-1 unset);
   * when given, it wins and comes from `FramePacing.policy`. Otherwise the
   * settings' `graphics/vsync` and `graphics/frame_cap` decide.
   */
  static framePolicy(settings: Settings, refreshHz: number, cmdFps: number): { vsync: boolean; max_fps: number } {
    if (cmdFps !== -1) {
      return FramePacing.policy(refreshHz, cmdFps);
    }
    const vsync: boolean = settings.getValue("graphics", "vsync");
    const frameCap: number = settings.getValue("graphics", "frame_cap");
    if (frameCap === -1) {
      return { vsync: false, max_fps: 0 };
    }
    return { vsync, max_fps: frameCap };
  }

  textScale(): number {
    return this.getValue("interface", "text_size");
  }

  developer(): boolean {
    return this.getValue("developer", "tools");
  }

  calm(): boolean {
    return this.getValue("accessibility", "calm");
  }
}

function structuredCloneSafe<T>(v: T): T {
  return v !== null && typeof v === "object" ? structuredClone(v) : v;
}
