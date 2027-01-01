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

/**
 * class TooltipManager
 */

#include "EngineSettings.h"
#include "RenderDevice.h"
#include "SharedResources.h"
#include "TooltipManager.h"
#include "WidgetTooltip.h"

TooltipManager::TooltipManager()
	: context(CONTEXT_NONE)
{
	tip.resize(eset->tooltips.visible_max);
	tip_data.resize(eset->tooltips.visible_max);
	pos.resize(eset->tooltips.visible_max);
	style.resize(eset->tooltips.visible_max);

	for (size_t i = 0; i < eset->tooltips.visible_max; ++i) {
		tip[i] = new WidgetTooltip();
		if (i > 0) {
			tip[i]->parent = tip[i-1];
		}

		tip_data[i] = TooltipData();
		pos[i] = Point();
		style[i] = 0;
	}
}

TooltipManager::~TooltipManager() {
	Utils::logInfo("Cleaning up: TooltipManager");

	for (size_t i = 0; i < tip.size(); ++i) {
		delete tip[i];
	}
}

void TooltipManager::clear() {
	for (size_t i = 0; i < eset->tooltips.visible_max; ++i) {
		tip_data[i].clear();
	}
}

bool TooltipManager::isEmpty() {
	for (size_t i = 0; i < eset->tooltips.visible_max; ++i) {
		if (!tip_data[i].isEmpty())
			return false;
	}
	return true;
}

void TooltipManager::push(const TooltipData& _tip_data, const Point& _pos, uint8_t _style, size_t tip_index) {
	if (_tip_data.isEmpty() || tip_index >= eset->tooltips.visible_max)
		return;

	tip_data[tip_index] = _tip_data;
	pos[tip_index] = _pos;
	style[tip_index] = _style;
}

/**
 * Shows the tooltips of this frame next to each other in the middle of an area, instead of at their positions.
 */
void TooltipManager::dock(const Rect& area) {
	dock_area = area;
}

void TooltipManager::renderDocked() {
	const int spacing = eset->tooltips.margin;
	int count = 0;
	int total_w = 0;
	int max_h = 0;

	// the first one is always shown, others if there is room for them
	for (size_t i = 0; i < eset->tooltips.visible_max && !tip_data[i].isEmpty(); ++i) {
		tip[i]->prerender(tip_data[i], Point(), TooltipData::STYLE_ABSOLUTE);
		int w = total_w + tip[i]->bounds.w + (i > 0 ? spacing : 0);
		if (i > 0 && w > dock_area.w)
			break;
		total_w = w;
		max_h = std::max(max_h, tip[i]->bounds.h);
		count++;
	}

	if (count == 0)
		return;

	float scale = 1.f;
	if (total_w > dock_area.w)
		scale = static_cast<float>(dock_area.w) / static_cast<float>(total_w);
	if (max_h > dock_area.h)
		scale = std::min(scale, static_cast<float>(dock_area.h) / static_cast<float>(max_h));

	Point p;
	p.x = dock_area.x + (dock_area.w - static_cast<int>(static_cast<float>(total_w) * scale)) / 2;
	p.y = dock_area.y + (dock_area.h - static_cast<int>(static_cast<float>(max_h) * scale)) / 2;
	render_device->setDrawScale(scale, p, p);
	Point next = p;
	for (int i = 0; i < count; ++i) {
		tip[i]->render(tip_data[i], next, TooltipData::STYLE_ABSOLUTE);
		next.x += tip[i]->bounds.w + spacing;
	}
	render_device->setDrawScale(1.f, Point(), Point());
}

void TooltipManager::render() {
	if (!isEmpty()) {
		context = CONTEXT_MENU;
	}
	else if (context != CONTEXT_MAP) {
		context = CONTEXT_NONE;
	}

	if (dock_area.w > 0) {
		renderDocked();
		dock_area = Rect();
		return;
	}

	for (size_t i = 0; i < eset->tooltips.visible_max; ++i) {
		tip[i]->render(tip_data[i], pos[i], style[i]);
	}
}
