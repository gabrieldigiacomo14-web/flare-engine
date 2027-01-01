/*
Copyright © 2011-2012 kitano
Copyright © 2013-2014 Henrik Andersson
Copyright © 2013 Kurt Rinnert
Copyright © 2012-2016 Justin Jacobs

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
 * class Menu
 *
 * The base class for Menu objects
 */

#include "Menu.h"
#include "RenderDevice.h"
#include "Settings.h"
#include "SharedResources.h"
#include "SoundManager.h"
#include "Utils.h"
#include "UtilsParsing.h"
#include "WidgetButton.h"

Menu::Menu()
	: visible(false)
	, enabled(true)
	, alignment(Utils::ALIGN_TOPLEFT)
	, covered(false)
	, button_switch(NULL)
	, sfx_open(0)
	, sfx_close(0)
	, background(NULL) {
}

Menu::~Menu() {
	if (background) delete background;
	delete button_switch;
}

void Menu::setBackground(const std::string& background_image) {
	Image *graphics;

	if (background) {
		delete background;
		background = NULL;
	}

	graphics = render_device->loadImage(background_image, RenderDevice::ERROR_NORMAL);
	if (graphics) {
		background = graphics->createSprite();
		background->setClip(0, 0, window_area.w, window_area.h);
		background->setDestFromRect(window_area);
		graphics->unref();
	}
}

void Menu::setBackgroundDest(const Rect &dest) {
	if (background) background->setDestFromRect(dest);
}

void Menu::setBackgroundClip(const Rect &clip) {
	if (background) background->setClipFromRect(clip);
}

void Menu::setBackgroundColor(const Color &color) {
	if (background) {
		delete background;
		background = NULL;
	}

	// fill the background rectangle
	Image *temp = render_device->createImage(window_area.w, window_area.h);
	if (temp) {
		// translucent black background
		temp->fillWithColor(color);
		background = temp->createSprite();
		temp->unref();
	}
}

void Menu::render() {
	if (background)
		render_device->render(background);
	if (button_switch && button_switch->enabled)
		button_switch->render();
}

/**
 * Aligns the menu relative to one of these positions:
 * topleft, top, topright, left, center, right, bottomleft, bottom, bottomright
 */
void Menu::align() {
	window_area.x = window_area_base.x;
	window_area.y = window_area_base.y;

	Utils::alignToScreenEdge(alignment, &window_area);

	// what is covered is next to the screen, so it is neither seen nor touched
	if (covered)
		window_area.x -= settings->view_w * 2;

	if (button_switch)
		button_switch->setPos(window_area.x, window_area.y);

	if (background) {
		background->setClip(0, 0, window_area.w, window_area.h);
		background->setDestFromRect(window_area);
	}
}

void Menu::setWindowPos(int x, int y) {
	window_area_base.x = x;
	window_area_base.y = y;
}

/**
 * When reading menu config files, we use this to set common variables
 */
bool Menu::parseMenuKey(const std::string &key, const std::string &val) {
	// @CLASS Menu|Description of menus in menus/
	std::string value = val;

	if (key == "pos") {
		// @ATTR pos|rectangle|Menu position and dimensions
		value = value + ',';
		window_area = Parse::toRect(value);
		setWindowPos(window_area.x, window_area.y);
	}
	else if (key == "align") {
		// @ATTR align|alignment|Position relative to screen edges
		alignment = Parse::toAlignment(value);
	}
	else if (key == "soundfx_open") {
		// @ATTR soundfx_open|filename|Filename of a sound to play when opening this menu.
		sfx_open = snd->load(value, "Menu open tab");
	}
	else if (key == "soundfx_close") {
		// @ATTR soundfx_close|filename|Filename of a sound to play when closing this menu.
		sfx_close = snd->load(value, "Menu close tab");
	}
	else if (key == "background") {
		// @ATTR background|filename|Filename of the background image for this menu.
		setBackground(value);
	}
	else if (key == "enabled") {
		// @ATTR enabled|bool|Used to toggle the ability to open this menu. Only used for Character, Inventory, Powers, and Log menus.
		enabled = Parse::toBool(value);
	}
	else if (key == "tabs_column") {
		// @ATTR tabs_column|int, int, int : X, Y, Width|Places the tabs of this menu below each other, instead of in a row above their content.
		tabs_column.x = Parse::popFirstInt(value);
		tabs_column.y = Parse::popFirstInt(value);
		tabs_column.w = Parse::popFirstInt(value);
	}
	else if (key == "switch_button") {
		// @ATTR switch_button|int, int, filename : X, Y, Image file|Only for phones: Button that leads from the inventory to the vendor or stash and back. Each of them fills the screen.
		int x = Parse::popFirstInt(value);
		int y = Parse::popFirstInt(value);
		delete button_switch;
		button_switch = new WidgetButton(Parse::popFirstString(value));
		button_switch->setBasePos(x, y, Utils::ALIGN_TOPLEFT);
	}
	else {
		//not a common key
		return false;
	}

	return true;
}

TabList* Menu::getCurrentTabList() {
	if (tablist.getCurrent() != -1)
		return (&tablist);

	return NULL;
}

void Menu::defocusTabLists() {
	tablist.defocus();
}
