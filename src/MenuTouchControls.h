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

#ifndef MENU_TOUCHCONTROLS_H
#define MENU_TOUCHCONTROLS_H

#include "CommonIncludes.h"
#include "Menu.h"
#include "Utils.h"

class MenuTouchControls : public Menu {
private:
	void alignInput(Point& center, const Point& center_base, const int radius, const int _align);
	void renderInput(const Point& center, const int radius, const Color& color);
	Sprite* loadRound(const std::string& filename, const int size);
	void renderStick();

	// the movement stick: a ring that stays in its place, and a knob in it that goes with the finger
	Sprite *stick_base;
	Sprite *stick_knob;
	int loaded_radius;   // the size the two pictures have now
	int move_radius;
	int move_deadzone;
	Point move_center;
	Point move_center_base;
	FPoint move_finger;
	int move_align;
	int move_direction;  // 0 = right, then clockwise in steps of 45 degrees, -1 = none
	bool stick_held;
	bool stick_steering; // the direction keys are set by the stick

	int main1_radius;
	Point main1_center;
	Point main1_center_base;
	int main1_align;

	int main2_radius;
	Point main2_center;
	Point main2_center_base;
	int main2_align;

	int radius_padding;

	float prev_touch_scale;
public:
	MenuTouchControls();
	~MenuTouchControls();

	void logic();
	void align();
	void render();

	bool checkAllowMain1();

	// used by InputState. A finger that grabs the stick steers until it is lifted, and is not a mouse click.
	bool grabStick(const Point& p);
	void moveStick(const Point& p);
	void releaseStick();
};

#endif
