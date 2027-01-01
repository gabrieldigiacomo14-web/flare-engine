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

#include "EngineSettings.h"
#include "InputState.h"
#include "Avatar.h"
#include "EngineSettings.h"
#include "FontEngine.h"
#include "MenuActionBar.h"
#include "MenuManager.h"
#include "MenuTouchControls.h"
#include "MessageEngine.h"
#include "PowerManager.h"
#include "RenderDevice.h"
#include "Settings.h"
#include "SharedGameResources.h"
#include "SharedResources.h"
#include "SoundManager.h"
#include "WidgetSlot.h"

MenuTouchControls::MenuTouchControls()
	: Menu()
	, round_button(loadPicture("images/menus/touch_button.png"))
	, menu_button(loadPicture("images/menus/touch_menu.png"))
	, menu_icons(loadPicture("images/menus/actionbar_trim.png"))
	, options_icon(loadPicture("images/menus/touch_options.png"))
	, prev_touch_scale(settings->touch_scale)
	, choosing_power(0)
	, choosing_timer(0)
{
	visible = false;

	// A thumb at the lower right corner reaches the main attack first, then the other attack and the two potions of a new hero.
	// Further powers go around these. Their places do not depend on which of the slots are filled.
	addSlot(MenuActionBar::SLOT_MAIN1, -92, -92, 68);
	addSlot(MenuActionBar::SLOT_MAIN2, -214, -62, 46);
	addSlot(0, -190, -160, 39);
	addSlot(1, -106, -216, 39);
	addSlot(2, -306, -48, 37);
	addSlot(3, -296, -134, 37);
	addSlot(4, -256, -212, 37);
	addSlot(5, -192, -274, 37);
	addSlot(6, -110, -304, 37);
	addSlot(7, -390, -48, 37);
	addSlot(8, -382, -134, 37);
	addSlot(9, -344, -216, 37);

	sfx_open = snd->load(eset->widgets.sound_activate, "Touch controls");

	label_choose.setFont("font_captions");
	label_choose.setColor(font->getColor(FontEngine::COLOR_MENU_NORMAL));
	label_hint.setColor(font->getColor(FontEngine::COLOR_MENU_NORMAL));

	const int menu_count = static_cast<int>(MenuActionBar::MENU_COUNT);
	for (int i = 0; i <= menu_count; ++i) {
		Button button = Button();
		button.slot = -1;
		button.menu = (i == menu_count) ? MENU_OPTIONS : i;
		button.offset.x = 48 + i * 76;
		button.offset.y = -48;
		button.size = 36;
		buttons.push_back(button);
	}

	align();
}

void MenuTouchControls::addSlot(int slot, int x, int y, int radius) {
	Button button = Button();
	button.slot = slot;
	button.menu = -1;
	button.offset.x = x;
	button.offset.y = y;
	button.size = radius;
	buttons.push_back(button);
}

Sprite* MenuTouchControls::loadPicture(const std::string& filename) {
	Image *graphics = render_device->loadImage(filename, RenderDevice::ERROR_NORMAL);
	if (!graphics)
		return NULL;

	Sprite *sprite = graphics->createSprite();
	graphics->unref();
	return sprite;
}

// The web build repeats a frame that loads something, and with it this function. So nothing can be loaded here.
void MenuTouchControls::align() {
	float scale = settings->touch_scale * static_cast<float>(eset->resolutions.icon_size) / 64.f;

	for (size_t i = 0; i < buttons.size(); ++i) {
		Button& button = buttons[i];
		button.center.x = static_cast<int>(static_cast<float>(button.offset.x) * scale) + (button.offset.x < 0 ? settings->view_w : 0);
		button.center.y = static_cast<int>(static_cast<float>(button.offset.y) * scale) + settings->view_h;
		button.radius = static_cast<int>(static_cast<float>(button.size) * scale);
	}

	label_choose.setPos(eset->resolutions.icon_size / 2, eset->resolutions.icon_size / 2);
	label_hint.setPos(eset->resolutions.icon_size / 2, eset->resolutions.icon_size / 2 + 56);
}

