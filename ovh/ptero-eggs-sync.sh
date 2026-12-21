#!/usr/bin/env bash
# ==============================================================================
# SPARROWX PTERODACTYL EGG IMPORTER & LIGHTWEIGHT STELLAR MIDNIGHT PALETTE
# ==============================================================================
# 1. Strips all old heavy/overlapping theme & JS injections (sparrowx-theme.css,
#    sparrowx-brand.js MutationObserver, ptero-sparrowx-bridge.js toast layer).
# 2. Installs ONE single lightweight pure-CSS Midnight Black palette layer
#    (/sparrowx/ptero-midnight-theme.css) that keeps Stellar's native UI intact.
# 3. Imports official curated Pelican/Pterodactyl game & bot eggs.
# ==============================================================================
set -euo pipefail

PTERO_DIR="${PTERO_DIR:-/var/www/pterodactyl}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
EGG_CACHE_DIR="/tmp/sparrowx-ptero-eggs"
THEME_VERSION="2026-midnight-v5-logo"

echo "[SparrowX Ptero] Syncing curated eggs & lightweight Stellar Midnight Black palette..."

if [ ! -d "${PTERO_DIR}" ]; then
  echo "[!] Pterodactyl directory not found at ${PTERO_DIR}; skipping."
  exit 0
fi

# 1. Clean legacy heavy theme files, copy single lightweight pure-CSS Midnight Black palette & official SparrowX logo assets
mkdir -p "${PTERO_DIR}/public/sparrowx" "${PTERO_DIR}/public/favicons"
rm -f \
  "${PTERO_DIR}/public/sparrowx/sparrowx-theme.css" \
  "${PTERO_DIR}/public/sparrowx/sparrowx-brand.js" \
  "${PTERO_DIR}/public/sparrowx/ptero-sparrowx-bridge.js"
cp -f "${SCRIPT_DIR}/ptero-midnight-theme.css" "${PTERO_DIR}/public/sparrowx/ptero-midnight-theme.css"
if [ -f "${REPO_ROOT}/public/sparrowx-logo.png" ]; then
  cp -f "${REPO_ROOT}/public/sparrowx-logo.png" "${PTERO_DIR}/public/sparrowx/sparrowx-logo.png"
  chmod 644 "${PTERO_DIR}/public/sparrowx/sparrowx-logo.png" 2>/dev/null || true
fi
if [ -f "${REPO_ROOT}/public/logos/sparrowx-silver.png" ]; then
  cp -f "${REPO_ROOT}/public/logos/sparrowx-silver.png" "${PTERO_DIR}/public/sparrowx/sparrowx-silver.png"
  chmod 644 "${PTERO_DIR}/public/sparrowx/sparrowx-silver.png" 2>/dev/null || true
fi
for _fav in favicon-32x32.png favicon-16x16.png apple-touch-icon.png; do
  if [ -f "${REPO_ROOT}/public/${_fav}" ]; then
    cp -f "${REPO_ROOT}/public/${_fav}" "${PTERO_DIR}/public/favicons/${_fav}"
    chmod 644 "${PTERO_DIR}/public/favicons/${_fav}" 2>/dev/null || true
  fi
done
chown -R www-data:www-data "${PTERO_DIR}/public/sparrowx" "${PTERO_DIR}/public/favicons" 2>/dev/null || true

# 2. Strip ALL overlapping legacy injections & inject single pure-CSS Midnight Black link
inject_clean_midnight_css() {
  local tpl="$1"
  [ -f "${tpl}" ] || return 0
  python3 - "${tpl}" "${THEME_VERSION}" <<'PY'
import re, sys

path, ver = sys.argv[1], sys.argv[2]
txt = open(path, "r", encoding="utf-8").read()

# Strip all old overlapping SparrowX theme / brand / bridge blocks and tags
txt = re.sub(r"\n?<!-- SPARROWX-BRAND:START -->.*?<!-- SPARROWX-BRAND:END -->\n?", "\n", txt, flags=re.S)
txt = re.sub(r"\n?<!-- SPARROWX-STELLAR-MIDNIGHT:START -->.*?<!-- SPARROWX-STELLAR-MIDNIGHT:END -->\n?", "\n", txt, flags=re.S)
txt = re.sub(r'^[ \t]*<link[^>]+/sparrowx/(?:sparrowx-theme|ptero-midnight-theme)\.css[^>]*>\s*\n?', "", txt, flags=re.M)
txt = re.sub(r'^[ \t]*<script[^>]+/sparrowx/(?:sparrowx-brand|ptero-sparrowx-bridge)\.js[^>]*></script>\s*\n?', "", txt, flags=re.M)

snippet = (
    "<!-- SPARROWX-STELLAR-MIDNIGHT:START -->\n"
    f'    <link rel="icon" type="image/png" href="/sparrowx/sparrowx-logo.png?v={ver}" />\n'
    f'    <link rel="stylesheet" href="/sparrowx/ptero-midnight-theme.css?v={ver}" />\n'
    "<!-- SPARROWX-STELLAR-MIDNIGHT:END -->\n"
)

if "</head>" in txt:
    txt = txt.replace("</head>", snippet + "</head>", 1)
else:
    txt = txt + "\n" + snippet

open(path, "w", encoding="utf-8").write(txt)
PY
  echo "[ok] Cleaned legacy theme overlays & linked lightweight Midnight Black CSS in ${tpl}"
}

