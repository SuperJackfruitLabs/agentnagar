// No GDScript counterpart: the test set-up of every test file (vite.config.ts,
// test.setupFiles).
//
// A test's document (happy-dom) is a page at http://localhost:3000/, and its
// `fetch` goes to the network: a style's font resources, a pack's models
// still being fetched when a test that stubbed `fetch` has put it back. With
// nothing listening there each such fetch waits out a connection and prints
// its failure (`connect ECONNREFUSED 127.0.0.1:3000`); with something
// listening it would read whatever that is. So a test document has no
// network: a fetch over http or https fails at once, as an unreachable file
// does in a page, and the code under test takes its usual path for a file
// it cannot read. A test that needs a file gives `fetch` of its own
// (vi.stubGlobal), or reads it from the repository. Blob and data addresses
// (a model's textures, as GLTFLoader reads them) are left as they are.

const win = (globalThis as { window?: Window & typeof globalThis }).window;
if (win !== undefined && typeof win.fetch === "function") {
  const own = win.fetch.bind(win);
  const offline = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const protocol = new URL(address, win.location.href).protocol;
    if (protocol === "http:" || protocol === "https:") {
      return Promise.reject(new TypeError(`Failed to fetch ${address}: a test document has no network`));
    }
    return own(input, init);
  };
  win.fetch = offline as typeof fetch;
  globalThis.fetch = offline as typeof fetch;
}
