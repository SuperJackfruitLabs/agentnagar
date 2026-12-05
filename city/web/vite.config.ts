/// <reference types="vitest/config" />
// The web client's dev server and build.
//
// There is one copy of every asset and fixture, where the Godot client
// keeps them (design, section 3). In development the server reads those
// folders as they are; a build copies beside the page only what is loaded
// at run time (tools/pack_files.ts).

import { copyFileSync, createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, sep } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import { ROOTS, SERVED, siteFiles } from "./tools/pack_files.ts";

function cityFiles(): Plugin {
  let outDir = "dist";
  return {
    name: "city-files",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? "").split("?")[0]);
        const [, root, ...rest] = url.split("/");
        const base = ROOTS[root];
        const type = SERVED[extname(url)];
        if (base === undefined || rest.length === 0 || type === undefined) {
          next();
          return;
        }
        const file = normalize(join(base, ...rest));
        if (!file.startsWith(base + sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end(`not found: ${url}`);
          return;
        }
        res.setHeader("Content-Type", type);
        res.setHeader("Content-Length", statSync(file).size);
        res.setHeader("Cache-Control", "no-cache");
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      const missing: string[] = [];
      for (const [address, file] of siteFiles()) {
        if (!existsSync(file)) {
          missing.push(file);
          continue;
        }
        const to = join(outDir, address);
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(file, to);
      }
      if (missing.length > 0) {
        const hint = missing.some((f) => f.endsWith(".wasm")) ? " (the world's module is built by city/scripts/build-web.sh)" : "";
        throw new Error(`city: the site needs files that are not there${hint}:\n  ${missing.join("\n  ")}`);
      }
    },
  };
}

export default defineConfig({
  // Relative, so the built folder works wherever it is served from.
  base: "./",
  plugins: [cityFiles()],
  build: {
    target: "es2022",
    // The client, Three.js and the shared code are one file; each style's
    // own code is another, loaded when that style is first shown
    // (main.ts registers each pack behind a dynamic import).
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        // A style's file is named after its folder (style-voxel-<hash>.js),
        // so a list of what a page fetched says which style each came from.
        chunkFileNames: (chunk) => {
          const style = /styles\/([a-z_]+)\/pack\.ts$/.exec(chunk.facadeModuleId ?? "");
          return style !== null ? `assets/style-${style[1]}-[hash].js` : "assets/[name]-[hash].js";
        },
      },
    },
  },
  server: {
    port: 5273,
    strictPort: false,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
  },
});
