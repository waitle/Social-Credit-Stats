#!/usr/bin/env bash
# 알리 주문 통계 - 업데이터 (macOS / Linux): 원격 버전이 설치본보다 높으면 확장 폴더를 교체한다 (크롬은 30분 안에 스스로 다시 로드).
# 인자: --force 버전과 관계없이 다시 설치, --home 설치 폴더 경로만 출력 (install.sh / uninstall.sh 가 사용)
# 환경 변수: AOS_HOME 설치 폴더, AOS_REPO / AOS_BRANCH 저장소, AOS_SOURCE 로컬 aliexpress-stats 폴더에서 설치,
#            AOS_MANIFEST_URL / AOS_ZIP_URL 최신 manifest·소스 zip 주소
set -euo pipefail

if [ "$(uname -s)" = "Darwin" ]; then HOME_DIR="${AOS_HOME:-$HOME/Library/Application Support/AliOrderStats}"
else HOME_DIR="${AOS_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/ali-order-stats}"; fi
[ "${1:-}" = "--home" ] && { printf '%s\n' "$HOME_DIR"; exit 0; }
REPO="${AOS_REPO:-waitle/Social-Credit-Stats}"
BRANCH="${AOS_BRANCH:-main}"
MANIFEST_URL="${AOS_MANIFEST_URL:-https://raw.githubusercontent.com/$REPO/$BRANCH/aliexpress-stats/manifest.json}"
ZIP_URL="${AOS_ZIP_URL:-https://codeload.github.com/$REPO/zip/refs/heads/$BRANCH}"
EXT_DIR="$HOME_DIR/extension"
SRC="${AOS_SOURCE:-}"

mkdir -p "$HOME_DIR"
log() { printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$*" | tee -a "$HOME_DIR/update.log" >&2; }
ver_of() { sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$@" 2>/dev/null | head -1; }   # 파일 또는 표준 입력
newer() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -1)" = "$2" ]; }   # $2 > $1

CUR="$(ver_of "$EXT_DIR/manifest.json" || true)"
if [ -n "$SRC" ]; then
  [ -f "$SRC/manifest.json" ] || { log "확장 파일을 찾지 못했습니다"; exit 1; }
  NEW="$(ver_of "$SRC/manifest.json")"
else
  NEW="$(curl -fsSL --max-time 30 "$MANIFEST_URL" | ver_of || true)"
  [ -n "$NEW" ] || { log "최신 버전을 확인하지 못했습니다 ($MANIFEST_URL)"; exit 1; }
  log "설치본 ${CUR:-없음} / 원격 $NEW"
fi
if [ "${1:-}" != "--force" ] && [ -n "$CUR" ] && ! newer "$CUR" "$NEW"; then log "최신 버전 사용 중 ($CUR)"; exit 0; fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/aos-update.XXXXXX")"
trap 'rm -rf -- "$TMP"' EXIT
if [ -z "$SRC" ]; then
  curl -fsSL --max-time 120 -o "$TMP/src.zip" "$ZIP_URL"
  unzip -q "$TMP/src.zip" -d "$TMP/src" 2>/dev/null || python3 -m zipfile -e "$TMP/src.zip" "$TMP/src"
  M="$(find "$TMP/src" -maxdepth 3 -type f -path '*/aliexpress-stats/manifest.json' | head -1)"
  [ -n "$M" ] || { log "확장 파일을 찾지 못했습니다"; exit 1; }
  SRC="$(dirname "$M")"; NEW="$(ver_of "$M")"
fi

# 새 폴더를 다 만든 뒤 이름만 바꿔 교체 → 중간에 실패해도 기존 설치가 망가지지 않는다
rm -rf -- "$EXT_DIR.new" "$EXT_DIR.old"
cp -R "$SRC" "$EXT_DIR.new"
[ -d "$EXT_DIR" ] && mv "$EXT_DIR" "$EXT_DIR.old"
mv "$EXT_DIR.new" "$EXT_DIR"
rm -rf -- "$EXT_DIR.old"
log "업데이트 완료 ${CUR:-없음} → $NEW"

# 설치 스크립트 자신도 갱신 (새 파일을 만든 뒤 mv 로 바꾸므로 실행 중인 이 스크립트는 깨지지 않는다)
if [ -z "${AOS_SOURCE:-}" ]; then
  for n in update.sh uninstall.sh install.sh; do
    f="$(dirname "$SRC")/installer/unix/$n"
    [ -f "$f" ] && ! cmp -s "$f" "$HOME_DIR/$n" || continue
    cp "$f" "$HOME_DIR/$n.new" && chmod +x "$HOME_DIR/$n.new" && mv -f "$HOME_DIR/$n.new" "$HOME_DIR/$n" && log "스크립트 갱신: $n"
  done
fi