bool MenuTouchControls::isShown(const Button& button) {
	if (choosing_power != 0)
		return button.slot != -1 && static_cast<unsigned>(button.slot) < menu->act->slots_count && menu->act->slots[button.slot];

	if (button.menu == MENU_OPTIONS)
		return true;
	if (button.menu != -1)
		return menu->act->menus[button.menu]->enabled;

	unsigned slot = static_cast<unsigned>(button.slot);
	return slot < menu->act->slots_count && menu->act->slots[slot] && menu->act->hotkeys[slot] != 0;
}

/**
 * The button at this position. Round ones also count a little beyond their edge, as fingers are not precise.
 */
int MenuTouchControls::findButton(const Point& p) {
	int found = -1;
	float best = 0;

	for (size_t i = 0; i < buttons.size(); ++i) {
		const Button& button = buttons[i];
		if (!isShown(button))
			continue;

		float beyond;
		if (button.menu != -1)
			beyond = static_cast<float>(std::max(abs(p.x - button.center.x), abs(p.y - button.center.y)) - button.radius);
		else
			beyond = Utils::calcDist(FPoint(p), FPoint(button.center)) - static_cast<float>(button.radius);

		if (beyond <= 6.f && (found == -1 || beyond < best)) {
			found = static_cast<int>(i);
			best = beyond;
		}
	}

	return found;
}

void MenuTouchControls::chooseSlot(PowerID power) {
	if (!powers->isValid(power))
		return;

	choosing_power = power;
	choosing_timer = 0;

	label_choose.setText(msg->getv("Choose a button for %s", powers->powers[power]->name.c_str()));
	label_hint.setText("");
	for (unsigned i = 0; i < menu->act->slots_count; ++i) {
		if (menu->act->hotkeys[i] == power)
			label_hint.setText(msg->get("Tap the one that has it to take it off."));
	}
}

bool MenuTouchControls::press(long int id, const Point& p) {
	if (choosing_power != 0) {
		// a touch next to the buttons ends this as well
		int chosen = (choosing_timer == 0) ? findButton(p) : -1;
		if (chosen != -1 && menu->act->assign(static_cast<unsigned>(buttons[chosen].slot), choosing_power)) {
			snd->play(sfx_open, snd->DEFAULT_CHANNEL, snd->NO_POS, !snd->LOOP);
			choosing_timer = settings->max_frames_per_sec * 2 / 3;
			label_hint.setText("");
		}
		else if (chosen == -1) {
			choosing_power = 0;
		}

		// this finger does nothing else
		Finger finger;
		finger.id = id;
		finger.button = 0;
		fingers.push_back(finger);
		return true;
	}

	if (!visible || !settings->touchscreen)
		return false;

	int index = findButton(p);
	if (index == -1)
		return false;

	Finger finger;
	finger.id = id;
	finger.button = static_cast<size_t>(index);
	fingers.push_back(finger);

	buttons[index].fingers++;
	if (buttons[index].slot != -1)
		buttons[index].waiting = settings->max_frames_per_sec / 2;

	return true;
}

void MenuTouchControls::move(long int id, const Point& p) {
	// a menu does not open if the finger leaves its button
	for (size_t i = 0; i < fingers.size(); ++i) {
		if (fingers[i].id == id && buttons[fingers[i].button].menu != -1 && findButton(p) != static_cast<int>(fingers[i].button)) {
			buttons[fingers[i].button].fingers = 0;
		}
	}
}

void MenuTouchControls::release(long int id) {
	for (size_t i = 0; i < fingers.size(); ++i) {
		if (fingers[i].id != id)
			continue;

		Button& button = buttons[fingers[i].button];
		if (button.fingers > 0) {
			button.fingers--;
			if (button.menu != -1 && visible)
				button.tapped = true;
		}
		fingers.erase(fingers.begin() + i);
		return;
	}
}

bool MenuTouchControls::holds(long int id) {
	for (size_t i = 0; i < fingers.size(); ++i) {
		if (fingers[i].id == id)
			return true;
	}
	return false;
}

MenuTouchControls::Button* MenuTouchControls::getSlotButton(unsigned slot) {
	for (size_t i = 0; i < buttons.size(); ++i) {
		if (buttons[i].slot == static_cast<int>(slot))
			return &buttons[i];
	}
	return NULL;
}

bool MenuTouchControls::isSlotHeld(unsigned slot) {
	Button* button = getSlotButton(slot);
	return visible && button && button->fingers > 0;
}

bool MenuTouchControls::isSlotWanted(unsigned slot, bool repeats) {
	Button* button = getSlotButton(slot);
	return visible && button && (button->waiting > 0 || (repeats && button->fingers > 0));
}

