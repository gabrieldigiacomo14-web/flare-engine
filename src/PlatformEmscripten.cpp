/*
Copyright © 2016 Justin Jacobs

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

#ifdef PLATFORM_CPP_INCLUDE
#ifndef PLATFORM_CPP
#define PLATFORM_CPP

#include "Platform.h"
#include "Settings.h"
#include "SharedResources.h"
#include "Utils.h"
#include "UtilsFileSystem.h"
#include "UtilsParsing.h"

#include <SDL.h>

#include <stdio.h>
#include <errno.h>
#include <unistd.h>
#include <sys/stat.h>

#include <emscripten.h>

#include "WebHost.h"

Platform platform;

Platform::Platform()
	: has_exit_button(false)
	, is_mobile_device(EM_ASM_INT({ return Module.webHost.touch ? 1 : 0; }) != 0)
	, force_hardware_cursor(false)
	, has_lock_file(false)
	, needs_alt_escape_key(true)
	, fullscreen_bypass(true)
	, config_menu_type(CONFIG_MENU_TYPE_DESKTOP_NO_VIDEO)
	, default_renderer("sdl_hardware")
	, config_video(Platform::Video::COUNT, true)
	, config_audio(Platform::Audio::COUNT, true)
	, config_game(Platform::Game::COUNT, true)
	, config_interface(Platform::Interface::COUNT, true)
	, config_input(Platform::Input::COUNT, true)
	, config_misc(Platform::Misc::COUNT, true)
{
	config_video[Platform::Video::RENDERER] = false;
	config_video[Platform::Video::HWSURFACE] = false;
	config_video[Platform::Video::VSYNC] = false;
	config_video[Platform::Video::TEXTURE_FILTER] = false;
	config_video[Platform::Video::DPI_SCALING] = false;
	config_video[Platform::Video::MIN_RENDER_SIZE] = false;
	config_video[Platform::Video::MAX_RENDER_SIZE] = false;
	config_video[Platform::Video::FRAME_LIMIT] = false;

	config_input[Platform::Input::JOYSTICK] = false;
	config_input[Platform::Input::JOYSTICK_DEADZONE] = false;
	config_input[Platform::Input::JOYSTICK_RUMBLE] = false;

	config_misc[Platform::Misc::MODS] = false;
}

Platform::~Platform() {
}

void Platform::setPaths() {
	settings->path_conf = "/flare_data/config/";
	Filesystem::createDir(settings->path_conf);

	settings->path_user = "/flare_data/userdata/";
	Filesystem::createDir(settings->path_user);
	Filesystem::createDir(settings->path_user + "mods/");
	Filesystem::createDir(settings->path_user + "saves/");

	// data folder

	// these flags are set to true when a valid directory is found
	bool path_data = false;

	// Check for the local data before trying installed ones.
	if (Filesystem::pathExists("./mods")) {
		if (!path_data) settings->path_data = "./";
		path_data = true;
	}

	// finally assume the local folder
	if (!path_data)	settings->path_data = "./";
}

void Platform::setExitEventFilter() {
}

bool Platform::dirCreate(const std::string& path) {
	if (mkdir(path.c_str(), S_IRWXU | S_IRWXG | S_IRWXO) == -1) {
		std::string error_msg = "Platform::dirCreate (" + path + ")";
		perror(error_msg.c_str());
		return false;
	}
	return true;
}

bool Platform::dirRemove(const std::string& path) {
	if (rmdir(path.c_str()) == -1) {
		std::string error_msg = "Platform::dirRemove (" + path + ")";
		perror(error_msg.c_str());
		return false;
	}
	return true;
}

// The page restores the config and save files before it starts the engine, and keeps them for the player whenever
// FSCommit() is called. See WebHost.h
void Platform::FSInit() {
}

bool Platform::FSCheckReady() {
	return true;
}

void Platform::FSCommit() {
	WebHost::commitFiles();
}

void Platform::setScreenSize() {
	// the page decides the size of the canvas
	settings->screen_w = static_cast<unsigned short>(EM_ASM_INT({ return Module.canvas.clientWidth || 1280; }));
	settings->screen_h = static_cast<unsigned short>(EM_ASM_INT({ return Module.canvas.clientHeight || 720; }));
	settings->fullscreen = false;
}

void Platform::setFullscreen(bool enable) {
	EM_ASM({ Module.webHost.setFullscreen(!!$0); }, enable ? 1 : 0);
}

#endif // PLATFORM_CPP
#endif // PLATFORM_CPP_INCLUDE
