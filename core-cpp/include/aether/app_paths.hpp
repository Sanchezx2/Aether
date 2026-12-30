#pragma once

#include <filesystem>
#include <string>

namespace aether {

struct AppPaths {
    std::filesystem::path exe_dir;
    std::filesystem::path appdata_dir;       // %APPDATA%\<AppDataFolder>
    std::filesystem::path localappdata_dir;  // %LOCALAPPDATA%\<AppDataFolder>
    std::filesystem::path config_file;
    std::filesystem::path playlists_file;
    std::filesystem::path favorites_file;
    std::filesystem::path pulse_file;
    std::filesystem::path webview_user_data_dir;
    std::filesystem::path logs_dir;
    std::filesystem::path updates_dir;       // %LOCALAPPDATA%\<AppDataFolder>\updates
    std::filesystem::path venv_dir;          // Legacy dev/user venv (%LOCALAPPDATA%\<AppDataFolder>\venv)
    std::filesystem::path runtime_dir;       // Bundled embedded Python (<exe_dir>\runtime)
    std::filesystem::path bin_dir;           // Bundled standalone binaries (<exe_dir>\bin)
    std::filesystem::path ui_dir;
    std::filesystem::path engine_dir;
    std::filesystem::path default_music_dir;

    static AppPaths resolve();
    void ensure_user_dirs() const;
};

}  // namespace aether
