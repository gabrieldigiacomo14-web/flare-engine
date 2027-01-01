/*
Copyright © 2014 Henrik Andersson
Copyright © 2014-2016 Justin Jacobs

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

#include "EngineSettings.h"
#include "InputState.h"
#include "ModManager.h"
#include "RenderDevice.h"
#include "Settings.h"
#include "SharedGameResources.h"
#include "SharedResources.h"
#include "UtilsMath.h"

#include <assert.h>
#include <stdio.h>

namespace {
	// all in the pixels that web pages and phones count in, which are equally big on all of them
	const int PHONE_MAX_SIZE = 600;         // the shorter side of bigger touch screens has room for the normal menus
	const float FINGER_SIZE = 44.f;
	const float PHONE_WORLD_SCALE = 0.4625f; // of one pixel of the map

	// in pixels of the view
	const int PHONE_MIN_VIEW_W = 960;
	const int PHONE_MIN_VIEW_H = 540;
}

/*
 * Image
 */
Image::Image(RenderDevice *_device)
	: device(_device)
	, ref_counter(1) {
}

Image::~Image() {
	// remove this image from the cache
	device->freeImage(this);
}

void Image::ref() {
	++ref_counter;
}

void Image::unref() {
	--ref_counter;
	if (ref_counter == 0)
		delete this;
}

uint32_t Image::getRefCount() const {
	return ref_counter;
}

int Image::getWidth() const {
	return 0;
}

int Image::getHeight() const {
	return 0;
}

Sprite *Image::createSprite() {
	Sprite *sprite;
	sprite = new Sprite(this);
	sprite->setClip(0, 0, this->getWidth(), this->getHeight());
	return sprite;
}

void Image::beginPixelBatch() {
}

void Image::beginPixelBatch(Rect& bounds) {
	if (bounds.x) {} // suppress unused paramater warning
}

void Image::endPixelBatch() {
}


/*
 * Sprite
 */
Sprite::Sprite(Image *_image)
	: local_frame(Rect())
	, color_mod(255, 255, 255)
	, alpha_mod(255)
	, image(_image)
	, src(Rect())
	, offset()
	, dest() {
	image->ref();
}

Sprite::~Sprite() {
	image->unref();
}

void Sprite::setOffset(const Point& _offset) {
	offset = _offset;
}

const Point& Sprite::getOffset() {
	return offset;
}

void Sprite::setClipFromRect(const Rect& clip) {
	src = clip;

	// don't exceed the dimensions of the image
	const int target_w = getGraphicsWidth();
	const int target_h = getGraphicsHeight();
	if (src.x + src.w > target_w)
		src.w = target_w - src.x;
	if (src.y + src.h > target_h)
		src.h = target_h - src.y;
}

void Sprite::setClip(const int x, const int y, const int w, const int h) {
	setClipFromRect(Rect(x, y, w, h));
}

const Rect& Sprite::getClip() {
	return src;
}
void Sprite::setDestFromRect(const Rect& _dest) {
	dest.x = _dest.x;
	dest.y = _dest.y;
}

void Sprite::setDestFromPoint(const Point& _dest) {
	dest.x = _dest.x;
	dest.y = _dest.y;
}

void Sprite::setDest(int x, int y) {
	dest.x = x;
	dest.y = y;
}

const Point& Sprite::getDest() {
	return dest;
}

int Sprite::getGraphicsWidth() {
	return image->getWidth();
}

int Sprite::getGraphicsHeight() {
	return image->getHeight();
}

Image * Sprite::getGraphics() {
	return image;
}


/*
 * RenderDevice
 */

const unsigned char RenderDevice::BITS_PER_PIXEL = 32;

RenderDevice::RenderDevice()
	: fullscreen(false)
	, hwsurface(false)
	, vsync(false)
	, texture_filter(false)
	, ignore_texture_filter(false)
	, min_screen(640, 480)
	, destructive_fullscreen(false)
	, is_initialized(false)
	, reload_graphics(false)
	, ddpi(0)
	, draw_scale(1.f)
{
}

RenderDevice::~RenderDevice() {
	Utils::logInfo("Cleaning up: RenderDevice");
}

