"""Bundle scripts/ui_src/{ui.js,styles.css} into self-contained assets/dashboard.html."""

import os
import subprocess
from pathlib import Path

PLUGIN_ROOT = Path(__file__).resolve().parent.parent.parent
UI_SRC = Path(__file__).resolve().parent
ASSETS = PLUGIN_ROOT / "assets"

BUNDLER_DIR = Path(
    r"C:\Users\Administrator\.gemini\antigravity\brain\d5062765-3862-48fb-a183-cc4e00c8dcde\scratch\bundler"
)
ESBUILD = BUNDLER_DIR / "node_modules" / "@esbuild" / "win32-x64" / "esbuild.exe"
OUT_JS = BUNDLER_DIR / "ui.bundle.js"


def main() -> None:
    env = dict(os.environ)
    env["NODE_PATH"] = str(BUNDLER_DIR / "node_modules")

    cmd = [
        str(ESBUILD),
        str(UI_SRC / "ui.js"),
        "--bundle",
        "--format=iife",
        "--target=es2022",
        "--minify",
        f"--outfile={OUT_JS}",
    ]
    subprocess.run(cmd, check=True, env=env)

    css_text = (UI_SRC / "styles.css").read_text(encoding="utf-8")
    js_text = OUT_JS.read_text(encoding="utf-8")
    # Escape </script> inside minified JS safely
    js_safe = js_text.replace("</script>", "<\\/script>")

    html = f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Quota Cockpit · 额度与会话看板</title>
  <style>
{css_text}
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
{js_safe}
  </script>
</body>
</html>
"""
    out_html = ASSETS / "dashboard.html"
    out_html.write_text(html, encoding="utf-8")
    print(f"Built {out_html} ({out_html.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
