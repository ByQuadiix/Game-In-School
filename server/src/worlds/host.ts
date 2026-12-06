import { migrateState } from '@ki-firma/shared/sim';
import { Worker } from 'node:worker_threads';
import type { FromRunner, RunnerInit, ToRunner } from './messages.ts';
import { WorldRunner } from './runner.ts';

/** Where a world runs: a worker thread (production) or this thread (tests). */
export interface RunnerHost {
  send(msg: ToRunner): void;
  onMessage(cb: (msg: FromRunner) => void): void;
  onExit(cb: (error?: Error) => void): void;
  terminate(): Promise<void>;
}

export type HostFactory = (init: RunnerInit) => RunnerHost;

export const inProcessHost: HostFactory = (init) => {
  let listener: (msg: FromRunner) => void = () => {};
  let exitCb: (error?: Error) => void = () => {};
  // Asynchronous delivery, like a real worker.
  const runner = new WorldRunner(migrateState(structuredClone(init.state)), init, (msg) =>
    queueMicrotask(() => listener(msg)),
  );
  return {
    send: (msg) => queueMicrotask(() => runner.handle(structuredClone(msg))),
    onMessage: (cb) => (listener = cb),
    onExit: (cb) => (exitCb = cb),
    terminate: async () => {
      runner.stop();
      exitCb();
    },
  };
};

export const workerHost: HostFactory = (init) => {
  // Dev (tsx) runs the .ts source and needs the tsx loader in the worker;
  // the bundled server ships dist/worker.js next to dist/main.js.
  const dev = import.meta.url.endsWith('.ts');
  const worker = new Worker(new URL(dev ? './worker.ts' : './worker.js', import.meta.url), {
    workerData: init,
    ...(dev && { execArgv: ['--import', 'tsx'] }),
    name: `world-${init.worldId}`,
  });
  let terminating = false;
  return {
    send: (msg) => worker.postMessage(msg),
    onMessage: (cb) => worker.on('message', cb),
    onExit: (cb) => {
      worker.on('error', (err) => cb(err as Error));
      // terminate() ends the thread with code 1; that is not a crash.
      worker.on('exit', (code) =>
        cb(code === 0 || terminating ? undefined : new Error(`worker exited with ${code}`)),
      );
    },
    terminate: async () => {
      terminating = true;
      await worker.terminate();
    },
  };
};
