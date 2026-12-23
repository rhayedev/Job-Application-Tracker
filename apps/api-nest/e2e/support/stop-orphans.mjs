/**
 * Stops the process groups given as arguments once the test process is gone, however it ended.
 * That process holds the other end of stdin: the system closes it even on SIGKILL, whereas a signal
 * handler would not run then, nor inside Jest's sandbox.
 */
import process from "node:process";
import { setTimeout as wait } from "node:timers/promises";

const SHUTDOWN_TIMEOUT_MS = 5_000;
const [, , ...groups] = process.argv;

function signalGroups(signal) {
  for (const group of groups) {
    try {
      process.kill(-Number(group), signal);
    } catch {
      // The whole group has already exited.
    }
  }
}

process.stdin.resume();
process.stdin.once("close", async () => {
  signalGroups("SIGTERM");
  await wait(SHUTDOWN_TIMEOUT_MS);
  signalGroups("SIGKILL");
});
