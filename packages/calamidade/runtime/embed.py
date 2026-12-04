"""Embed our compiled Java 21 entry point. Argument: compiler output directory."""
import base64
import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
classes = sorted(root.glob("studio/worldforge/WorldForgeScenes*.class"))
if not classes:
    raise SystemExit("Compile WorldForgeScenes.java first")
target = Path(__file__).resolve().parents[1] / "src" / "runtime.json"
target.write_text(json.dumps({c.relative_to(root).as_posix(): base64.b64encode(c.read_bytes()).decode() for c in classes}, indent=2) + "\n")
