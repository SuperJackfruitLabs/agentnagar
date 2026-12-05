// Loads a style pack's files for the web client: its kit pieces (GLB) and
// its pictures (PNG: a face atlas, the presence icons), read from where the
// Godot client keeps them. This file follows no GDScript file: it stands in
// for Godot's ResourceLoader and scene importer.
//
// Godot loads a scene when a pack first asks for it; a page cannot wait
// inside a function, so a pack's pieces are all fetched and parsed before
// it is built (`preload`), and `scene` then gives a copy at once, as
// `load(path).instantiate()` does. Copies share their meshes and materials,
// as Godot's instances do, and each file's materials are its own.
//
// Where pictures cannot be decoded (the unit tests, which run without a
// page), a picture is a texture with nothing in it: the packs still give it
// to the materials that draw with it, and nothing is drawn.

import type { AnimationClip, Material, Object3D } from "three";
import { Group, MeshStandardMaterial, SRGBColorSpace, Texture } from "three";
import { lit } from "./lit";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

/** Reads a pack file's bytes by its path under the pack's folder. */
export type Reader = (path: string) => Promise<ArrayBuffer>;

interface Loaded {
  scene: Group;
  animations: AnimationClip[];
  skinned: boolean;
}

/** Whether this is a page that can decode a picture. */
function decodes(): boolean {
  return typeof createImageBitmap === "function";
}

/** A kit's picture where none can be decoded: a texture with nothing in it, turned as the loader turns its own. */
function emptyPicture(): Texture {
  const texture = new Texture();
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export class Assets {
  private readonly loaded = new Map<string, Loaded>();
  /** Pictures decoded for a pack that draws with textures (see texture). */
  private readonly pictures = new Map<string, Texture>();
  /** Files that are not models, kept as read for a pack that decodes its own (see bytes). */
  private readonly raw = new Map<string, Uint8Array>();
  /** Paths asked for that could not be read or parsed, with why. */
  readonly failed = new Map<string, string>();
  /** How many bytes each file read was. */
  readonly sizes = new Map<string, number>();

  constructor(private readonly read: Reader) {}

  /** Reads over HTTP from `baseUrl` (a pack's folder, no trailing slash). */
  static overHttp(baseUrl: string): Assets {
    return new Assets(async (path) => {
      const r = await fetch(`${baseUrl}/${path}`);
      if (!r.ok) {
        throw new Error(`${r.status} ${r.statusText}`);
      }
      return r.arrayBuffer();
    });
  }

  /**
   * Fetches and parses every path of `paths` not loaded yet, together. A
   * file that is not a model is decoded as a picture, or with `keepRaw`
   * kept as its bytes for a pack that decodes its own (a 2D pack's kit).
   */
  async preload(paths: Iterable<string>, keepRaw = false): Promise<void> {
    const loader = new GLTFLoader();
    if (!decodes()) {
      // The loader is told each of a file's pictures itself, and never asks the page for one.
      loader.register(() => ({ name: "CITY_empty_pictures", loadTexture: (): Promise<Texture> => Promise.resolve(emptyPicture()) }));
    }
    const wanted = [...new Set(paths)].filter((p) => !this.has(p) && !this.failed.has(p));
    await Promise.all(
      wanted.map(async (path) => {
        try {
          const bytes = await this.read(path);
          this.sizes.set(path, bytes.byteLength);
          if (!path.endsWith(".glb")) {
            if (keepRaw) {
              this.raw.set(path, new Uint8Array(bytes));
            } else {
              this.pictures.set(path, await picture(bytes));
            }
            return;
          }
          const gltf = await loader.parseAsync(bytes, "");
          let skinned = false;
          gltf.scene.traverse((o) => {
            const a = gltf.parser.associations.get(o) as { nodes?: number; meshes?: number; primitives?: number } | undefined;
            // A node of the file that draws a mesh stands for one
            // MeshInstance3D; a mesh of several materials is a group of its
            // surfaces, each marked with its number.
            if (a !== undefined && a.meshes !== undefined && a.nodes !== undefined) {
              o.userData.meshNode = true;
            } else if (a !== undefined && a.primitives !== undefined && a.nodes === undefined) {
              o.userData.surface = a.primitives;
            }
            if ((o as { isSkinnedMesh?: boolean }).isSkinnedMesh === true) {
              skinned = true;
            }
            if ((o as { isMesh?: boolean }).isMesh === true) {
              // Everything Godot draws casts and takes shadows until a pack
              // says otherwise.
              o.castShadow = true;
              o.receiveShadow = true;
            }
            const material = (o as { material?: Material }).material;
            if (material instanceof MeshStandardMaterial && material.userData.file === undefined) {
              material.userData.file = path;
              lit(material);
            }
          });
          this.loaded.set(path, { scene: gltf.scene, animations: gltf.animations, skinned });
        } catch (e) {
          this.failed.set(path, e instanceof Error ? e.message : String(e));
        }
      }),
    );
  }

  has(path: string): boolean {
    return this.loaded.has(path) || this.pictures.has(path) || this.raw.has(path);
  }

  /** The bytes of a file that is not a model, as read; null when it was not, or was decoded as a picture. */
  bytes(path: string): Uint8Array | null {
    return this.raw.get(path) ?? null;
  }

  /**
   * The picture at `path` (a PNG) as a texture, its first row at the top as
   * a kit's own textures have theirs; null when it was not loaded, or was
   * kept as bytes.
   */
  texture(path: string): Texture | null {
    return this.pictures.get(path) ?? null;
  }

  /** A new copy of the scene at `path`, or null when it was not loaded. */
  scene(path: string): Object3D | null {
    const l = this.loaded.get(path);
    if (l === undefined) {
      return null;
    }
    const copy = l.skinned ? cloneSkinned(l.scene) : l.scene.clone(true);
    copy.userData.scenePath = path;
    return copy;
  }

  /** The clips of the scene at `path` (shared: never changed by a copy). */
  animations(path: string): AnimationClip[] {
    return this.loaded.get(path)?.animations ?? [];
  }

  /** The scene at `path` as it was loaded, for measuring; not to be added to a world. */
  prototype(path: string): Object3D | null {
    return this.loaded.get(path)?.scene ?? null;
  }
}

/** A PNG's bytes as a texture in the kit's own orientation and colours (sRGB). */
async function picture(bytes: ArrayBuffer): Promise<Texture> {
  const texture = new Texture();
  texture.flipY = false;
  texture.colorSpace = SRGBColorSpace;
  if (decodes()) {
    texture.image = await createImageBitmap(new Blob([bytes], { type: "image/png" }), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    texture.needsUpdate = true;
  }
  return texture;
}
