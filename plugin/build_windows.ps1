# Builds the Windows VST3 of Sigma DS on the Legion (PowerShell), as done 2026-11-30.
#
# Tools (all on D:, C: is nearly full): Rust via rustup in D:\LocalAI\rust (RUSTUP_HOME/CARGO_HOME there, host
# x86_64-pc-windows-gnu, minimal profile) + the x86_64-pc-windows-gnullvm target, and llvm-mingw 20261117 (ucrt,
# unpacked zip) in D:\LocalAI\rust\llvm-mingw-20261117-ucrt-x86_64. Only dlltool is put on PATH (D:\LocalAI\rust\dlltool):
# llvm-mingw's gcc.exe must not take over the host build.
#
# Why gnullvm: with the plain GNU target, windows-link's raw-dylib imports made by llvm-dlltool and linked by Rust's
# bundled GNU ld came out broken (the plugin crashed on its first call into Windows, DEP at an unbound import). The
# gnullvm target links with llvm-mingw's clang/lld, and +crt-static keeps libunwind inside, so the plugin needs only
# Windows' own DLLs (checked with llvm-objdump -p).
#
# Source: copy plugin/ (without target/) to D:\LocalAI\sigma-plugin with sigma_ds.dat next to it, then run this there.

$ErrorActionPreference = "Stop"
$env:RUSTUP_HOME = "D:\LocalAI\rust\rustup"
$env:CARGO_HOME = "D:\LocalAI\rust\cargo"
$env:Path = "D:\LocalAI\rust\cargo\bin;D:\LocalAI\rust\dlltool;" + $env:Path
$env:TMP = "D:\LocalAI\rust\tmp"; $env:TEMP = $env:TMP
$mg = (Get-ChildItem D:\LocalAI\rust -Directory -Filter "llvm-mingw-*").FullName -replace "\\", "/"

# the linker for the gnullvm target (kept out of the repo's config: the path is this machine's)
$cfg = ".cargo\config.toml"
if (-not (Select-String -Path $cfg -Pattern "windows-gnullvm" -Quiet)) {
    Add-Content $cfg "[target.x86_64-pc-windows-gnullvm]`nlinker = ""$mg/bin/x86_64-w64-mingw32-clang.exe""`nrustflags = [""-C"", ""target-feature=+crt-static""]`n"
}

cargo build --release -p sigma_ds --target x86_64-pc-windows-gnullvm
cargo build --release --example host --target x86_64-pc-windows-gnullvm

# nih-plug's bundler does not know the gnullvm target: the VST3 bundle is a fixed folder layout
$v = "target\win\Sigma DS.vst3"
New-Item -ItemType Directory -Force "$v\Contents\x86_64-win", "$v\Contents\Resources" | Out-Null
Copy-Item "target\x86_64-pc-windows-gnullvm\release\sigma_ds.dll" "$v\Contents\x86_64-win\Sigma DS.vst3" -Force
Copy-Item "sigma_ds.dat" "$v\Contents\Resources\" -Force

# the test host loads the VST3 file through its CLAP entry: 9 instances on Route 29, sound, state, clean close
& ".\target\x86_64-pc-windows-gnullvm\release\examples\host.exe" "$v\Contents\x86_64-win\Sigma DS.vst3" SEQ_GS_R_1_29.mid 58
