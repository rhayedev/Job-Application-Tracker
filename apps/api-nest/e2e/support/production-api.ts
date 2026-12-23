/**
 * Starts the API exactly as the container does (`pnpm start`, NODE_ENV=production), on an in-memory MongoDB.
 * The rate limiter is active: each instance accepts 20 requests per minute and per route.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";

const API_ROOT = path.resolve(__dirname, "../..");
const ORPHANS_SCRIPT = path.join(__dirname, "stop-orphans.mjs");
const STARTUP_TIMEOUT_MS = 60_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;
const HOOK_MARGIN_MS = 10_000;
const POLL_INTERVAL_MS = 100;
const OUTPUT_TAIL_LENGTH = 4_000;

/** Longer than the time-outs they cover, so that Jest never gives up on a clean-up still in progress. */
export const START_HOOK_TIMEOUT_MS = STARTUP_TIMEOUT_MS + SHUTDOWN_TIMEOUT_MS + HOOK_MARGIN_MS;
export const STOP_HOOK_TIMEOUT_MS = SHUTDOWN_TIMEOUT_MS + HOOK_MARGIN_MS;

/** Matches no route, so requesting it does not consume any rate limit. */
export const READINESS_PATH = "/readiness-probe";
export const WEB_ANGULAR_ORIGIN = "https://front.example.test";

type Instance = { baseUrl: string; child: ChildProcess; closed: Promise<void>; output: () => string };
export type ProductionApis = {
  baseUrls: string[];
  /** Everything the instances have logged. Only complete once they are stopped. */
  logs: () => string;
  stop: () => Promise<void>;
};

/** Reserved all at once, so that no port is given twice. */
async function findFreePorts(count: number): Promise<number[]> {
  const servers = await Promise.all(
    Array.from({ length: count }, async () => {
      // On the loopback address itself: a port free on all addresses may be held there by another program.
      const server = createServer().listen(0, "127.0.0.1");
      await once(server, "listening");

      return server;
    }),
  );

  return Promise.all(
    servers.map(async (server) => {
      const { port } = server.address() as AddressInfo;
      server.close();
      await once(server, "close");

      return port;
    }),
  );
}

function launch(port: number, mongoUri: string, database: string): Instance {
  const child = spawn("pnpm", ["start"], {
    cwd: API_ROOT,
    env: {
      ...process.env,
      NODE_ENV: "production",
      MONGODB_URI: mongoUri,
      MONGODB_DB_NAME: database,
      PORT: String(port),
      WEB_ANGULAR_ORIGIN,
    },
    stdio: ["ignore", "pipe", "pipe"],
    // Its own process group: `pnpm start` runs the API in a grandchild, stopped with the group.
    detached: true,
  });
  let output = "";
  const keepOutput = (chunk: Buffer) => {
    output += chunk.toString();
  };
  child.stdout?.on("data", keepOutput);
  child.stderr?.on("data", keepOutput);
  // Emitted once the whole group has released the output, not only `pnpm`.
  const closed = new Promise<void>((resolve) => child.once("close", () => resolve()));

  return { baseUrl: `http://127.0.0.1:${port}`, child, closed, output: () => output };
}

/** A detached group does not get the signals that interrupt Jest: this process outlives Jest to stop it. */
function watchForInterruption(instances: readonly Instance[]): ChildProcess {
  const groups = instances.map(({ child }) => String(child.pid));

  return spawn(process.execPath, [ORPHANS_SCRIPT, ...groups], { stdio: ["pipe", "ignore", "ignore"], detached: true });
}

async function waitUntilReady({ baseUrl, child, output }: Instance): Promise<void> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;

  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
    try {
      await fetch(`${baseUrl}${READINESS_PATH}`);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }

  throw new Error(`The API did not start:\n${output().slice(-OUTPUT_TAIL_LENGTH)}`);
}

function signalGroup({ child }: Instance, signal: NodeJS.Signals): void {
  try {
    process.kill(-child.pid!, signal);
  } catch {
    // The whole group has already exited.
  }
}

async function stopInstance(instance: Instance): Promise<void> {
  const forceKill = setTimeout(() => signalGroup(instance, "SIGKILL"), SHUTDOWN_TIMEOUT_MS);

  signalGroup(instance, "SIGTERM");
  await instance.closed;
  clearTimeout(forceKill);
}

/** Starts `count` instances, each with its own database and its own rate limits. */
export async function startProductionApis(count: number): Promise<ProductionApis> {
  const ports = await findFreePorts(count);
  const mongod = await MongoMemoryServer.create();
  const instances = ports.map((port, index) => launch(port, mongod.getUri(), `job-tracker-e2e-${index}`));
  const watcher = watchForInterruption(instances);

  const stop = async () => {
    await Promise.all(instances.map(stopInstance));
    watcher.kill("SIGKILL");
    await mongod.stop();
  };

  try {
    await Promise.all(instances.map(waitUntilReady));
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    baseUrls: instances.map(({ baseUrl }) => baseUrl),
    logs: () => instances.map(({ output }) => output()).join("\n"),
    stop,
  };
}