int RenderDevice::createContext() {
	int status = createContextInternal();

	if (status == -1) {
		Utils::logError("RenderDevice: createContext() failed, trying previous settings.");
		// try previous setting first
		settings->fullscreen = fullscreen;
		settings->hwsurface = hwsurface;
		settings->vsync = vsync;
		settings->texture_filter = texture_filter;

		status = createContextInternal();
	}

	if (status == -1) {
		Utils::logError("RenderDevice: createContext() failed, disabling all options.");
		// last resort, try turning everything off
		settings->fullscreen = false;
		settings->hwsurface = false;
		settings->vsync = false;
		settings->texture_filter = false;

		status = createContextInternal();
	}

	if (status == -1) {
		// all attempts have failed, abort!
		createContextError();
		Utils::Exit(1);
	}

	return status;
}

void RenderDevice::destroyContext() {
	if (!cache.empty()) {
		IMAGE_CACHE_CONTAINER_ITER it;
		Utils::logError("RenderDevice: Image cache still holding these images:");
		it = cache.begin();
		while (it != cache.end()) {
			Utils::logError("%s %d", it->first.c_str(), it->second->getRefCount());
			++it;
		}
	}
	assert(cache.empty());
}

Image * RenderDevice::cacheLookup(const std::string &filename) {
	IMAGE_CACHE_CONTAINER_ITER it;
	it = cache.find(filename);
	if (it != cache.end()) {
		it->second->ref();
		return it->second;
	}
	return NULL;
}

void RenderDevice::cacheStore(const std::string &filename, Image *image) {
	if (image == NULL) return;
	cache[filename] = image;
}

void RenderDevice::cacheRemove(Image *image) {
	IMAGE_CACHE_CONTAINER_ITER it = cache.begin();
	while (it != cache.end()) {
		if (it->second == image)
			break;
		++it;
	}

	if (it != cache.end()) {
		cache.erase(it);
	}
}

void RenderDevice::cacheRemoveAll() {
	IMAGE_CACHE_CONTAINER_ITER it = cache.begin();

	while (it != cache.end()) {
		cacheRemove(it->second);
		it = cache.begin();
	}
}

bool RenderDevice::localToGlobal(Sprite *r) {
	m_clip = r->getClip();

	int left = r->getDest().x - r->getOffset().x;
	int right = left + m_clip.w;
	int up = r->getDest().y - r->getOffset().y;
	int down = up + m_clip.h;

	// Check whether we need to render.
	// If so, compute the correct clipping.
	if (r->local_frame.w) {
		if (left > r->local_frame.w) {
			return false;
		}
		if (right < 0) {
			return false;
		}
		if (left < 0) {
			m_clip.x = m_clip.x - left;
			left = 0;
		};
		right = (right < r->local_frame.w ? right : r->local_frame.w);
		m_clip.w = right - left;
	}
	if (r->local_frame.h) {
		if (up > r->local_frame.h) {
			return false;
		}
		if (down < 0) {
			return false;
		}
		if (up < 0) {
			m_clip.y = m_clip.y - up;
			up = 0;
		};
		down = (down < r->local_frame.h ? down : r->local_frame.h);
		m_clip.h = down - up;
	}

	m_dest.x = left + r->local_frame.x;
	m_dest.y = up + r->local_frame.y;

	return true;
}

bool RenderDevice::reloadGraphics() {
	if (reload_graphics) {
		reload_graphics = false;
		return true;
	}

	return false;
}

void RenderDevice::freeImage(Image *image) {
	if (!image) return;

	cacheRemove(image);
}

