// Follows city/godot/core/station/apps/files_app.gd.
//
// The Files app: the station's workspace (the console's files tab), read
// only. A tree of the workspace, each folder listed only when it is first
// opened, and a preview of the chosen file: up to 1 MiB of text, noting
// when it was cut short, or, for a file that is not text, its size. A long
// text is placed a slice a frame (`placeText`), so a 1 MiB file never
// holds up a frame.

import type { Dict } from "../../gd";
import type { InputEvent } from "../../input_router";
import { isActionPressed } from "../../input_router";
import { StationApp, TextView, TreeView, hbox, label, vbox } from "../app";
import type { TreeItem } from "../app";

/** How much of a file the preview reads: the node's own limit. */
export const PREVIEW_BYTES = 1 << 20;
export const TRUNCATED = "Truncated: the first 1 MiB";
export const BINARY = "Binary file";
export const LOADING = "Loading…";
export const CHOOSE = "Choose a file to preview it.";
/** The failure line's key for the preview; a listing's is "listing <path>". */
export const PREVIEW = "preview";

/** Godot's `naturalnocasecmp_to`: case set aside, runs of digits compared as numbers. */
export function naturalNoCase(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
}

/** Whether a tree's key or d-pad press is `action`: a key held repeats, a stick is the stack's. */
export function treeKey(event: InputEvent): (action: string) => boolean {
  return (action) => event.type !== "joy_motion" && isActionPressed(event, action, true);
}

export class FilesApp extends StationApp {
  static readonly PREVIEW_BYTES = PREVIEW_BYTES;
  static readonly TRUNCATED = TRUNCATED;
  static readonly BINARY = BINARY;
  static readonly LOADING = LOADING;
  static readonly CHOOSE = CHOOSE;

  tree!: TreeView;
  /** What the preview shows: the file's path, and a note when it was cut short or is not text. */
  note!: HTMLElement;
  preview!: TextView;

  /** Each listed entry's item, by path; "." is the workspace itself. */
  private items = new Map<string, TreeItem>();
  /** The preview's read, the latest asked for; an older answer is dropped. */
  private previewCall = 0;

  override build(): void {
    this.root.classList.add("files-app");
    const split = hbox("Split", 12);
    split.classList.add("split", "expand-v");
    this.tree = new TreeView("Tree", "Files");
    this.tree.root.classList.add("files-tree");
    this.tree.item_collapsed.connect((item) => this.onItemCollapsed(item));
    this.tree.item_selected.connect(() => this.onItemSelected());
    this.tree.item_activated.connect(() => this.onItemActivated());
    this.ownInput(this.tree.root, (event) => this.tree.handle(treeKey(event)));
    split.appendChild(this.tree.root);
    const right = vbox("Preview", 4);
    right.classList.add("expand");
    this.note = label("Note", CHOOSE);
    this.note.classList.add("clip", "muted");
    this.note.setAttribute("aria-live", "polite");
    right.appendChild(this.note);
    this.preview = new TextView("Text", "Preview");
    this.preview.el.classList.add("well", "expand-v", "preview");
    right.appendChild(this.preview.el);
    split.appendChild(right);
    this.root.appendChild(split);
    const top = this.tree.createItem();
    top.setMeta("path", ".");
    top.setMeta("type", "dir");
    this.items.set(".", top);
    this.list(".");
  }

  // ---- The tree ----

  /** The item listing `path`, or null. */
  itemFor(path: string): TreeItem | null {
    return this.items.get(path) ?? null;
  }

  /** The names listed under `path`, as shown; empty until it is listed. */
  listed(path: string): string[] {
    const item = this.itemFor(path);
    if (item === null || item.getMeta("loaded", false) !== true) {
      return [];
    }
    return item.children.map((child) => child.getText());
  }

  /** Opens the folder at `path`, which lists it the first time. */
  expand(path: string): void {
    const item = this.itemFor(path);
    if (item !== null) {
      item.collapsed = false;
    }
  }

