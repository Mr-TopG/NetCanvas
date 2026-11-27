#!/usr/bin/env bash
# Adds NetCanvas to your app menu and puts a `netcanvas` command in ~/.local/bin.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
mkdir -p ~/.local/bin ~/.local/share/applications ~/.local/share/icons/hicolor/scalable/apps
ln -sf "$DIR/netcanvas" ~/.local/bin/netcanvas
cp "$DIR/web/favicon.svg" ~/.local/share/icons/hicolor/scalable/apps/netcanvas.svg
cat > ~/.local/share/applications/netcanvas.desktop <<DESK
[Desktop Entry]
Type=Application
Name=NetCanvas
Comment=Draw your network and manage devices (WinBox, SSH, provisioning)
Exec=$DIR/netcanvas
Icon=netcanvas
Terminal=false
Categories=Network;
StartupWMClass=NetCanvas
DESK
update-desktop-database ~/.local/share/applications 2>/dev/null || true
echo "Installed. Launch 'NetCanvas' from the app menu, or run: netcanvas"
