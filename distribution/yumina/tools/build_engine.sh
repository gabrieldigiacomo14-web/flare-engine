#!/bin/bash
# Builds flare.js + flare.wasm for the Yumina card.
# Usage: build_engine.sh [output dir] [obj dir]     Needs emcc 4.x on PATH.
set -e
cd "$(dirname "$0")/../../.."
OUT="${1:-/opt/build/out}"; OBJ="${2:-/opt/build/obj}"
OPT="${OPT:--O2}"
mkdir -p "$OUT" "$OBJ"
PORTS="-sUSE_SDL=2 -sUSE_SDL_IMAGE=2 -sUSE_SDL_TTF=2 -sUSE_SDL_MIXER=2"
IMG="-sSDL2_IMAGE_FORMATS=[]"; MIX="-sSDL2_MIXER_FORMATS=[ogg]"
# SDL 2.32.0 lists ABGR32 instead of RGBA32 among the formats its GLES2 renderer supports, which swaps red and blue in the
# textures the browser uploads for us. Correct the port before it is compiled.
CACHE="$(em-config CACHE)"; SDL_GLES2="$CACHE/ports/sdl2/SDL-release-2.32.0/src/render/opengles2/SDL_render_gles2.c"
[ -e "$SDL_GLES2" ] || embuilder build sdl2
if grep -q '^ *SDL_PIXELFORMAT_ABGR32,' "$SDL_GLES2"; then
	sed -i 's/^\( *\)SDL_PIXELFORMAT_ABGR32,/\1SDL_PIXELFORMAT_RGBA32,/' "$SDL_GLES2"
	rm -f "$CACHE"/sysroot/lib/wasm32-emscripten/libSDL2.a "$CACHE"/sysroot/lib/wasm32-emscripten/*/libSDL2.a
	embuilder build sdl2
fi

CXX="emcc -std=c++11 $OPT -Isrc $PORTS $IMG $MIX -Wno-deprecated -DNDEBUG"
export CXX OBJ
# A file is compiled again when it or anything it includes is newer than its object file.
compile() {
	o="$OBJ/$(basename "$1" .cpp).o"; d="${o%.o}.d"
	if [ -e "$o" ] && [ -e "$d" ] && [ -z "$(find $(sed 's/^[^:]*://; s/\\$//' "$d") -newer "$o" -print -quit 2>&1)" ]; then return; fi
	echo "  $1"; $CXX -MMD -MF "$d" -c "$1" -o "$o"
}
export -f compile
# the Platform*.cpp files are included by main.cpp
ls src/*.cpp | grep -v 'src/Platform' | xargs -P "${JOBS:-3}" -I{} bash -c 'compile {}'
emcc $OPT $PORTS $IMG $MIX "$OBJ"/*.o -o "$OUT/flare.js" \
	-sMODULARIZE=1 -sEXPORT_NAME=createFlare -sENVIRONMENT=web -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 \
	-sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=2GB -sSTACK_SIZE=1MB \
	-sFORCE_FILESYSTEM=1 -sEXPORTED_RUNTIME_METHODS=FS,callMain,HEAPU8 \
	-sEXPORTED_FUNCTIONS=_main,_malloc,_free -sASSERTIONS="${ASSERTIONS:-0}" -sGL_ENABLE_GET_PROC_ADDRESS=1
ls -la "$OUT"
