/**
 * Worker entry that starts Stockfish from an already compiled WebAssembly.Module.
 *
 * Stockfish.js downloads and compiles its own 1.8 MB module in every worker, through a wrapped
 * Response that also defeats the browser's compiled-code cache. Here the page compiles the module
 * once and hands it to each worker. Workers in one renderer then share that single copy of the machine
 * code, so engines after the first start in a few milliseconds and are already optimised.
 *
 * First message: { script: string }, with a port on which the WebAssembly.Module follows as soon as it
 * is compiled; the script loads in the meantime. After that: plain UCI strings.
 */
self.onmessage = (event) => {
  const compiled = new Promise((resolve) => {
    event.ports[0].onmessage = (message) => resolve(message.data);
  });
  const realFetch = self.fetch;
  self.fetch = () => Promise.resolve(new Response(new Uint8Array(1)));
  WebAssembly.instantiateStreaming = async (_source, imports) => {
    self.fetch = realFetch;
    const module = await compiled;
    return { module, instance: await WebAssembly.instantiate(module, imports) };
  };
  // Stockfish.js installs its own handler only when none is set.
  self.onmessage = null;
  importScripts(event.data.script);
};
