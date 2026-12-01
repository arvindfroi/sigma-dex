#!/bin/sh
# Builds Sigma DS for Mac: VST3 (FL, Ableton) + AU (Logic, via clap-wrapper; see au/CMakeLists.txt), both with the
# data file inside, universal (Apple chips and Intel; needs `rustup target add x86_64-apple-darwin`), signed ad hoc,
# and the zip musikk_kit/Sigma_DS_Mac.zip (with LES_MEG + sample songs). Users install it with
# scripts/music/install_mac.sh (one line in Terminal, see the MUSIC page).
set -e
cd "$(dirname "$0")"
DAT=../musikk_kit/sigma_ds.dat
cargo xtask bundle-universal sigma_ds --release
for b in "target/bundled/Sigma DS.vst3" "target/bundled/Sigma DS.clap"; do
  mkdir -p "$b/Contents/Resources" && cp "$DAT" "$b/Contents/Resources/"
done
codesign --force --deep --sign - "target/bundled/Sigma DS.clap"
codesign --force --deep --sign - "target/bundled/Sigma DS.vst3"
rm -rf target/au
cmake -S au -B target/au -DSIGMA_CLAP="$PWD/target/bundled/Sigma DS.clap" -DCMAKE_BUILD_TYPE=Release "-DCMAKE_OSX_ARCHITECTURES=arm64;x86_64"
cmake --build target/au --config Release -j8
codesign --force --deep --sign - "target/au/Sigma DS.component"
K=../musikk_kit/Sigma_DS_Mac
rm -rf "$K/Sigma DS.vst3" "$K/Sigma DS.component"
cp -R "target/bundled/Sigma DS.vst3" "target/au/Sigma DS.component" "$K/"
rm -f ../musikk_kit/Sigma_DS_Mac.zip
(cd ../musikk_kit && ditto -c -k --norsrc --noextattr --keepParent Sigma_DS_Mac Sigma_DS_Mac.zip)
echo "built ../musikk_kit/Sigma_DS_Mac.zip"