void RenderDevice::windowResizeInternal() {
	unsigned short old_view_w = settings->view_w;
	unsigned short old_view_h = settings->view_h;
	unsigned short old_screen_w = settings->screen_w;
	unsigned short old_screen_h = settings->screen_h;

	getWindowSize(&settings->screen_w, &settings->screen_h);

	unsigned short temp_screen_h;
	if (settings->dpi_scaling && ddpi > 0 && eset->resolutions.virtual_dpi > 0) {
		temp_screen_h = static_cast<unsigned short>(static_cast<float>(settings->screen_h) * (eset->resolutions.virtual_dpi / ddpi));
	}
	else {
		temp_screen_h = settings->screen_h;
	}
	settings->view_h = temp_screen_h;

	// scale virtual height when outside of VIRTUAL_HEIGHTS range
	unsigned short min_render_size = settings->min_render_size;
	unsigned short max_render_size = settings->max_render_size;

	if (max_render_size == 0 && !eset->resolutions.virtual_heights.empty())
		max_render_size = eset->resolutions.virtual_heights.back();

	if (min_render_size > 0 && min_render_size > settings->view_h)
		settings->view_h = min_render_size;

	if (!eset->resolutions.virtual_heights.empty()) {
		if (min_render_size < eset->resolutions.virtual_heights.front() && temp_screen_h < eset->resolutions.virtual_heights.front())
			settings->view_h = eset->resolutions.virtual_heights.front();
		else if (temp_screen_h >= max_render_size)
			settings->view_h = max_render_size;
	}

	settings->view_h_half = settings->view_h / 2;

	settings->view_scaling = static_cast<float>(settings->view_h) / static_cast<float>(settings->screen_h);
	settings->view_w = static_cast<unsigned short>(static_cast<float>(settings->screen_w) * settings->view_scaling);

	// letterbox if too tall
	short unsigned min_screen_w = std::max(eset->resolutions.min_screen_w, eset->resolutions.config_frame_w);
	if (settings->view_w < min_screen_w) {
		settings->view_w = min_screen_w;
		settings->view_scaling = static_cast<float>(settings->view_w) / static_cast<float>(settings->screen_w);
	}

	// Which devices are phones does not change while a game is running. Its menus were made for one or the other.
	if (!menu) {
		int short_side = std::min(settings->screen_w, settings->screen_h);
		settings->phone_layout = (settings->touchscreen && short_side < PHONE_MAX_SIZE);
	}

	eset->resolutions.frame_w = eset->resolutions.config_frame_w;
	eset->resolutions.frame_h = eset->resolutions.config_frame_h;

	if (settings->phone_layout && settings->phone_view) {
		eset->resolutions.frame_w = PHONE_MIN_VIEW_W;
		eset->resolutions.frame_h = PHONE_MIN_VIEW_H;

		// Icons, and with them most buttons, get the size of a fingertip. The result is as high as the menus for phones need it, at least.
		float view_h = static_cast<float>(settings->screen_h) * static_cast<float>(eset->resolutions.icon_size) / FINGER_SIZE;
		settings->view_h = static_cast<unsigned short>(std::min(std::max(view_h, static_cast<float>(std::max(static_cast<int>(PHONE_MIN_VIEW_H), phone_min_size.y))), static_cast<float>(PHONE_MIN_VIEW_W)));
		settings->view_h_half = settings->view_h / 2;
		settings->view_scaling = static_cast<float>(settings->view_h) / static_cast<float>(settings->screen_h);
		settings->view_w = static_cast<unsigned short>(static_cast<float>(settings->screen_w) * settings->view_scaling);
		const int min_view_w = std::max(static_cast<int>(PHONE_MIN_VIEW_W), phone_min_size.x);
		if (settings->view_w < min_view_w) {
			settings->view_w = static_cast<unsigned short>(min_view_w);
			settings->view_scaling = static_cast<float>(settings->view_w) / static_cast<float>(settings->screen_w);
		}
	}

	settings->view_w_half = settings->view_w/2;

	// The map has its own scale on phones. The hero always looks equally big there, unless too little of the surroundings would be left.
	settings->world_w = settings->view_w;
	settings->world_h = settings->view_h;
	if (settings->phone_layout) {
		float shown_h = static_cast<float>(settings->view_h) / settings->view_scaling;
		settings->world_h = static_cast<unsigned short>(std::min(std::max(shown_h / PHONE_WORLD_SCALE, 760.f), 960.f));
		settings->world_w = static_cast<unsigned short>(static_cast<float>(settings->view_w) * static_cast<float>(settings->world_h) / static_cast<float>(settings->view_h));
	}
	settings->world_w_half = settings->world_w / 2;
	settings->world_h_half = settings->world_h / 2;

	if (settings->view_w != old_view_w || settings->view_h != old_view_h) {
		Utils::logInfo("RenderDevice: Internal render size is %dx%d", settings->view_w, settings->view_h);
	}
	if (settings->screen_w != old_screen_w || settings->screen_h != old_screen_h) {
		Utils::logInfo("RenderDevice: Window size changed to %dx%d", settings->screen_w, settings->screen_h);
	}
}

float RenderDevice::getDensity() const {
	return 1.f;
}

void RenderDevice::beginWorld() {
}

void RenderDevice::endWorld() {
}

void RenderDevice::setDrawScale(float scale, const Point& from, const Point& to) {
	draw_scale = scale;
	draw_from = from;
	draw_to = to;
}

void RenderDevice::renderScaled(Sprite* sprite, const Rect& dest) {
	sprite->setClip(0, 0, sprite->getGraphicsWidth(), sprite->getGraphicsHeight());
	sprite->setDest(dest.x, dest.y);
	setDrawScale(static_cast<float>(dest.w) / static_cast<float>(sprite->getGraphicsWidth()), Point(dest.x, dest.y), Point(dest.x, dest.y));
	render(sprite);
	setDrawScale(1.f, Point(), Point());
}

