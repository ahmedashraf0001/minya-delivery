import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EDGE_DIR = path.resolve(__dirname, "..");

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Could not allocate free port"));
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForReady(port, metricsToken, child, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  const url = `http://127.0.0.1:${port}/v1/metrics/readiness-probe`;

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited early with code ${child.exitCode}`);
    }
    try {
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${metricsToken}` },
      });
      if (resp.status === 200) {
        return;
      }
    } catch {
      // server not listening yet
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for wrangler dev on port ${port}`);
}

function killProcessTree(pid) {
  return new Promise((resolve) => {
    if (!pid) {
      resolve();
      return;
    }
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("close", () => resolve());
      killer.on("error", () => resolve());
    } else {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          // already dead
        }
      }
      resolve();
    }
  });
}

async function main() {
  const userArgs = process.argv.slice(2);
  const port = await findFreePort();
  const ticketSecret = randomBytes(32).toString("hex");
  const metricsToken = randomBytes(32).toString("hex");

  const tempDir = mkdtempSync(path.join(os.tmpdir(), "minya-cityhub-sim-"));
  const envFile = path.join(tempDir, "sim.env");
  const persistDir = path.join(tempDir, "persist");
  writeFileSync(
    envFile,
    `TICKET_SECRET=${ticketSecret}\nMETRICS_TOKEN=${metricsToken}\n`,
    "utf8",
  );

  const wranglerBin = path.join(
    EDGE_DIR,
    "node_modules",
    "wrangler",
    "bin",
    "wrangler.js",
  );
  const tsxBin = path.join(
    EDGE_DIR,
    "node_modules",
    "tsx",
    "dist",
    "cli.mjs",
  );

  const wranglerLogs = [];
  const server = spawn(
    process.execPath,
    [
      wranglerBin,
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--env-file",
      envFile,
      "--persist-to",
      persistDir,
      "--log-level",
      "error",
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: EDGE_DIR,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    },
  );

  server.stdout.on("data", (chunk) => {
    wranglerLogs.push(chunk.toString("utf8"));
  });
  server.stderr.on("data", (chunk) => {
    wranglerLogs.push(chunk.toString("utf8"));
  });

  let exitCode = 1;
  try {
    await waitForReady(port, metricsToken, server);

    const hasUrl = userArgs.includes("--url");
    const simArgs = [
      tsxBin,
      path.join(EDGE_DIR, "sim", "run.ts"),
      ...(hasUrl ? [] : ["--url", `ws://127.0.0.1:${port}`]),
      ...userArgs,
    ];

    exitCode = await new Promise((resolve, reject) => {
      const sim = spawn(process.execPath, simArgs, {
        cwd: EDGE_DIR,
        stdio: "inherit",
        windowsHide: true,
        env: {
          ...process.env,
          TICKET_SECRET: ticketSecret,
          METRICS_TOKEN: metricsToken,
        },
      });
      sim.on("error", reject);
      sim.on("close", (code) => resolve(code ?? 1));
    });
    if ((exitCode !== 0 || process.env.SIM_WRANGLER_LOG) && wranglerLogs.length > 0) {
      process.stderr.write(`--- wrangler output ---\n${wranglerLogs.join("")}\n`);
    }
  } catch (err) {
    process.stderr.write(
      `sim:local failed: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    if (wranglerLogs.length > 0) {
      process.stderr.write(`--- wrangler output ---\n${wranglerLogs.join("")}\n`);
    }
    exitCode = 1;
  } finally {
    await killProcessTree(server.pid);
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // best-effort temp cleanup
    }
  }

  process.exit(exitCode);
}

main();