  private list(path: string): void {
    const item = this.itemFor(path) as TreeItem;
    item.setMeta("loading", true);
    this.request(this.source.files(this.stationId(), path), (ok, body, status) => this.onListing(ok, body, status, path));
  }

  private onListing(ok: boolean, body: any, _status: number, path: string): void {
    const item = this.itemFor(path);
    if (item === null) {
      return;
    }
    item.setMeta("loading", false);
    if (!ok) {
      this.showError(body !== null && typeof body === "object" ? body : {}, () => this.list(path), "listing " + path);
      return;
    }
    this.clearError("listing " + path);
    for (const child of [...item.children]) {
      item.removeChild(child);
    }
    const entries: Dict[] = Array.isArray(body) ? [...body] : [];
    // Folders first, then files, each by name, as the console lists them.
    entries.sort((a, b) => {
      const aDir = a.type === "dir";
      const bDir = b.type === "dir";
      if (aDir !== bDir) {
        return aDir ? -1 : 1;
      }
      return naturalNoCase(String(a.name), String(b.name));
    });
    for (const entry of entries) {
      const child = this.tree.createItem(item);
      child.setText(String(entry.name));
      child.setMeta("path", String(entry.path));
      child.setMeta("type", String(entry.type));
      child.setMeta("size", entry.size ?? null);
      this.items.set(String(entry.path), child);
      if (entry.type === "dir") {
        // A stand-in child, so the folder can be opened before it is listed.
        const standIn = this.tree.createItem(child);
        standIn.setText(LOADING);
        standIn.selectable = false;
        child.collapsed = true;
      }
    }
    item.setMeta("loaded", true);
  }

  private onItemCollapsed(item: TreeItem): void {
    if (item.collapsed || item.getMeta("type", "") !== "dir") {
      return;
    }
    if (item.getMeta("loaded", false) !== true && item.getMeta("loading", false) !== true) {
      this.list(String(item.getMeta("path")));
    }
  }

  private onItemSelected(): void {
    const item = this.tree.getSelected();
    if (item !== null && item.hasMeta("path") && item.getMeta("type") !== "dir") {
      this.openFile(String(item.getMeta("path")));
    }
  }

  /** Enter or A on a folder opens or closes it. */
  private onItemActivated(): void {
    const item = this.tree.getSelected();
    if (item !== null && item.getMeta("type", "") === "dir") {
      item.collapsed = !item.collapsed;
    }
  }

  // ---- The preview ----

  /** Reads the file at `path` into the preview, up to PREVIEW_BYTES. */
  openFile(path: string): void {
    this.note.textContent = `${path} · ${LOADING}`;
    const call = this.source.file(this.stationId(), path, PREVIEW_BYTES);
    this.previewCall = call;
    this.request(call, (ok, body, status) => this.onFile(ok, body, status, path, call));
  }

  private onFile(ok: boolean, body: any, _status: number, path: string, callId: number): void {
    if (callId !== this.previewCall) {
      return;
    }
    if (!ok) {
      this.note.textContent = path;
      this.showError(body !== null && typeof body === "object" ? body : {}, () => this.openFile(path), PREVIEW);
      return;
    }
    this.clearError(PREVIEW);
    const answer: Dict = body !== null && typeof body === "object" ? body : {};
    if ("text" in answer) {
      this.preview.visible = true;
      this.placeText(this.preview, String(answer.text));
      this.note.textContent = path + (answer.truncated === true ? " · " + TRUNCATED : "");
      return;
    }
    // Not text: its size, as listed, since a read may have been cut short.
    this.preview.visible = false;
    this.placeText(this.preview, "");
    const listedSize: unknown = this.itemFor(path)?.getMeta("size") ?? null;
    const bytes: unknown = answer.bytes;
    const sizeBytes = listedSize !== null && listedSize !== undefined ? Math.trunc(Number(listedSize)) : bytes instanceof Uint8Array ? bytes.length : 0;
    this.note.textContent = `${path} · ${BINARY} · ${StationApp.formatBytes(sizeBytes)}`;
  }
}
