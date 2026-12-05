#!/usr/bin/env bash
# 알리 주문 통계 - 설치 (macOS / Linux). 사용: ./installer/unix/install.sh [--no-schedule]
# 설치 폴더 계산·버전 비교·파일 교체는 update.sh 가 맡고, 여기서는 6시간 예약과 크롬 등록 안내만 한다.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO_EXT="$(cd "$HERE/../.." && pwd)/aliexpress-stats"
export AOS_HOME; AOS_HOME="$(bash "$HERE/update.sh" --home)"
mkdir -p "$AOS_HOME"
cp "$HERE/update.sh" "$HERE/uninstall.sh" "$AOS_HOME/"
chmod +x "$AOS_HOME/update.sh" "$AOS_HOME/uninstall.sh"

echo "▶ 확장 설치: $AOS_HOME/extension"
[ -f "$REPO_EXT/manifest.json" ] && export AOS_SOURCE="$REPO_EXT"
"$AOS_HOME/update.sh" --force

if [ "${1:-}" != "--no-schedule" ]; then
  if [ "$(uname -s)" = Darwin ]; then
    PLIST="$HOME/Library/LaunchAgents/com.aliorderstats.updater.plist"
    mkdir -p "$(dirname "$PLIST")"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.aliorderstats.updater</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$AOS_HOME/update.sh</string></array>
  <key>EnvironmentVariables</key><dict><key>AOS_HOME</key><string>$AOS_HOME</string></dict>
  <key>StartInterval</key><integer>21600</integer>
  <key>RunAtLoad</key><true/>
</dict></plist>
EOF
    launchctl bootout "gui/$(id -u)" "$PLIST" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"
    echo "▶ 자동 업데이트 예약: launchd (6시간마다)"
  elif command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
    mkdir -p "$UNIT_DIR"
    printf '[Unit]\nDescription=AliOrderStats updater\n\n[Service]\nType=oneshot\nEnvironment="AOS_HOME=%s"\nExecStart=/bin/bash "%s/update.sh"\n' "$AOS_HOME" "$AOS_HOME" > "$UNIT_DIR/aliorderstats-update.service"
    printf '[Unit]\nDescription=AliOrderStats updater timer\n\n[Timer]\nOnBootSec=5min\nOnUnitActiveSec=6h\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n' > "$UNIT_DIR/aliorderstats-update.timer"
    systemctl --user daemon-reload
    systemctl --user enable --now aliorderstats-update.timer >/dev/null
    echo "▶ 자동 업데이트 예약: systemd 사용자 타이머 (6시간마다)"
  elif command -v crontab >/dev/null 2>&1; then
    LINE="0 */6 * * * AOS_HOME=\"$AOS_HOME\" /bin/bash \"$AOS_HOME/update.sh\" >/dev/null 2>&1 # aliorderstats"
    ( crontab -l 2>/dev/null | grep -v '# aliorderstats' || true; echo "$LINE" ) | crontab -
    echo "▶ 자동 업데이트 예약: cron (6시간마다)"
  else
    echo "▶ 자동 업데이트를 예약할 방법이 없습니다. 필요할 때 $AOS_HOME/update.sh 를 실행하세요."
  fi
fi

EXT="$AOS_HOME/extension"
COPIED=""
for c in pbcopy wl-copy "xclip -selection clipboard" "xsel -b"; do
  if command -v "${c%% *}" >/dev/null 2>&1 && printf '%s' "$EXT" | $c; then COPIED=" (클립보드에 복사됨)"; break; fi
done

if [ "$(uname -s)" = Darwin ]; then open -a "Google Chrome" "chrome://extensions" >/dev/null 2>&1 || true
else for b in google-chrome google-chrome-stable chromium chromium-browser; do command -v "$b" >/dev/null 2>&1 && { "$b" chrome://extensions >/dev/null 2>&1 & break; }; done; fi

cat <<EOF

설치 폴더: $EXT$COPIED

크롬에 처음 한 번만 등록하면 됩니다.
  1. chrome://extensions 열기
  2. 오른쪽 위 "개발자 모드" 켜기
  3. "압축해제된 확장 프로그램을 로드합니다" → 위 설치 폴더 선택

이후 업데이트는 자동으로 적용됩니다. 제거: "$AOS_HOME/uninstall.sh"
EOF
