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
cleanup() {
  # Keep the staging directory intact if the verification mount is busy.
  if [[ -e "$staging/checked-volume/omnimind.app" ]]; then
    echo "Check the mounted volume in $staging before removing it." >&2
    return
  fi
  rm -rf "$staging"
}
trap cleanup EXIT
# A replacement on case-insensitive APFS keeps the previous directory entry's casing.
publish_archive() {
  local extension="$1"
  local target="$build/omnimind-$version-macos-$arch.$extension"
  if [[ -f "$target" ]]; then
    mv "$target" "$staging/previous.$extension"
  fi
  if ! mv "$staging/omnimind.$extension" "$target"; then
    if [[ -f "$staging/previous.$extension" ]]; then
      mv "$staging/previous.$extension" "$target"
    fi
    return 1
  fi
}
app="$staging/omnimind.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$staging/AppIcon.iconset"

CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$contents/MacOS/omnimind" ./app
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
  <key>CFBundleName</key><string>omnimind</string>
  <key>CFBundleDisplayName</key><string>omnimind</string>
  <key>CFBundleIdentifier</key><string>com.herlanai.omnimind</string>
  <key>CFBundleExecutable</key><string>omnimind</string>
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
ditto -c -k --sequesterRsrc --keepParent "$app" "$staging/omnimind.zip"
rm -rf "$build/omnimind.app"
mv "$app" "$build/omnimind.app"
publish_archive zip
echo "Packaged $build/omnimind-$version-macos-$arch.zip"

if [[ "${1:-}" == "--dmg" ]]; then
  env_dir="$build/package-env"
  if [[ ! -x "$env_dir/bin/python" ]]; then
    python3 -m venv "$env_dir"
  fi
  python="$env_dir/bin/python"
  if ! cmp -s scripts/dmg-requirements.txt "$env_dir/requirements.txt"; then
    "$python" -m pip install --disable-pip-version-check -r scripts/dmg-requirements.txt
    cp scripts/dmg-requirements.txt "$env_dir/requirements.txt"
  fi
  swift -module-cache-path "$staging/swift-cache" scripts/installer.swift "$staging" "$version" "$arch"
  "$python" scripts/dmg.py "$staging"
  hdiutil verify "$staging/omnimind.dmg"
  (
    mount="$staging/checked-volume"
    hdiutil attach -readonly -nobrowse -noverify -mountpoint "$mount" "$staging/omnimind.dmg"
    trap 'hdiutil detach "$mount"' EXIT
    "$python" scripts/dmg.py "$staging" "$mount"
    test "$(readlink "$mount/Applications")" = /Applications
    cmp "$build/omnimind.app/Contents/Resources/AppIcon.icns" "$mount/.VolumeIcon.icns"
    cmp "$build/omnimind.app/Contents/MacOS/omnimind" "$mount/omnimind.app/Contents/MacOS/omnimind"
    codesign --verify --strict --all-architectures "$mount/omnimind.app"
  )
  publish_archive dmg
  mv "$staging/preview.png" "$build/omnimind-$version-installer.png"
  echo "Packaged $build/omnimind-$version-macos-$arch.dmg"
fi