strip_legacy_only() {
  local tpl="$1"
  [ -f "${tpl}" ] || return 0
  python3 - "${tpl}" <<'PY'
import re, sys
path = sys.argv[1]
txt = open(path, "r", encoding="utf-8").read()
txt = re.sub(r"\n?<!-- SPARROWX-BRAND:START -->.*?<!-- SPARROWX-BRAND:END -->\n?", "\n", txt, flags=re.S)
txt = re.sub(r"\n?<!-- SPARROWX-STELLAR-MIDNIGHT:START -->.*?<!-- SPARROWX-STELLAR-MIDNIGHT:END -->\n?", "\n", txt, flags=re.S)
txt = re.sub(r'^[ \t]*<link[^>]+/sparrowx/(?:sparrowx-theme|ptero-midnight-theme)\.css[^>]*>\s*\n?', "", txt, flags=re.M)
txt = re.sub(r'^[ \t]*<script[^>]+/sparrowx/(?:sparrowx-brand|ptero-sparrowx-bridge)\.js[^>]*></script>\s*\n?', "", txt, flags=re.M)
open(path, "w", encoding="utf-8").write(txt.lstrip("\n"))
PY
}

inject_clean_midnight_css "${PTERO_DIR}/resources/views/templates/wrapper.blade.php"
# auth/core.blade.php extends wrapper.blade.php (no </head> of its own) — only strip legacy blocks
strip_legacy_only "${PTERO_DIR}/resources/views/templates/auth/core.blade.php"

# 2b. Strip any stale missing /assets/bundle.*.js <script> tags across ALL Blade templates & compiled views
python3 - "${PTERO_DIR}" <<'PY' || true
import os, re, sys

ptero_dir = sys.argv[1]
public_dir = os.path.join(ptero_dir, "public")
views_dir = os.path.join(ptero_dir, "resources", "views")
script_re = re.compile(
    r'<script\b[^>]*\bsrc=["\'][^"\']*?(/assets/bundle\.[^"\'?}\s]+)(?:[^"\']*)?["\'][^>]*>\s*</script>',
    re.I,
)
stripped_any = False

if os.path.isdir(views_dir):
    for root, _, files in os.walk(views_dir):
        for fn in files:
            if not fn.endswith(".blade.php"):
                continue
            fp = os.path.join(root, fn)
            raw = open(fp, "r", encoding="utf-8", errors="ignore").read()
            def _keep_or_strip(m):
                nonlocal stripped_any
                rel = m.group(1).lstrip("/")
                target = os.path.join(public_dir, rel)
                if os.path.isfile(target) and os.path.getsize(target) > 0:
                    return m.group(0)
                stripped_any = True
                return ""
            updated = script_re.sub(_keep_or_strip, raw)
            if updated != raw:
                open(fp, "w", encoding="utf-8").write(updated)

if stripped_any:
    print("[ok] Stripped stale missing /assets/bundle.*.js script tag(s) from Pterodactyl Blade views")
PY
rm -f "${PTERO_DIR}/storage/framework/views/"*.php 2>/dev/null || true
chown -R www-data:www-data "${PTERO_DIR}/storage/framework/views" 2>/dev/null || true

# 3. Download curated Pelican/Pterodactyl Egg JSONs for all SparrowX Game & Bot categories
mkdir -p "${EGG_CACHE_DIR}"
declare -A EGG_URLS=(
  ["fivem"]="https://raw.githubusercontent.com/pelican-eggs/games-standalone/main/gta/fivem/egg-five-m.json"
  ["samp-openmp"]="https://raw.githubusercontent.com/pelican-eggs/games-standalone/main/gta/openmp/egg-open-mp.json"
  ["minecraft-paper"]="https://raw.githubusercontent.com/pelican-eggs/minecraft/main/java/paper/egg-paper.json"
  ["minecraft-purpur"]="https://raw.githubusercontent.com/pelican-eggs/minecraft/main/java/purpur/egg-purpur.json"
  ["minecraft-fabric"]="https://raw.githubusercontent.com/pelican-eggs/minecraft/main/java/fabric/egg-fabric.json"
  ["minecraft-forge"]="https://raw.githubusercontent.com/pelican-eggs/minecraft/main/java/forge/egg-forge.json"
  ["minecraft-velocity"]="https://raw.githubusercontent.com/pelican-eggs/minecraft/main/java/velocity/egg-velocity.json"
  ["bot-nodejs"]="https://raw.githubusercontent.com/pelican-eggs/generic/main/nodejs/egg-node-js-generic.json"
  ["bot-python"]="https://raw.githubusercontent.com/pelican-eggs/generic/main/python/egg-python-generic.json"
  ["bot-lavalink"]="https://raw.githubusercontent.com/pelican-eggs/generic/main/lavalink/egg-lavalink.json"
)

