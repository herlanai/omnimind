#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != Darwin ]]; then
  echo "Packaging requires macOS." >&2
  exit 1
fi

version="$(node -p 'require("./package.json").version')"
arch="$(go env GOARCH)"
build="$PWD/build"
staging="$(mktemp -d "$build/.package-XXXXXX")"
trap 'rm -rf "$staging"' EXIT
app="$staging/OmniMind.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$staging/AppIcon.iconset"

CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$contents/MacOS/OmniMind" ./app
swift -module-cache-path "$staging/swift-cache" scripts/icon.swift "$staging/icon.png"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$staging/icon.png" --out "$staging/AppIcon.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$((size * 2))" "$((size * 2))" "$staging/icon.png" --out "$staging/AppIcon.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil --convert icns "$staging/AppIcon.iconset" --output "$contents/Resources/AppIcon.icns"

cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>OmniMind</string>
  <key>CFBundleDisplayName</key><string>OmniMind</string>
  <key>CFBundleIdentifier</key><string>com.herlanai.omnimind</string>
  <key>CFBundleExecutable</key><string>OmniMind</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>CFBundleDocumentTypes</key>
  <array><dict>
    <key>CFBundleTypeName</key><string>Markdown 文件</string>
    <key>CFBundleTypeRole</key><string>Editor</string>
    <key>LSHandlerRank</key><string>Alternate</string>
    <key>LSItemContentTypes</key><array><string>net.daringfireball.markdown</string><string>public.markdown</string></array>
    <key>CFBundleTypeExtensions</key><array><string>md</string><string>markdown</string><string>mdown</string></array>
  </dict></array>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
plutil -lint "$contents/Info.plist"
codesign --force --sign "${OMNIMIND_SIGN_IDENTITY:--}" "$app"
codesign --verify --strict "$app"
ditto -c -k --sequesterRsrc --keepParent "$app" "$staging/OmniMind.zip"
rm -rf "$build/OmniMind.app"
mv "$app" "$build/OmniMind.app"
mv "$staging/OmniMind.zip" "$build/OmniMind-$version-macos-$arch.zip"
echo "Packaged $build/OmniMind-$version-macos-$arch.zip"

if [[ "${1:-}" == "--dmg" ]]; then
  mkdir "$staging/disk"
  ditto "$build/OmniMind.app" "$staging/disk/OmniMind.app"
  ln -s /Applications "$staging/disk/Applications"
  hdiutil create -volname OmniMind -srcfolder "$staging/disk" -format UDZO -fs HFS+ "$staging/OmniMind.dmg"
  hdiutil verify "$staging/OmniMind.dmg"
  mv "$staging/OmniMind.dmg" "$build/OmniMind-$version-macos-$arch.dmg"
fi
