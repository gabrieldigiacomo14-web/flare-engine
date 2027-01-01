/*
Copyright © 2027 The Flare web port contributors

This file is part of FLARE.

FLARE is free software: you can redistribute it and/or modify it under the terms
of the GNU General Public License as published by the Free Software Foundation,
either version 3 of the License, or (at your option) any later version.

FLARE is distributed in the hope that it will be useful, but WITHOUT ANY
WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
PARTICULAR PURPOSE.  See the GNU General Public License for more details.

You should have received a copy of the GNU General Public License along with
FLARE.  If not, see http://www.gnu.org/licenses/
*/

/**
 * namespace WebHost
 *
 * Talks to the JavaScript page that embeds the Emscripten build when the page provides game files on demand
 * (Module.webHost). Images, sounds and music are downloaded when the engine first asks for them:
 * - an image gets its texture at once, in its final size, and its pixels later. The main loop holds while any image
 *   is outstanding, which matches the desktop engine, where loading blocks.
 * - sounds and music start once their bytes have arrived.
 */

#ifndef WEB_HOST_H
#define WEB_HOST_H

#ifdef __EMSCRIPTEN__

#include "CommonIncludes.h"

#include <SDL.h>

class SDLHardwareImage;

namespace WebHost {
	enum {
		FILE_SOUND = 0,
		FILE_MUSIC = 1
	};

	// images
	bool requestImage(SDLHardwareImage* image, SDL_Renderer* renderer, const std::string& path);
	void forgetImage(SDLHardwareImage* image);
	bool isPending(SDLHardwareImage* image);
	void copyWhenReady(SDLHardwareImage* src, SDLHardwareImage* dest);
	bool imagesPending();

	// sounds and music. Returns true if the file has to be downloaded first.
	bool requestFile(int kind, const std::string& path);

	// Fonts are opened as ordinary files, so the page downloads the ones in use before the engine starts.
	// Returns true if the saved language or mods need others, which takes a restart (Settings::soft_reset).
	bool fontsMissing();

	// on-screen keyboard of touch devices
	void beginText(const std::string& value, size_t max_length);
	bool takeText(std::string& value, bool& finished);

	// lets the page fetch the files of neighbouring maps ahead of time
	void mapLoaded(const std::string& filename);

	// the page hides its own button while something fills the whole screen of a phone
	void setWindowOpen(bool open);

	void commitFiles();
	void exited(bool restart);
}

#else

namespace WebHost {
	inline void setWindowOpen(bool) {}
}

#endif // __EMSCRIPTEN__
#endif // WEB_HOST_H