for name in "${!EGG_URLS[@]}"; do
  url="${EGG_URLS[$name]}"
  out="${EGG_CACHE_DIR}/egg-${name}.json"
  if curl -fsSL --max-time 12 "${url}" -o "${out}" 2>/dev/null; then
    echo "[ok] Fetched egg: ${name}"
  else
    echo "[warn] Could not fetch ${name} from ${url} (skipping)"
  fi
done

# 4. Import downloaded eggs into Pterodactyl via Laravel EggImporterService
if command -v php >/dev/null 2>&1 && [ -f "${PTERO_DIR}/artisan" ]; then
  php -r '
    require $argv[1] . "/vendor/autoload.php";
    $app = require_once $argv[1] . "/bootstrap/app.php";
    $kernel = $app->make(Illuminate\Contracts\Console\Kernel::class);
    $kernel->bootstrap();

    $nest = Pterodactyl\Models\Nest::where("name", "SparrowX Curated")->first();
    if (!$nest) {
      if (class_exists(Pterodactyl\Services\Nests\NestCreationService::class)) {
        $nest = $app->make(Pterodactyl\Services\Nests\NestCreationService::class)->handle(
          [
            "name" => "SparrowX Curated",
            "description" => "Curated FiveM, SA-MP/open.mp, Minecraft, and Discord Bot eggs",
          ],
          "ops@sparrowx.net"
        );
      } else {
        $nest = new Pterodactyl\Models\Nest();
        $nest->uuid = Ramsey\Uuid\Uuid::uuid4()->toString();
        $nest->author = "ops@sparrowx.net";
        $nest->name = "SparrowX Curated";
        $nest->description = "Curated FiveM, SA-MP/open.mp, Minecraft, and Discord Bot eggs";
        $nest->save();
      }
    }
    $importer = $app->make(Pterodactyl\Services\Eggs\Sharing\EggImporterService::class);
    $updater  = class_exists(Pterodactyl\Services\Eggs\Sharing\EggUpdateImporterService::class)
      ? $app->make(Pterodactyl\Services\Eggs\Sharing\EggUpdateImporterService::class)
      : null;

    foreach (glob($argv[2] . "/egg-*.json") as $file) {
      $raw = file_get_contents($file);
      $decoded = json_decode($raw, true);
      if (!$decoded || empty($decoded["name"])) continue;
      $exists = Pterodactyl\Models\Egg::where("name", $decoded["name"])->first();
      try {
        $uploaded = new Illuminate\Http\UploadedFile($file, basename($file), "application/json", null, true);
        if ($exists && $updater) {
          $updater->handle($exists, $uploaded);
          echo "[upgraded] " . $decoded["name"] . "\n";
        } elseif ($exists) {
          echo "[skip] Egg already installed: " . $decoded["name"] . "\n";
        } else {
          $importer->handle($uploaded, $nest->id);
          echo "[imported] " . $decoded["name"] . "\n";
        }
      } catch (Throwable $e) {
        echo "[warn] Failed to sync " . basename($file) . ": " . $e->getMessage() . "\n";
      }
    }
  ' "${PTERO_DIR}" "${EGG_CACHE_DIR}" || true

  (cd "${PTERO_DIR}" && sudo -u www-data env HOME=/tmp php artisan view:clear >/dev/null 2>&1 || php artisan view:clear >/dev/null 2>&1 || true)
  (cd "${PTERO_DIR}" && sudo -u www-data env HOME=/tmp php artisan view:cache >/dev/null 2>&1 || php artisan view:cache >/dev/null 2>&1 || true)
fi

if id -u www-data >/dev/null 2>&1; then
  chown -R www-data:www-data "${PTERO_DIR}/storage" "${PTERO_DIR}/bootstrap/cache" 2>/dev/null || true
fi
chmod -R 775 "${PTERO_DIR}/storage" "${PTERO_DIR}/bootstrap/cache" 2>/dev/null || true

echo "[SparrowX Ptero] Egg sync & lightweight Stellar Midnight Black palette complete."