/**
 * Chooses how much there is room for on the screen of a phone.
 *
 * @param enable False for a screen that has no version for phones. It gets as much room as on a computer.
 * @param min_size If something larger than the usual windows has to fit
 */
void RenderDevice::setPhoneView(bool enable, const Point& min_size) {
	if (settings->phone_view == enable && phone_min_size.x == min_size.x && phone_min_size.y == min_size.y)
		return;

	settings->phone_view = enable;
	phone_min_size = min_size;
	if (!settings->phone_layout)
		return;

	float old_view_scaling = settings->view_scaling;
	windowResize();
	inpt->mouse.x = static_cast<int>(static_cast<float>(inpt->mouse.x) * settings->view_scaling / old_view_scaling);
	inpt->mouse.y = static_cast<int>(static_cast<float>(inpt->mouse.y) * settings->view_scaling / old_view_scaling);
}

void RenderDevice::setBackgroundColor(Color color) {
	// print out the color to avoid unused variable compiler warning
	Utils::logInfo("RenderDevice: Trying to set background color to (%d,%d,%d,%d).", color.r, color.g, color.b, color.a);
	Utils::logError("RenderDevice: Renderer does not support setting background color!");
}

void RenderDevice::setFullscreen(bool enable_fullscreen) {
	Utils::logInfo("RenderDevice: Trying to set fullscreen=%d, without recreating the rendering context, but setFullscreen() is not implemented for this renderer.", enable_fullscreen);
}

void RenderDevice::drawRectangleCorners(int csize, const Point& p0, const Point& p1, const Color& color) {
	// if corner size if "blank", draw a standard rectangle
	if (csize <= 0) {
		drawRectangle(p0, p1, color);
		return;
	}

	// top left
	drawLine(p0.x, p0.y, p0.x + csize, p0.y, color);
	drawLine(p0.x, p0.y, p0.x, p0.y + csize, color);

	// top right
	drawLine(p1.x - csize, p0.y, p1.x, p0.y, color);
	drawLine(p1.x, p0.y, p1.x, p0.y + csize, color);

	// bottom left
	drawLine(p0.x, p1.y, p0.x + csize, p1.y, color);
	drawLine(p0.x, p1.y - csize, p0.x, p1.y, color);

	// bottom right
	drawLine(p1.x - csize, p1.y, p1.x+1, p1.y, color);
	drawLine(p1.x, p1.y - csize, p1.x, p1.y, color);
}

void RenderDevice::drawEllipse(int x0, int y0, int x1, int y1, const Color& color, float step) {
	float rx = static_cast<float>(x1 - x0) / 2.f;
	float ry = static_cast<float>(y1 - y0) / 2.f;
	float cx = static_cast<float>(x1 + x0) / 2.f;
	float cy = static_cast<float>(y1 + y0) / 2.f;

	float rad = (step/180) * static_cast<float>(M_PI);

	float lastx = 0;
	float lasty = 0;

	for (float i = 0; i < M_PI*2; i+=rad) {
		float curx = cx + cosf(i) * rx;
		float cury = cy + sinf(i) * ry;

		if (i > 0)
			drawLine(static_cast<int>(lastx), static_cast<int>(lasty), static_cast<int>(curx), static_cast<int>(cury), color);

		lastx = curx;
		lasty = cury;
	}
}

unsigned short RenderDevice::getRefreshRate() {
	Utils::logInfo("RenderDevice: getRefreshRate() not implemented");
	return 0;
}

void RenderDevice::pushQueuedImage(const std::string& filename, int error_type) {
	if (!settings->enable_threaded_image_load)
		return;

	Image* cache_test = cacheLookup(filename);
	if (cache_test) {
		// image already in cache. We need to decrease the ref count because the lookup would have increased it
		cache_test->unref();
		return;
	}

	for (size_t i = 0; i < image_queue.size(); ++i) {
		if (image_queue[i].filename == filename) {
			// image already in queue
			return;
		}
	}

	QueuedImage queued_image;
	queued_image.filename = filename;
	queued_image.loc_filename = mods->locate(filename);
	queued_image.error_type = error_type;

	image_queue.push_back(queued_image);
}

void RenderDevice::cleanupQueuedImages() {
	for (size_t i = 0; i < image_queue_cleanup.size(); ++i) {
		image_queue_cleanup[i]->unref();
	}
	image_queue_cleanup.clear();
}
