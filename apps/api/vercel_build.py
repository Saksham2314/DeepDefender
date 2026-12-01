"""Vercel build step for the API: apply database migrations before deploying.

Logs only the database *region* (never the host or credentials) so the
function region can be kept next to the database.

Vercel installs dependencies for the runtime's Python version, which can
differ from the `python` that runs the build command; migrations must run
under the interpreter the packages were built for.
"""

import glob
import os
import re
import shutil
import subprocess
import sys

host = os.environ.get("PGHOST_UNPOOLED") or os.environ.get("PGHOST") or ""
m = re.search(r"\.([a-z]+-[a-z]+-\d)\.aws\.neon\.tech", host)
print(f"database region: {m.group(1) if m else 'unknown'}", flush=True)

if not (os.environ.get("DATABASE_URL_UNPOOLED") or os.environ.get("MIGRATION_DATABASE_URL")):
    sys.exit("No direct database URL (DATABASE_URL_UNPOOLED / MIGRATION_DATABASE_URL): connect Neon first.")

python = sys.executable
built = glob.glob(".vercel_python_packages/pydantic_core/_pydantic_core.cpython-*") or [
    f for d in sys.path if d for f in glob.glob(os.path.join(d, "pydantic_core", "_pydantic_core.cpython-*"))
]
tag = re.search(r"cpython-3(\d+)", built[0]) if built else None
current = f"3.{sys.version_info.minor}"
if tag and f"3.{tag.group(1)}" != current:
    wanted = f"3.{tag.group(1)}"
    python = shutil.which(f"python{wanted}") or ""
    if not python and shutil.which("uv"):
        python = subprocess.run(["uv", "python", "find", wanted], capture_output=True, text=True).stdout.strip()
    if not python:
        sys.exit(f"Packages were built for Python {wanted} but no such interpreter was found (build has {current}).")
print(f"build python {current}; packages {'built for 3.' + tag.group(1) if tag else 'pure'}; migrating with {python}", flush=True)
sys.exit(subprocess.call([python, "-m", "alembic", "upgrade", "head"]))
