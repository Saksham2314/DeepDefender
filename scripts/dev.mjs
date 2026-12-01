// One command, no Docker: migrate the database, then run API + web together.
//   npm run dev
// Database / Redis / Claude settings come from apps/api/.env (SQLite or Neon).
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const apiDir = join(root, "apps/api");
const win = process.platform === "win32";
const venvBin = join(apiDir, ".venv", win ? "Scripts" : "bin");
const python = join(venvBin, win ? "python.exe" : "python");

if (!existsSync(python)) {
  console.error(`[dev] API virtualenv not found. Create it first:
  cd apps/api && python -m venv .venv && ${win ? ".venv\\Scripts\\pip" : ".venv/bin/pip"} install -r requirements.txt`);
  process.exit(1);
}
if (!existsSync(join(apiDir, ".env"))) {
  console.error("[dev] apps/api/.env missing. Copy .env.example to apps/api/.env and set ANTHROPIC_API_KEY.");
  process.exit(1);
}

console.log("[dev] applying database migrations…");
const mig = spawnSync(python, ["-m", "alembic", "upgrade", "head"], { cwd: apiDir, stdio: "inherit" });
if (mig.status !== 0) process.exit(mig.status ?? 1);

const procs = [
  ["api", python, ["-m", "uvicorn", "app.main:app", "--reload", "--port", "8080"], apiDir],
  ["web", process.execPath, [join(root, "node_modules/next/dist/bin/next"), "dev", "--port", "3000"], join(root, "apps/web")],
].map(([name, cmd, args, cwd]) => {
  const p = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
  const tag = name === "api" ? "\x1b[36m[api]\x1b[0m" : "\x1b[35m[web]\x1b[0m";
  for (const stream of [p.stdout, p.stderr]) {
    stream.on("data", (d) => process.stdout.write(d.toString().replace(/^(?=.)/gm, `${tag} `)));
  }
  p.on("exit", (code) => {
    console.log(`${tag} exited (${code}); stopping.`);
    shutdown(code ?? 0);
  });
  return p;
});

let stopping = false;
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (!p.killed) p.kill();
  setTimeout(() => process.exit(code), 300);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
console.log("[dev] API  http://localhost:8080/docs\n[dev] Web  http://localhost:3000");
