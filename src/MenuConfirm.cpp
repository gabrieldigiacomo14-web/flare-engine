/*
Copyright © 2011-2012 Clint Bellanger
Copyright © 2012 Igor Paliychuk
Copyright © 2013 Kurt Rinnert
Copyright © 2014 Henrik Andersson
Copyright © 2012-2015 Justin Jacobs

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

#include "FileParser.h"
#include "FontEngine.h"
#include "InputState.h"
#include "MenuConfirm.h"
#include "Settings.h"
#include "SharedResources.h"
#include "UtilsParsing.h"
#include "WidgetButton.h"
#include "WidgetHorizontalList.h"

#include <string>

const std::string MenuConfirm::DEFAULT_FILE = "menus/confirm.txt";
const std::string MenuConfirm::ACTION_PICKER_FILE = "menus/action_picker.txt";

/**
 * Mods may have a separate file for the actions of items and powers, which otherwise look like the other questions.
 */
MenuConfirm::MenuConfirm(const std::string& filename)
	: Menu()
	, button_close(new WidgetButton(WidgetButton::CLOSE_FILE))
	, action_list(new WidgetHorizontalList())
	, show_disabled(false)
	, clicked_confirm(false)
	, clicked_cancel(false)
{
	label.setColor(font->getColor(FontEngine::COLOR_MENU_NORMAL));

	action_list->has_action = true;
	action_list->refresh();

	// Load config settings
	FileParser infile;
	// @CLASS MenuConfirm|Description of menus/confirm.txt
	if ((filename != DEFAULT_FILE && infile.open(filename, FileParser::MOD_FILE, FileParser::ERROR_NONE)) || infile.open(DEFAULT_FILE, FileParser::MOD_FILE, FileParser::ERROR_NORMAL)) {
		while(infile.next()) {
			if (parseMenuKey(infile.key, infile.val)) {
				// default positions based on window_area
				if (infile.key == "pos") {
					int border_size = 6;

					button_close->setBasePos(window_area.w, 0, Utils::ALIGN_TOPLEFT);
					action_list->setBasePos(window_area.w/2 - action_list->pos.w/2, window_area.h - action_list->pos.h - border_size, Utils::ALIGN_TOPLEFT);

					LabelInfo label_info;
					label_info.x = window_area.w/2;
					label_info.y = border_size;
					label_info.justify = FontEngine::JUSTIFY_CENTER;
					label.setFromLabelInfo(label_info);
				}
				continue;
			}

			if (infile.key == "close") {
				// @ATTR close|point|Position of the close button.
				Point pos = Parse::toPoint(infile.val);
				button_close->setBasePos(pos.x, pos.y, Utils::ALIGN_TOPLEFT);
			}
			else if (infile.key == "label_title") {
				// @ATTR label_title|label|Position of the title text.
				label.setFromLabelInfo(Parse::popLabelInfo(infile.val));
			}
			else if (infile.key == "action_list") {
				// @ATTR action_list|point|Position of the action selector widget.
				Point pos = Parse::toPoint(infile.val);
				action_list->setBasePos(pos.x, pos.y, Utils::ALIGN_TOPLEFT);
			}
			else if (infile.key == "visible_actions") {
				// @ATTR visible_actions|int, int : Count, Spacing|Up to this many actions are shown as buttons below each other, with this space in between. If there are more, only one is shown and the others can be selected with arrows.
				action_list->max_visible_actions = std::max(1, Parse::popFirstInt(infile.val));
				action_list->action_spacing = Parse::popFirstInt(infile.val);
			}
		}
		infile.close();
	}

	tablist.add(action_list);

	if (!background)
		setBackground("images/menus/confirm_bg.png");

	align();
}

void MenuConfirm::align() {
	Menu::align();

	label.setText(title);

	action_list->setPos(window_area.x, window_area.y);
	action_list->refresh();
	label.setPos(window_area.x, window_area.y);

	button_close->setPos(window_area.x, window_area.y);
}

void MenuConfirm::logic() {
	if (visible && (action_list->enabled || show_disabled)) {
		tablist.logic();

		if (!inpt->usingMouse() && tablist.getCurrent() == -1) {
			tablist.getNext(!TabList::GET_INNER, TabList::WIDGET_SELECT_AUTO);
		}
		else if (inpt->usingMouse()) {
			tablist.defocus();
		}

		clicked_confirm = false;

		if (action_list->checkClick() && action_list->checkAction()) {
			clicked_confirm = true;
		}
		else if (button_close->checkClick() || (inpt->pressing[Input::CANCEL] && !inpt->lock[Input::CANCEL]) || isTouchedOutside()) {
			if (inpt->pressing[Input::CANCEL])
				inpt->lock[Input::CANCEL] = true;

			visible = false;
			clicked_confirm = false;
			clicked_cancel = true;
		}
	}
}

/**
 * On phones, touching anything else closes the question.
 */
bool MenuConfirm::isTouchedOutside() {
	if (!settings->phone_layout || !inpt->pressing[Input::MAIN1] || inpt->lock[Input::MAIN1] || Utils::isWithinRect(window_area, inpt->mouse))
		return false;

	inpt->lock[Input::MAIN1] = true;
	return true;
}

void MenuConfirm::render() {
	if (!visible)
		return;

	// background
	Menu::render();

	label.render();

	action_list->render();
	button_close->render();
}

void MenuConfirm::setTitle(const std::string& s) {
	title = s;
	align();
}

void MenuConfirm::show() {
	tablist.defocus();
	visible = true;
	clicked_confirm = false;
	clicked_cancel = false;
	action_list->select(0);
	action_list->enabled = true;
	show_disabled = false;
	align();
}

/**
 * For actions that the player should know of, but which are not possible now
 */
void MenuConfirm::showDisabled() {
	show();
	action_list->enabled = false;
	show_disabled = true;
	align();
}

MenuConfirm::~MenuConfirm() {
	delete action_list;
	delete button_close;
}

