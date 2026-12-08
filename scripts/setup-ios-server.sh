#!/usr/bin/env bash
# ==============================================================================
# ChurchFlow - iOS Server Environment Setup Script
# ==============================================================================
# Run this script once when setting up a new Linux server at the church.
# It installs required USB daemons, sets up the Anisette authentication helper,
# and verifies that the system is ready to sign and install ChurchFlow to iPhones.
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TOOLS_DIR="$PROJECT_ROOT/tools/ios/bin"

CYAN='\033[0;36m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${CYAN}==========================================================${NC}"
echo -e "${CYAN}     ChurchFlow - Church Server iOS Setup Initializer    ${NC}"
echo -e "${CYAN}==========================================================${NC}"

# 1. Check Root / Sudo Availability
SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  else
    echo -e "${RED}[ERROR] This script requires root privileges to install packages.${NC}"
    echo "Please run as root or install sudo."
    exit 1
  fi
fi

# 2. Package Manager & Dependencies
echo -e "\n${YELLOW}[1/4] Checking system dependencies...${NC}"

if command -v apt-get >/dev/null 2>&1; then
  echo "Debian/Ubuntu detected. Installing usbmuxd and iOS device utilities..."
  $SUDO apt-get update -qq || true
  $SUDO apt-get install -y -qq usbmuxd libimobiledevice-utils ideviceinstaller curl >/dev/null 2>&1 || {
    echo -e "${YELLOW}Warning: Non-critical package install warning. Trying standard apt install...${NC}"
    $SUDO apt-get install -y usbmuxd libimobiledevice-utils ideviceinstaller curl || true
  }
elif command -v dnf >/dev/null 2>&1; then
  echo "Fedora/RHEL detected. Installing usbmuxd and libimobiledevice..."
  $SUDO dnf install -y usbmuxd libimobiledevice-utils ideviceinstaller curl || true
elif command -v pacman >/dev/null 2>&1; then
  echo "Arch Linux detected. Installing usbmuxd and libimobiledevice..."
  $SUDO pacman -Sy --noconfirm usbmuxd libimobiledevice ideviceinstaller curl || true
else
  echo -e "${YELLOW}Unrecognized package manager. Please ensure 'usbmuxd' and 'libimobiledevice' are installed.${NC}"
fi

# Ensure usbmuxd service is active
if command -v systemctl >/dev/null 2>&1; then
  echo "Ensuring usbmuxd service is active..."
  $SUDO systemctl enable usbmuxd >/dev/null 2>&1 || true
  $SUDO systemctl restart usbmuxd >/dev/null 2>&1 || true
fi

# 3. Docker Verification
echo -e "\n${YELLOW}[2/4] Checking Docker service...${NC}"
if ! command -v docker >/dev/null 2>&1; then
  echo -e "${RED}[ERROR] Docker is not installed.${NC}"
  echo "Docker is required to run the local Apple Anisette authentication helper."
  echo "Please install Docker (e.g. 'curl -fsSL https://get.docker.com | sh') and re-run this script."
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo -e "${YELLOW}Docker daemon is not running or current user does not have permission.${NC}"
  echo "Attempting to start docker service..."
  $SUDO systemctl start docker || true
  if ! docker info >/dev/null 2>&1; then
    echo -e "${RED}[ERROR] Cannot connect to Docker daemon. Please ensure docker is running.${NC}"
    exit 1
  fi
fi
echo -e "${GREEN}✓ Docker is running.${NC}"

# 4. Anisette v3 Authentication Helper
echo -e "\n${YELLOW}[3/4] Configuring Anisette v3 authentication container...${NC}"
CONTAINER_NAME="local-anisette"

if [ "$(docker ps -q -f name=^/${CONTAINER_NAME}$)" ]; then
  echo -e "${GREEN}✓ Container '$CONTAINER_NAME' is already running.${NC}"
elif [ "$(docker ps -aq -f status=exited -f name=^/${CONTAINER_NAME}$)" ]; then
  echo "Starting existing '$CONTAINER_NAME' container..."
  docker start "$CONTAINER_NAME" >/dev/null
else
  echo "Creating and starting new '$CONTAINER_NAME' container..."
  docker run -d \
    --restart unless-stopped \
    --name "$CONTAINER_NAME" \
    -p 127.0.0.1:6969:6969 \
    dadoum/anisette-v3-server:latest >/dev/null
fi

sleep 2

# Apply modern clientInfo signature to prevent Apple HTTP 429 edge blocks
echo "Optimizing Apple authentication headers..."
docker exec "$CONTAINER_NAME" sh -c '
if [ -f /home/Alcoholic/.config/anisette-v3/device.json ]; then
  sed -i "s|<MacBookPro13,2> <macOS;13.1;22C65>|<MacBookPro18,1> <macOS;14.5;23F79>|g" /home/Alcoholic/.config/anisette-v3/device.json 2>/dev/null || true
fi
' >/dev/null 2>&1 || true

# Test Anisette Endpoint
if curl -sf http://127.0.0.1:6969/ >/dev/null 2>&1; then
  echo -e "${GREEN}✓ Anisette v3 authentication server is responding on http://127.0.0.1:6969${NC}"
else
  echo -e "${RED}[WARNING] Anisette container did not respond immediately. It will be re-tested by install-iphone.sh.${NC}"
fi

# 5. AltServer Binary Verification
echo -e "\n${YELLOW}[4/4] Verifying AltServer binary...${NC}"
mkdir -p "$TOOLS_DIR"

if [ ! -f "$TOOLS_DIR/AltServer" ]; then
  echo "AltServer binary missing in $TOOLS_DIR. Attempting to locate or download..."
  if [ -f "/home/isaac/.local/ios-tools/bin/AltServer" ]; then
    cp -p "/home/isaac/.local/ios-tools/bin/AltServer" "$TOOLS_DIR/AltServer"
  else
    echo "Downloading statically-linked AltServer-x86_64..."
    curl -sL "https://github.com/NyaMisty/AltServer-Linux/releases/latest/download/AltServer-x86_64" -o "$TOOLS_DIR/AltServer" || {
      echo -e "${RED}[ERROR] Failed to download AltServer. Please manually place AltServer in $TOOLS_DIR${NC}"
      exit 1
    }
  fi
fi

chmod +x "$TOOLS_DIR/AltServer"
echo -e "${GREEN}✓ AltServer is ready at: $TOOLS_DIR/AltServer${NC}"

# Check for pre-built IPA
echo -e "\n${YELLOW}[Summary] Checking application package...${NC}"
IPA_PATH="$PROJECT_ROOT/releases/ChurchFlow.ipa"
if [ -f "$IPA_PATH" ]; then
  SIZE=$(du -h "$IPA_PATH" | cut -f1)
  echo -e "${GREEN}✓ ChurchFlow.ipa found ($SIZE) at: $IPA_PATH${NC}"
else
  echo -e "${YELLOW}Notice: ChurchFlow.ipa has not been built yet.${NC}"
  echo "You can build it anytime by running: $PROJECT_ROOT/mobile/ios-native/build-ipa.sh"
fi

echo -e "\n${CYAN}==========================================================${NC}"
echo -e "${GREEN}🎉 Server Setup Complete!${NC}"
echo "You can now connect any iPhone via USB and run:"
echo -e "   ${CYAN}./install-iphone.sh${NC}"
echo -e "${CYAN}==========================================================${NC}"
