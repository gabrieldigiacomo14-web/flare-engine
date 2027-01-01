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
 */

#ifdef __EMSCRIPTEN__

#include "CommonIncludes.h"
#include "MenuManager.h"
#include "SaveLoad.h"
#include "SDLHardwareRenderDevice.h"
#include "SDLSoundManager.h"
#include "SharedGameResources.h"
#include "SharedResources.h"
#include "Settings.h"
#include "WebHost.h"

#include <emscripten.h>

EM_JS(int, web_image_size, (const char* path), {
	var s = Module.webHost.imageSize(UTF8ToString(path));
	return s ? (s[0] << 16) | s[1] : 0;
});
EM_JS(void, web_image_request, (int id, const char* path), {
	Module.webHost.requestImage(id, UTF8ToString(path));
});
EM_JS(void, web_image_cancel, (int id), {
	Module.webHost.cancelImage(id);
});
EM_JS(void, web_image_upload, (int id), {
	var image = Module.webHost.takeImage(id);
	if (!image) return;
	GLctx.pixelStorei(0x0CF5 /*UNPACK_ALIGNMENT*/, 4);
	GLctx.texImage2D(GLctx.TEXTURE_2D, 0, GLctx.RGBA, GLctx.RGBA, GLctx.UNSIGNED_BYTE, image);
	GLctx.pixelStorei(0x0CF5, 1);
	if (image.close) image.close();
});
EM_JS(int, web_file_request, (int kind, const char* path), {
	return Module.webHost.requestFile(kind, UTF8ToString(path)) ? 1 : 0;
});
EM_JS(int, web_fonts_missing, (), {
	return Module.webHost.fontsMissing() ? 1 : 0;
});
EM_JS(void, web_text_begin, (const char* value, int max_length), {
	Module.webHost.beginText(UTF8ToString(value), max_length);
});
EM_JS(void, web_map_loaded, (const char* filename), {
	Module.webHost.mapLoaded(UTF8ToString(filename));
});
EM_JS(void, web_window_open, (int open), {
	Module.webHost.windowOpen(!!open);
});
EM_JS(void, web_commit, (), {
	Module.webHost.commit();
});
EM_JS(void, web_exited, (int restart), {
	Module.webHost.exited(!!restart);
});

namespace {
	struct PendingImage {
		SDLHardwareImage* image;
		std::vector<SDLHardwareImage*> copies;
	};
	typedef std::map<int, PendingImage> PendingImages;

	PendingImages pending_images;
	int next_image_id = 1;

	bool text_changed = false;
	bool text_finished = false;
	std::string text_value;

	PendingImages::iterator findPending(SDLHardwareImage* image) {
		PendingImages::iterator it;
		for (it = pending_images.begin(); it != pending_images.end(); ++it) {
			if (it->second.image == image)
				break;
		}
		return it;
	}

	void copyStretched(SDLHardwareImage* src, SDLHardwareImage* dest) {
		SDL_Texture* previous_target = SDL_GetRenderTarget(src->renderer);
		SDL_SetRenderTarget(src->renderer, dest->surface);
		SDL_SetTextureBlendMode(src->surface, SDL_BLENDMODE_NONE);
		SDL_RenderCopyEx(src->renderer, src->surface, NULL, NULL, 0, NULL, SDL_FLIP_NONE);
		SDL_SetTextureBlendMode(src->surface, SDL_BLENDMODE_BLEND);
		SDL_SetRenderTarget(src->renderer, previous_target);
	}
}

bool WebHost::requestImage(SDLHardwareImage* image, SDL_Renderer* renderer, const std::string& path) {
	int size = web_image_size(path.c_str());
	if (size == 0) {
		SDL_SetError("The file is not in the web package");
		return false;
	}

	// RGBA in memory order, which is what the browser uploads
	image->surface = SDL_CreateTexture(renderer, SDL_PIXELFORMAT_ABGR8888, SDL_TEXTUREACCESS_STATIC, (size >> 16) & 0xffff, size & 0xffff);
	if (!image->surface)
		return false;
	SDL_SetTextureBlendMode(image->surface, SDL_BLENDMODE_BLEND);

	int id = next_image_id++;
	pending_images[id].image = image;
	web_image_request(id, path.c_str());
	return true;
}

