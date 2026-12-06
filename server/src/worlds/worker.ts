// Worker thread entry: one world per worker (CONCEPT 3.3). A stuck or heavy
// world never blocks logins or other worlds.
import { migrateState } from '@ki-firma/shared/sim';
import { parentPort, workerData } from 'node:worker_threads';
import type { FromRunner, RunnerInit, ToRunner } from './messages.ts';
import { WorldRunner } from './runner.ts';

const init = workerData as RunnerInit;
const port = parentPort!;
const runner = new WorldRunner(migrateState(init.state), init, (msg: FromRunner) => {
  port.postMessage(msg, msg.type === 'snapshot' ? [msg.data.buffer as ArrayBuffer] : []);
});
port.on('message', (msg: ToRunner) => runner.handle(msg));
