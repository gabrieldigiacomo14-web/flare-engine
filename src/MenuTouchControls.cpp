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

#include "Avatar.h"
#include "InputState.h"
#include "MenuActionBar.h"
#include "MenuExit.h"
#include "MenuGameOver.h"
#include "MenuManager.h"
#include "MenuNumPicker.h"
#include "MenuTouchControls.h"
#include "Platform.h"
#include "RenderDevice.h"
#include "Settings.h"
#include "SharedGameResources.h"
#include "SharedResources.h"

bool MenuTouchControls::stick_known = false;

MenuTouchControls::MenuTouchControls()
	: Menu()
	, stick_base(NULL)
	, stick_knob(NULL)
	, move_radius(0)
	, move_deadzone(0)
	, move_center()
	, move_finger()
	, rest_center(0,0)
	, move_align(Utils::ALIGN_BOTTOMLEFT)
	, move_direction(-1)
	, stick_held(false)
	, stick_moved(false)
	, stick_steering(false)
	, main1_center(0,0)
	, main1_align(Utils::ALIGN_BOTTOMRIGHT)
	, main2_center(0,0)
	, main2_align(Utils::ALIGN_BOTTOMRIGHT)
	, prev_touch_scale(settings->touch_scale)
{
	visible = true;
	align();
}

void MenuTouchControls::alignInput(Point& center, const Point& center_base, const int radius, const int _align) {
	Rect input_rect;
	input_rect.x = center_base.x - radius;
	input_rect.y = center_base.y - radius;
	input_rect.w = input_rect.h = radius;

	Utils::alignToScreenEdge(_align, &input_rect);
	center.x = input_rect.x + radius;
	center.y = input_rect.y + radius;
}

void MenuTouchControls::align() {
	move_radius = static_cast<int>(static_cast<float>(std::min(settings->view_w, settings->view_h)) / 7.f * settings->touch_scale);
	move_deadzone = move_radius / 4;
	rest_center_base.x = move_radius + move_radius / 2;
	rest_center_base.y = -(settings->view_h / 5);

	delete stick_base;
	delete stick_knob;
	stick_base = loadRound("images/menus/touch_stick.png", move_radius * 2);
	stick_knob = loadRound("images/menus/touch_knob.png", move_radius);

	main1_radius = static_cast<int>(settings->view_h / 6 * settings->touch_scale);
	main1_center_base.x = -main1_radius - static_cast<int>((settings->view_h / 4) * settings->touch_scale);
	main1_center_base.y = static_cast<int>((settings->view_h / 8) * settings->touch_scale * -1);

	main2_radius = static_cast<int>(settings->view_h / 6 * settings->touch_scale);
	main2_center_base.x = 0;
	main2_center_base.y = static_cast<int>((settings->view_h / 6) * settings->touch_scale * -1);

	radius_padding = static_cast<int>(settings->view_h / 20 * settings->touch_scale);

	alignInput(rest_center, rest_center_base, move_radius, move_align);
	alignInput(main1_center, main1_center_base, main1_radius, main1_align);
	alignInput(main2_center, main2_center_base, main2_radius, main2_align);
}

Sprite* MenuTouchControls::loadRound(const std::string& filename, const int size) {
	Image *graphics = render_device->loadImage(filename, RenderDevice::ERROR_NORMAL);
	if (!graphics)
		return NULL;

	Image *scaled = graphics->resize(size, size); // this also releases the original, if it succeeds
	if (!scaled)
		scaled = graphics;

	Sprite *sprite = scaled->createSprite();
	scaled->unref();
	return sprite;
}

bool MenuTouchControls::grabStick(const Point& p) {
	if (!settings->touchscreen || settings->mouse_move || !pc->stats.alive)
		return false;

	if (menu->menus_open || menu->pause || menu->exit->visible || menu->game_over->visible || menu->num_picker->visible)
		return false;

	// only the left half, and nothing that has its own use there
	FPoint pos(p);
	if (p.x >= settings->view_w / 2 || menu->act->isWithinSlots(p) || menu->act->isWithinMenus(p))
		return false;
	if (Utils::isWithinRadius(FPoint(main1_center), static_cast<float>(main1_radius), pos) || Utils::isWithinRadius(FPoint(main2_center), static_cast<float>(main2_radius), pos))
		return false;

	// this touch chooses the target of a power
	if (menu->act->isAiming())
		return false;

	stick_held = true;
	stick_moved = false;
	move_center = move_finger = pos;
	move_direction = -1;
	return true;
}

