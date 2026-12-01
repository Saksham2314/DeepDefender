// Run the API virtualenv's Python in apps/api, cross-platform.
//   node scripts/api.mjs -m pytest -q
//   node scripts/api.mjs scripts/eval_claude.py --yes
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const apiDir = join(resolve(dirname(fileURLToPath(import.meta.url)), ".."), "apps/api");
const win = process.platform === "win32";
const python = join(apiDir, ".venv", win ? "Scripts" : "bin", win ? "python.exe" : "python");
if (!existsSync(python)) {
  console.error("API virtualenv missing: cd apps/api && python -m venv .venv && pip install -r requirements.txt");
  process.exit(1);
}
const r = spawnSync(python, process.argv.slice(2), { cwd: apiDir, stdio: "inherit" });
process.exit(r.status ?? 1);
