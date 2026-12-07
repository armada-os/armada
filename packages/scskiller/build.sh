#!/usr/bin/env bash
# Runs inside the Steam Runtime sniper arm64 SDK (BASE.env): the compile tools
# load inside pressure-vessel, so they cannot need a newer glibc than 2.31.
set -euxo pipefail

source ./BASE.env

rm -rf out
mkdir -p out

export HOME=/tmp/home
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
src=/tmp/scskiller
dl=/tmp/downloads
mkdir -p "$HOME" "$src" "$dl"

git -C "$src" init -q
git -C "$src" fetch -q --depth 1 https://github.com/BlueHeisenberg/SCSKiller.git "$COMMIT"
git -C "$src" checkout -q FETCH_HEAD
for patch in /work/patches/*.patch; do
    git -C "$src" apply --whitespace=nowarn "$patch"
done

fetch() {
    curl --retry 3 --retry-delay 2 -fsSL -o "$dl/$1" "$2"
}
release=https://github.com/BlueHeisenberg/SCSKiller/releases/download/v${VERSION}
fetch SCSKiller.zip "$release/SCSKiller.zip"
fetch SHA256SUMS-unsigned.txt "$release/SHA256SUMS-unsigned.txt"
fetch dotnet.tar.gz "https://builds.dotnet.microsoft.com/dotnet/Sdk/${DOTNET_SDK_VERSION}/dotnet-sdk-${DOTNET_SDK_VERSION}-linux-arm64.tar.gz"
sha256sum -c - <<EOF
${WINDOWS_ZIP_SHA256}  $dl/SCSKiller.zip
${WINDOWS_SUMS_SHA256}  $dl/SHA256SUMS-unsigned.txt
EOF
echo "${DOTNET_SDK_SHA512}  $dl/dotnet.tar.gz" | sha512sum -c -
mkdir -p /tmp/dotnet
tar -C /tmp/dotnet -xzf "$dl/dotnet.tar.gz"
export DOTNET=/tmp/dotnet/dotnet DOTNET_ROOT=/tmp/dotnet PATH=/tmp/dotnet:$PATH

layer=/tmp/layer
CC=gcc-14 CXX=g++-14 cmake -S "$src/proxy" -B "$layer" -DCMAKE_BUILD_TYPE=Release -DSCSK_VERSION="$VERSION"
make -C "$layer" -j"$(nproc)" VkLayer_scskiller scskiller_warm fossilize-replay

bash "$src/build/publish-linux.sh" --version "$VERSION" --no-codecs \
    --windows "$dl/SCSKiller.zip" --sums "$dl/SHA256SUMS-unsigned.txt" --linux-native "$layer"

cp -a "$src/dist/SCSKiller-linux" out/scskiller
# Armada runs only the CLI; the app's Avalonia and Skia files are unused weight.
(cd out/scskiller && rm -rf SCSKiller.Ui SCSKiller.Ui.* Avalonia*.dll     SkiaSharp.dll libSkiaSharp.so HarfBuzzSharp.dll libHarfBuzzSharp.so MicroCom.Runtime.dll Assets share)
out/scskiller/scskiller --version
# A distro package: no self-update.
touch out/scskiller/.scskiller-package
