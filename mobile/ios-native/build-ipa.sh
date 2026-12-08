#!/usr/bin/env bash
set -euo pipefail

CLANG="/home/isaac/.local/ios-tools/root/usr/lib/llvm-20/bin/clang"
LLD_DIR="/home/isaac/.local/ios-tools/root/usr/lib/llvm-20/bin"
SDK="/home/isaac/.local/ios-tools/sdk/iPhoneOS15.6.sdk"
export PATH="$LLD_DIR:$PATH"
export LD_LIBRARY_PATH="/home/isaac/.local/ios-tools/root/usr/lib/x86_64-linux-gnu:/home/isaac/.local/ios-tools/root/usr/lib/llvm-20/lib:${LD_LIBRARY_PATH:-}"

SRC_DIR="/jarvis/code/servesync/mobile/ios-native"
BUILD_DIR="$SRC_DIR/build"
APP_DIR="$BUILD_DIR/Payload/ChurchFlow.app"

rm -rf "$BUILD_DIR"
mkdir -p "$APP_DIR"

echo "[1/3] Compiling native arm64 iOS Mach-O executable (ChurchFlow)..."
"$CLANG" \
  -target arm64-apple-ios13.0 \
  -isysroot "$SDK" \
  -fuse-ld=lld \
  -fobjc-arc \
  -O2 \
  -framework Foundation \
  -framework UIKit \
  -framework WebKit \
  -framework CoreGraphics \
  "$SRC_DIR/main.m" \
  -o "$APP_DIR/ChurchFlow"

chmod +x "$APP_DIR/ChurchFlow"

echo "[2/3] Copying Info.plist and App Icons..."
cp "$SRC_DIR/Info.plist" "$APP_DIR/Info.plist"
echo -n "APPL????" > "$APP_DIR/PkgInfo"

ICON_SRC="/jarvis/code/servesync/mobile/assets/icon.png"
cp "$ICON_SRC" "$APP_DIR/AppIcon60x60@2x.png"
cp "$ICON_SRC" "$APP_DIR/AppIcon60x60@3x.png"
cp "$ICON_SRC" "$APP_DIR/Icon.png"

echo "[3/3] Packaging ChurchFlow.ipa..."
cd "$BUILD_DIR"
rm -f "/jarvis/code/servesync/releases/ChurchFlow.ipa"
python3 -m zipfile -c "/jarvis/code/servesync/releases/ChurchFlow.ipa" Payload
cp -f "/jarvis/code/servesync/releases/ChurchFlow.ipa" "/jarvis/code/servesync/backend/public/churchflow.ipa"
cp -f "/jarvis/code/servesync/releases/ChurchFlow.ipa" "/jarvis/code/servesync/churchflow.ipa"

echo "Done! Built /jarvis/code/servesync/releases/ChurchFlow.ipa"
ls -lh "/jarvis/code/servesync/releases/ChurchFlow.ipa"
file "$APP_DIR/ChurchFlow"
