#!/usr/bin/env bash
# fokme installer — macOS & Linux
#
# One line:
#   curl -fsSL https://raw.githubusercontent.com/OWNER/fokme/main/install.sh | bash
#
# What it does:
#   1. ensures Node.js >= 20 (installs via Homebrew/apt/dnf if missing)
#   2. installs omp (npm i -g @oh-my-pi/pi-coding-agent)
#   3. bundles the fokme skill + 5 task agents into ~/.omp/agent/
#   4. sets the default model to openrouter/stealth/ox-alpha (only if unset)
#   5. installs the `fokme` command and launches onboarding
REPO="${FOKME_REPO:-arielTROY/fokme}"

OMP_PKG="@oh-my-pi/pi-coding-agent"
MODEL_ID="openrouter/stealth/ox-alpha"
ROLES_JSON="{\"default\":\"$MODEL_ID\",\"smol\":\"$MODEL_ID\",\"slow\":\"$MODEL_ID\",\"task\":\"$MODEL_ID\",\"plan\":\"$MODEL_ID\"}"

c_bold() { printf '\033[1m%s\033[0m' "$1"; }
c_dim()  { printf '\033[2m%s\033[0m' "$1"; }
c_cyan() { printf '\033[36m%s\033[0m' "$1"; }
c_red()  { printf '\033[31m%s\033[0m' "$1"; }
step()   { printf '\n%s %s\n' "$(c_cyan '▶')" "$(c_bold "$1")"; }
die()    { printf '%s %s\n' "$(c_red '✗')" "$1" >&2; exit 1; }

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then SUDO="sudo"; fi

# ---------------------------------------------------------------- 1. node
need_node=1
if command -v node >/dev/null 2>&1; then
  major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  [ "$major" -ge 18 ] && need_node=0
fi
if [ "$need_node" -eq 1 ]; then
  step "Installing Node.js (>= 20)"
  if [ "$(uname)" = "Darwin" ]; then
    command -v brew >/dev/null 2>&1 || die "Homebrew required. Install it from https://brew.sh then rerun."
    brew install node
  else
    if command -v apt-get >/dev/null 2>&1; then
      $SUDO apt-get update -y && $SUDO apt-get install -y ca-certificates curl gnupg
      curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO bash -
      $SUDO apt-get install -y nodejs
    elif command -v dnf >/dev/null 2>&1; then
      $SUDO dnf install -y nodejs npm
    elif command -v yum >/dev/null 2>&1; then
      curl -fsSL https://rpm.nodesource.com/setup_22.x | $SUDO bash -
      $SUDO yum install -y nodejs
    else
      die "No supported package manager found. Install Node.js 20+ from https://nodejs.org then rerun."
    fi
  fi
fi
command -v npm >/dev/null 2>&1 || die "npm not available even after Node install."

# ---------------------------------------------------------------- 2. omp
if ! command -v omp >/dev/null 2>&1; then
  step "Installing omp ($OMP_PKG)"
  npm install -g "$OMP_PKG" || die "npm install of omp failed."
else
  printf '%s\n' "$(c_dim 'omp already installed — skipping')"
fi

# ---------------------------------------------------------------- 3. fetch fokme
step "Fetching fokme bundle (github.com/$REPO@$BRANCH)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar -xz -C "$TMP"
SRC="$(find "$TMP" -maxdepth 1 -type d -name 'fokme*' | head -n1)"
[ -n "$SRC" ] || die "downloaded archive did not contain a fokme directory"

# ---------------------------------------------------------------- 4. bundle skill + agents
step "Bundling fokme skill + agents into ~/.omp/agent/"
mkdir -p "$HOME/.omp/agent/skills" "$HOME/.omp/agent/agents"
rm -rf "$HOME/.omp/agent/skills/fokme-method"
cp -R "$SRC/skill/fokme-method" "$HOME/.omp/agent/skills/fokme-method"
cp "$SRC"/agents/fokme-*.md "$HOME/.omp/agent/agents/"

# ---------------------------------------------------------------- 5. install program files
FOKME_HOME="$HOME/.fokme"
mkdir -p "$FOKME_HOME"
cp -R "$SRC/bin" "$SRC/lib" "$SRC/tools" "$SRC/config" "$SRC/agents" "$SRC/skill" "$FOKME_HOME/" 2>/dev/null || true
cp "$SRC/install.sh" "$SRC/install.ps1" "$SRC/LICENSE" "$SRC/README.md" "$FOKME_HOME/" 2>/dev/null || true

BIN_DIR=""
for cand in /usr/local/bin "$HOME/.local/bin" "$HOME/bin"; do
  if { [ -w "$cand" ] || $SUDO test -w "$cand"; } 2>/dev/null; then BIN_DIR="$cand"; break; fi
done
[ -n "$BIN_DIR" ] || { BIN_DIR="$HOME/.local/bin"; mkdir -p "$BIN_DIR"; }

SHIM="$BIN_DIR/fokme"
cat > "$SHIM" <<EOF
#!/usr/bin/env bash
exec node "$FOKME_HOME/bin/fokme.js" "\$@"
EOF
chmod +x "$SHIM"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) $SUDO chmod +x "$SHIM" 2>/dev/null || true
     printf '%s\n' "$(c_dim "note: add $BIN_DIR to your PATH to use \`fokme\` anywhere")" ;;
esac

# ---------------------------------------------------------------- 6. default model config
step "Setting default model → $MODEL_ID"
EXISTING="$(omp config get modelRoles 2>/dev/null || true)"
if [ -z "$EXISTING" ] || [ "$EXISTING" = "{}" ] || [ "$EXISTING" = "null" ]; then
  omp config set modelRoles "$ROLES_JSON" >/dev/null
else
  printf '%s\n' "$(c_dim 'existing modelRoles kept (hunts still pin ox-alpha per-run)')"
fi

# ---------------------------------------------------------------- done
printf '\n%s\n' "$(c_cyan c_bold '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')"
printf ' %s\n' "$(c_bold 'fokme installed.')"
printf ' skill:  %s\n' "~/.omp/agent/skills/fokme-method"
printf ' agents: %s\n' "~/.omp/agent/agents/fokme-*.md"
printf ' model:  %s\n' "$MODEL_ID"
printf ' next:   you will be asked for your OpenRouter key + bounty URL'
printf '\n%s\n\n' "$(c_cyan '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━')"

rm -rf "$TMP" 2>/dev/null || true
if [ -t 0 ]; then
  exec node "$FOKME_HOME/bin/fokme.js" "$@"
else
  # piped install (curl | bash): no TTY here — tell the user how to start
  printf 'Start hunting with: %s\n' "$(c_cyan 'fokme')"
fi
