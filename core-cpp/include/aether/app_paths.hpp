#pragma once

#include <filesystem>
#include <string>

namespace aether {

struct AppPaths {
    std::filesystem::path exe_dir;
    std::filesystem::path appdata_dir;       // %APPDATA%\Aether
    std::filesystem::path localappdata_dir;  // %LOCALAPPDATA%\Aether
    std::filesystem::path config_file;
    std::filesystem::path playlists_file;
    std::filesystem::path favorites_file;
    std::filesystem::path webview_user_data_dir;
    std::filesystem::path logs_dir;
    std::filesystem::path venv_dir;          // %LOCALAPPDATA%\Aether\venv
    std::filesystem::path ui_dir;
    std::filesystem::path engine_dir;
    std::filesystem::path default_music_dir;

    static AppPaths resolve();
    void ensure_user_dirs() const;
};

}  // namespace aether