void MenuTouchControls::slotUsed(unsigned slot) {
	Button* button = getSlotButton(slot);
	if (button)
		button->waiting = 0;
}

bool MenuTouchControls::takeMenuTap(int index) {
	for (size_t i = 0; i < buttons.size(); ++i) {
		if (buttons[i].menu == index && buttons[i].tapped) {
			buttons[i].tapped = false;
			return true;
		}
	}
	return false;
}

void MenuTouchControls::logic() {
	// update scaling from settings
	if (settings->touch_scale != prev_touch_scale) {
		align();
		prev_touch_scale = settings->touch_scale;
	}

	if (choosing_timer > 0) {
		choosing_timer--;
		if (choosing_timer == 0)
			choosing_power = 0;
	}

	for (size_t i = 0; i < buttons.size(); ++i) {
		if (!visible)
			buttons[i].fingers = buttons[i].waiting = 0;
		else if (buttons[i].waiting > 0)
			buttons[i].waiting--;

		buttons[i].tapped = buttons[i].tapped && visible;
	}
}

void MenuTouchControls::renderPicture(Sprite* picture, const Button& button) {
	if (!picture)
		return;

	int size = picture->getGraphicsWidth();
	if (button.fingers > 0)
		picture->color_mod = Color(255, 255, 255);
	else
		picture->color_mod = Color(208, 208, 208);
	picture->setDest(0, 0);
	render_device->setDrawScale(static_cast<float>(button.radius * 2) / static_cast<float>(size), Point(size / 2, size / 2), button.center);
	render_device->render(picture);
}

void MenuTouchControls::render() {
	const bool choosing = (choosing_power != 0);
	if (!choosing && (!visible || !settings->touchscreen || !settings->show_hud))
		return;

	const int icon_size = eset->resolutions.icon_size;

	for (size_t i = 0; i < buttons.size(); ++i) {
		const Button& button = buttons[i];
		if (!isShown(button))
			continue;

		if (button.menu == MENU_OPTIONS) {
			renderPicture(menu_button, button);
			renderPicture(options_icon, button);
			continue;
		}

		WidgetSlot *slot = (button.menu != -1) ? menu->act->menus[button.menu] : menu->act->slots[button.slot];
		Point slot_center(slot->pos.x + icon_size / 2, slot->pos.y + icon_size / 2);

		if (button.menu != -1) {
			renderPicture(menu_button, button);

			// the pictures of these buttons are part of the action bar
			render_device->setDrawScale(static_cast<float>(button.radius * 2 - 8) / static_cast<float>(icon_size), slot_center, button.center);
			if (menu_icons) {
				menu_icons->setClip(slot->pos_base.x, slot->pos_base.y, icon_size, icon_size);
				menu_icons->setDest(slot->pos.x, slot->pos.y);
				render_device->render(menu_icons);
			}
			slot->highlight = menu->act->requires_attention[button.menu];
		}
		else {
			renderPicture(round_button, button);
			render_device->setDrawScale(static_cast<float>(button.radius) * 1.14f / static_cast<float>(icon_size), slot_center, button.center);
			slot->show_disabled_overlay = !choosing;
			slot->highlight = choosing ? (menu->act->hotkeys[button.slot] == choosing_power) : (menu->act->twostep_slot == button.slot); // the next touch chooses the place for this power
		}
		slot->show_amount = false;
		slot->render();
		slot->show_amount = true;

		// how many potions are left, large enough to read and not hidden by the shade of a button that can not be used now
		if (button.slot != -1) {
			const Rect* amount = slot->getAmountBounds();
			const float radius = static_cast<float>(button.radius);
			render_device->setDrawScale(1.3f, Point(amount->x + amount->w / 2, amount->y + amount->h / 2), Point(button.center.x + static_cast<int>(radius * 0.62f), button.center.y + static_cast<int>(radius * 0.62f)));
			slot->renderAmount();
		}
	}

	render_device->setDrawScale(1.f, Point(), Point());

	if (choosing) {
		label_choose.render();
		label_hint.render();
	}
}

MenuTouchControls::~MenuTouchControls() {
	snd->unload(sfx_open);
	delete round_button;
	delete menu_button;
	delete menu_icons;
	delete options_icon;
}
