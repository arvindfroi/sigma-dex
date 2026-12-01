#!/bin/sh
# Installs Sigma DS on a Mac in one go: the VST3 (FL Studio, Ableton) and the Audio Unit (Logic), from the MUSIC page's
# download, for this user (no password). Downloaded with curl, so macOS does not put its "from the internet" block on it.
# (Arvind 1 Dec 2026: Logic users did not get "run the same line again with that path"; now it is one line.)
#
#   curl -fsSL https://arvindfroi.github.io/sigma-dex/music/install_mac.sh | sh
#
# Served from the website (music_site.zip puts it in site/music/); SIGMA_DS_ZIP / HOME may be set to test it.
set -e
URL="${SIGMA_DS_ZIP:-https://github.com/arvindfroi/sigma-dex/releases/download/music-v1/Sigma_DS_Mac.zip}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo ""
echo "Sigma DS: laster ned ..."
if [ -f "$URL" ]; then cp "$URL" "$TMP/sigma.zip"; else curl -fsSL -o "$TMP/sigma.zip" "$URL"; fi
ditto -x -k "$TMP/sigma.zip" "$TMP"
SRC="$TMP/Sigma_DS_Mac"
if [ ! -d "$SRC/Sigma DS.vst3" ] || [ ! -d "$SRC/Sigma DS.component" ]; then
  echo "Noe gikk galt: nedlastingen mangler pluginen. Prøv igjen litt senere." >&2
  exit 1
fi

VST3="$HOME/Library/Audio/Plug-Ins/VST3"
AU="$HOME/Library/Audio/Plug-Ins/Components"
mkdir -p "$VST3" "$AU"
rm -rf "$VST3/Sigma DS.vst3" "$AU/Sigma DS.component"
cp -R "$SRC/Sigma DS.vst3" "$VST3/"
cp -R "$SRC/Sigma DS.component" "$AU/"
xattr -dr com.apple.quarantine "$VST3/Sigma DS.vst3" "$AU/Sigma DS.component" 2>/dev/null || true
# the sample songs, next to the user's music
mkdir -p "$HOME/Music/Sigma DS"
cp -R "$SRC/sanger/." "$HOME/Music/Sigma DS/" 2>/dev/null || true

# Logic: make macOS look for Audio Units again, and check ours the way Logic does
killall -9 AudioComponentRegistrar 2>/dev/null || true
LOGIC="installert"
if [ -z "$SIGMA_DS_NO_CHECK" ] && command -v auval >/dev/null 2>&1; then
  echo "Sigma DS: sjekker Logic-versjonen (tar noen sekunder) ..."
  if auval -v aumu Sgds Sigm >/dev/null 2>&1; then LOGIC="installert og godkjent"; else LOGIC="installert (start Logic på nytt og se under AU Instruments)"; fi
fi

echo ""
echo "Ferdig! Sigma DS er installert."
echo "  FL Studio:  Options > Manage plugins > Find installed plugins"
echo "  Ableton:    start Live på nytt"
echo "  Logic:      $LOGIC. Start Logic på nytt: Sigma DS ligger under AU Instruments > Sigma"
echo "  Eksempelsanger: Musikk > Sigma DS"
echo ""
