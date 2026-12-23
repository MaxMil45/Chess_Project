const BASE = () => new URL(`${import.meta.env.BASE_URL}stockfish/${__STOCKFISH_VERSION__}/`, window.location.origin);
const SCRIPT = 'stockfish-19-lite-single.js';
const HASH_MB = 32;
const START_TIMEOUT_MS = 15_000;

let compiled: Promise<WebAssembly.Module> | null = null;

/** Downloads and compiles the engine once per page. Every worker then shares the same machine code. */
export function compileEngine(): Promise<WebAssembly.Module> {
  if (!compiled) {
    compiled = WebAssembly.compileStreaming(fetch(new URL('stockfish-19-lite-single.wasm', BASE())));
    compiled.catch(() => {
      compiled = null; // allow a retry
    });
  }
  return compiled;
}

function handshake(worker: Worker): Promise<Worker> {
  return new Promise((resolve, reject) => {
    const fail = (error: unknown) => {
      clearTimeout(timer);
      worker.terminate();
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error('Stockfish engine timed out while starting.')), START_TIMEOUT_MS);
    worker.onerror = fail;
    worker.onmessage = (event: MessageEvent<string>) => {
      const line = String(event.data ?? '').trim();
      if (line === 'uciok') {
        worker.postMessage(`setoption name Hash value ${HASH_MB}`);
        worker.postMessage('isready');
      } else if (line === 'readyok') {
        clearTimeout(timer);
        worker.onmessage = null;
        worker.onerror = null;
        resolve(worker);
      }
    };
    worker.postMessage('uci');
  });
}

/** Starts a Stockfish worker that is ready to search. */
export async function startEngineWorker(): Promise<Worker> {
  const module = compileEngine();
  // The worker loads its script while the page is still compiling.
  const worker = new Worker(new URL('engine-boot-1.js', BASE()));
  try {
    const { port1, port2 } = new MessageChannel();
    worker.postMessage({ script: new URL(SCRIPT, BASE()).href }, [port2]);
    const ready = handshake(worker);
    ready.catch(() => {}); // handled below, also when compiling fails first
    port1.postMessage(await module);
    return await ready;
  } catch {
    // No streaming compile here, or modules cannot be shared: let Stockfish.js load itself.
    worker.terminate();
    return handshake(new Worker(new URL(SCRIPT, BASE())));
  }
}