void WebHost::forgetImage(SDLHardwareImage* image) {
	if (pending_images.empty())
		return;

	PendingImages::iterator it = findPending(image);
	if (it != pending_images.end()) {
		web_image_cancel(it->first);
		pending_images.erase(it);
	}

	// if a stretched copy goes away early, let go of the sources that were kept for it
	std::vector<SDLHardwareImage*> sources;
	for (it = pending_images.begin(); it != pending_images.end(); ++it) {
		std::vector<SDLHardwareImage*>& copies = it->second.copies;
		size_t before = copies.size();
		copies.erase(std::remove(copies.begin(), copies.end(), image), copies.end());
		for (size_t i = copies.size(); i < before; ++i) {
			sources.push_back(it->second.image);
		}
	}
	for (size_t i = 0; i < sources.size(); ++i) {
		sources[i]->unref();
	}
}

bool WebHost::isPending(SDLHardwareImage* image) {
	return !pending_images.empty() && findPending(image) != pending_images.end();
}

void WebHost::copyWhenReady(SDLHardwareImage* src, SDLHardwareImage* dest) {
	PendingImages::iterator it = findPending(src);
	if (it == pending_images.end())
		return;

	// the copy still needs the source when it arrives, so hold on to it until then
	src->ref();
	it->second.copies.push_back(dest);
}

bool WebHost::imagesPending() {
	return !pending_images.empty();
}

bool WebHost::requestFile(int kind, const std::string& path) {
	return web_file_request(kind, path.c_str()) != 0;
}

bool WebHost::fontsMissing() {
	return web_fonts_missing() != 0;
}

void WebHost::beginText(const std::string& value, size_t max_length) {
	text_changed = text_finished = false;
	web_text_begin(value.c_str(), static_cast<int>(max_length));
}

bool WebHost::takeText(std::string& value, bool& finished) {
	finished = text_finished;
	bool changed = text_changed;
	if (changed)
		value = text_value;
	text_changed = text_finished = false;
	return changed;
}

void WebHost::mapLoaded(const std::string& filename) {
	web_map_loaded(filename.c_str());
}

void WebHost::setWindowOpen(bool open) {
	static bool is_open = false;
	if (is_open != open) {
		is_open = open;
		web_window_open(open ? 1 : 0);
	}
}

void WebHost::commitFiles() {
	web_commit();
}

void WebHost::exited(bool restart) {
	web_exited(restart ? 1 : 0);
}

extern "C" {

EMSCRIPTEN_KEEPALIVE void web_image_ready(int id) {
	PendingImages::iterator it = pending_images.find(id);
	if (it == pending_images.end())
		return;

	PendingImage pending = it->second;
	pending_images.erase(it);

	float tex_w, tex_h;
	SDL_RenderFlush(pending.image->renderer);
	if (SDL_GL_BindTexture(pending.image->surface, &tex_w, &tex_h) == 0) {
		web_image_upload(id);
		SDL_GL_UnbindTexture(pending.image->surface);
	}

	for (size_t i = 0; i < pending.copies.size(); ++i) {
		copyStretched(pending.image, pending.copies[i]);
	}
	for (size_t i = 0; i < pending.copies.size(); ++i) {
		pending.image->unref();
	}
}

EMSCRIPTEN_KEEPALIVE void web_file_ready(int kind, const char* path, int ok) {
	if (!snd)
		return;
	static_cast<SDLSoundManager*>(snd)->webFileReady(kind == WebHost::FILE_MUSIC, path, ok != 0);
}

EMSCRIPTEN_KEEPALIVE void web_pause(int paused) {
	if (paused)
		emscripten_pause_main_loop();
	else
		emscripten_resume_main_loop();
}

EMSCRIPTEN_KEEPALIVE void web_set_text(const char* value) {
	text_value = value;
	text_changed = true;
}

EMSCRIPTEN_KEEPALIVE void web_end_text() {
	text_finished = true;
}

// The page is being hidden or closed: the same thing the engine does when a phone minimizes the app.
EMSCRIPTEN_KEEPALIVE void web_save_game() {
	if (save_load && menu && pc && mapr)
		save_load->saveGame();
}

}

#endif // __EMSCRIPTEN__
