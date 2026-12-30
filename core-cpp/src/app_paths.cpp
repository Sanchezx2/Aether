#include "aether/app_paths.hpp"
#include "aether/app_metadata.hpp"

#include <windows.h>
#include <shlobj.h>

#include <array>

namespace aether {

namespace {

std::filesystem::path get_known_folder(REFKNOWNFOLDERID folder_id, const wchar_t* env_fallback) {
    PWSTR raw_path = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(folder_id, KF_FLAG_CREATE, nullptr, &raw_path)) && raw_path) {
        std::filesystem::path result(raw_path);
        CoTaskMemFree(raw_path);
        return result;
    }
    if (env_fallback) {
        wchar_t buf[32768];
        DWORD len = GetEnvironmentVariableW(env_fallback, buf, static_cast<DWORD>(std::size(buf)));
        if (len > 0 && len < std::size(buf)) {
            return std::filesystem::path(std::wstring_view(buf, len));
        }
    }
    return std::filesystem::current_path();
}

std::filesystem::path get_executable_dir() {
    std::wstring buf(32768, L'\0');
    DWORD len = GetModuleFileNameW(nullptr, buf.data(), static_cast<DWORD>(buf.size()));
    if (len == 0) {
        return std::filesystem::current_path();
    }
    buf.resize(len);
    return std::filesystem::path(buf).parent_path();
}

std::filesystem::path find_project_subdir(const std::filesystem::path& exe_dir, const wchar_t* subdir_name) {
    std::array<std::filesystem::path, 4> roots = {
        exe_dir,
        exe_dir.parent_path(),
        exe_dir.parent_path().parent_path(),
        std::filesystem::current_path(),
    };
    std::error_code ec;
    for (const auto& root : roots) {
        if (root.empty()) {
            continue;
        }
        auto candidate = root / subdir_name;
        if (std::filesystem::exists(candidate, ec) && std::filesystem::is_directory(candidate, ec)) {
            return std::filesystem::weakly_canonical(candidate, ec);
        }
    }
    return exe_dir / subdir_name;
}

}  // namespace

AppPaths AppPaths::resolve() {
    AppPaths paths;
    paths.exe_dir = get_executable_dir();

    const auto roaming_root = get_known_folder(FOLDERID_RoamingAppData, L"APPDATA");
    const auto local_root = get_known_folder(FOLDERID_LocalAppData, L"LOCALAPPDATA");

    paths.appdata_dir = roaming_root / kAppDataFolderW;
    paths.localappdata_dir = local_root / kAppDataFolderW;
    paths.config_file = paths.appdata_dir / L"config.json";
    paths.playlists_file = paths.appdata_dir / L"playlists.json";
    paths.favorites_file = paths.appdata_dir / L"favorites.json";
    paths.pulse_file = paths.appdata_dir / L"pulse.json";
    paths.webview_user_data_dir = paths.localappdata_dir / L"WebView2";
    paths.logs_dir = paths.localappdata_dir / L"logs";
    paths.updates_dir = paths.localappdata_dir / L"updates";
    paths.venv_dir = paths.localappdata_dir / L"venv";

    paths.runtime_dir = find_project_subdir(paths.exe_dir, L"runtime");
    paths.bin_dir = find_project_subdir(paths.exe_dir, L"bin");
    paths.ui_dir = find_project_subdir(paths.exe_dir, L"ui");
    paths.engine_dir = find_project_subdir(paths.exe_dir, L"engine-python");
    {
        PWSTR music_raw = nullptr;
        if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Music, KF_FLAG_CREATE, nullptr, &music_raw)) && music_raw) {
            paths.default_music_dir = std::filesystem::path(music_raw);
            CoTaskMemFree(music_raw);
        } else {
            paths.default_music_dir = get_known_folder(FOLDERID_Profile, L"USERPROFILE") / L"Music";
        }
    }

    return paths;
}

void AppPaths::ensure_user_dirs() const {
    std::error_code ec;
    std::filesystem::create_directories(appdata_dir, ec);
    std::filesystem::create_directories(localappdata_dir, ec);
    std::filesystem::create_directories(webview_user_data_dir, ec);
    std::filesystem::create_directories(logs_dir, ec);
    std::filesystem::create_directories(updates_dir, ec);
}

}  // namespace aether