void MenuTouchControls::moveStick(const Point& p) {
	if (!stick_held)
		return;

	move_finger = FPoint(p);

	// the stick follows a finger that goes beyond its edge, so that turning around never needs a long way back
	float distance = Utils::calcDist(move_center, move_finger);
	if (distance > static_cast<float>(move_radius)) {
		float part = 1.f - static_cast<float>(move_radius) / distance;
		move_center.x += (move_finger.x - move_center.x) * part;
		move_center.y += (move_finger.y - move_center.y) * part;
	}

	if (distance > static_cast<float>(move_deadzone))
		stick_moved = stick_known = true;
}

bool MenuTouchControls::releaseStick() {
	bool tapped = stick_held && !stick_moved && !menu->menus_open && !menu->exit->visible;
	stick_held = false;
	return tapped;
}

void MenuTouchControls::logic() {
	if (stick_steering) {
		inpt->pressing[Input::LEFT] = inpt->pressing[Input::RIGHT] = inpt->pressing[Input::UP] = inpt->pressing[Input::DOWN] = false;
		stick_steering = false;
	}

	if (!visible || !settings->touchscreen || settings->mouse_move)
		return;

	// update scaling from settings
	if (settings->touch_scale != prev_touch_scale) {
		align();
		prev_touch_scale = settings->touch_scale;
	}

	inpt->pressing[Input::LEFT] = inpt->pressing[Input::RIGHT] = inpt->pressing[Input::UP] = inpt->pressing[Input::DOWN] = false;
	inpt->pressing[Input::MAIN2] = false;

	if (stick_held && Utils::calcDist(move_center, move_finger) > static_cast<float>(move_deadzone)) {
		// in steps of 45 degrees. A direction is kept a little beyond its edge, so that the hero does not waver there.
		float turn = atan2f(move_finger.y - move_center.y, move_finger.x - move_center.x) / static_cast<float>(M_PI) * 4.f;
		float off = fabsf(turn - static_cast<float>(move_direction));
		if (move_direction == -1 || std::min(off, 8.f - off) > 0.6f)
			move_direction = (static_cast<int>(floorf(turn + 0.5f)) + 8) % 8;

		inpt->pressing[Input::RIGHT] = (move_direction == 7 || move_direction <= 1);
		inpt->pressing[Input::DOWN] = (move_direction >= 1 && move_direction <= 3);
		inpt->pressing[Input::LEFT] = (move_direction >= 3 && move_direction <= 5);
		inpt->pressing[Input::UP] = (move_direction >= 5);
		stick_steering = true;
	}
	else {
		move_direction = -1;
	}

	FPoint m2_center(static_cast<float>(main2_center.x), static_cast<float>(main2_center.y));
	FPoint mouse(static_cast<float>(inpt->mouse.x), static_cast<float>(inpt->mouse.y));

	// checking for MAIN1 is redundant, as the touch event itself triggers that

	if (inpt->pressing[Input::MAIN1] && Utils::isWithinRadius(m2_center, static_cast<float>(main2_radius), mouse)) {
		inpt->pressing[Input::MAIN2] = true;
	}
}

bool MenuTouchControls::checkAllowMain1() {
	if (!visible || !settings->touchscreen || settings->mouse_move)
		return false;

	FPoint m1_center(static_cast<float>(main1_center.x), static_cast<float>(main1_center.y));
	FPoint mouse(static_cast<float>(inpt->mouse.x), static_cast<float>(inpt->mouse.y));

	return Utils::isWithinRadius(m1_center, static_cast<float>(main1_radius), mouse);
}

void MenuTouchControls::renderInput(const Point& center, const int radius, const Color& color) {
	render_device->drawEllipse(center.x - radius, center.y - radius, center.x + radius, center.y + radius, color, 15);
}

void MenuTouchControls::renderStick(const FPoint& center, const FPoint& knob, uint8_t alpha) {
	if (!stick_base || !stick_knob)
		return;

	stick_base->alpha_mod = stick_knob->alpha_mod = alpha;
	stick_base->setDest(static_cast<int>(center.x) - move_radius, static_cast<int>(center.y) - move_radius);
	stick_knob->setDest(static_cast<int>(knob.x) - move_radius / 2, static_cast<int>(knob.y) - move_radius / 2);
	render_device->render(stick_base);
	render_device->render(stick_knob);
}

void MenuTouchControls::render() {
	if (!visible || !settings->touchscreen || settings->mouse_move)
		return;

	Color color_normal(255,255,255,255);

	if (stick_held)
		renderStick(move_center, move_finger, 255);
	else if (!stick_known)
		renderStick(FPoint(rest_center), FPoint(rest_center), 110);

	renderInput(main1_center, main1_radius - radius_padding, color_normal);
	renderInput(main2_center, main2_radius - radius_padding, color_normal);
}

MenuTouchControls::~MenuTouchControls() {
	delete stick_base;
	delete stick_knob;
}

