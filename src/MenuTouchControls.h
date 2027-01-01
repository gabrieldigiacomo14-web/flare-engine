/*
Copyright © 2018 Justin Jacobs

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

#ifndef MENU_TOUCH_CONTROLS_H
#define MENU_TOUCH_CONTROLS_H

#include "CommonIncludes.h"
#include "Menu.h"
#include "Utils.h"
#include "WidgetLabel.h"

/**
 * What a touch screen shows instead of the action bar while the hero can move: round buttons for the powers on it, and
 * buttons for the menus. Everything else on the screen is the map, where the hero goes to what is touched.
 */
class MenuTouchControls : public Menu {
private:
	struct Button {
		int slot;      // of the action bar, or -1
		int menu;      // MenuActionBar::MENU_*, MENU_OPTIONS or -1
		Point offset;  // of the center from the corner of the screen, at the normal size
		int size;      // radius of a round button, or half of the width of a square one
		Point center;
		int radius;
		int fingers;   // that hold this button
		int waiting;   // frames until a touch that could not be used yet is forgotten
		bool tapped;
	};

	struct Finger {
		long int id;
		size_t button;
	};

	void addSlot(int slot, int x, int y, int radius);
	int findButton(const Point& p);
	bool isShown(const Button& button);
	Button* getSlotButton(unsigned slot);
	Sprite* loadPicture(const std::string& filename);
	void renderPicture(Sprite* picture, const Button& button);

	std::vector<Button> buttons;
	std::vector<Finger> fingers;

	Sprite *round_button;
	Sprite *menu_button;
	Sprite *menu_icons;
	Sprite *options_icon;

	float prev_touch_scale;

	PowerID choosing_power; // for which a slot is to be chosen now
	int choosing_timer;     // frames that the chosen one is still shown
	WidgetLabel label_choose;
	WidgetLabel label_hint;

public:
	static const int MENU_OPTIONS = -2;

	MenuTouchControls();
	~MenuTouchControls();

	void logic();
	void align();
	void render();

	// used by InputState. A finger on a button belongs to it until it is lifted, and is not a mouse click.
	bool press(long int id, const Point& p);
	void move(long int id, const Point& p);
	void release(long int id);
	bool holds(long int id);

	// whether the power of this slot is to be used now. A button that is held repeats, if that makes sense for its power.
	bool isSlotWanted(unsigned slot, bool repeats);
	bool isSlotHeld(unsigned slot);
	void slotUsed(unsigned slot);

	bool takeMenuTap(int index);

	// shows nothing but the buttons for all slots, until one is chosen for this power
	void chooseSlot(PowerID power);
	bool isChoosing() {
		return choosing_power != 0;
	}
};

#endif
