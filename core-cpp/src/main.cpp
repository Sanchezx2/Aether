#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <objbase.h>
#include <shellapi.h>

#include "aether/app_paths.hpp"
#include "aether/app_updater.hpp"
#include "aether/config_store.hpp"
#include "aether/engine_manager.hpp"
#include "aether/ipc_router.hpp"
#include "aether/library_scanner.hpp"
#include "aether/media_server.hpp"
#include "aether/startup_registry.hpp"
#include "aether/utf8_util.hpp"
#include "aether/webview_window.hpp"

#include <cstdlib>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

namespace {

struct CliOptions {
    std::string music_dir;
    bool no_update = false;
    bool dev_mode = false;
    bool self_test = false;
    int smoke_window_ms = 0;
    bool apply_update = false;
    DWORD wait_pid = 0;
    std::wstring source_dir;
    std::wstring target_dir;
};

CliOptions parse_cli(int argc, wchar_t** argv) {
    CliOptions opts;
    for (int i = 1; i < argc; ++i) {
        std::wstring warg(argv[i]);
        std::string arg = aether::wide_to_utf8(warg);
        if (arg == "--no-update") {
            opts.no_update = true;
        } else if (arg == "--dev") {
            opts.dev_mode = true;
        } else if (arg == "--self-test") {
            opts.self_test = true;
        } else if (arg == "--apply-update") {
            opts.apply_update = true;
        } else if (warg.rfind(L"--wait-pid=", 0) == 0) {
            opts.wait_pid = static_cast<DWORD>(_wtoi(warg.substr(11).c_str()));
        } else if (warg.rfind(L"--source-dir=", 0) == 0) {
            opts.source_dir = warg.substr(13);
        } else if (warg.rfind(L"--target-dir=", 0) == 0) {
            opts.target_dir = warg.substr(13);
        } else if (arg == "--music-dir" && i + 1 < argc) {
            opts.music_dir = aether::wide_to_utf8(argv[++i]);
        } else if (arg == "--smoke-window-ms" && i + 1 < argc) {
            opts.smoke_window_ms = std::atoi(aether::wide_to_utf8(argv[++i]).c_str());
        }
    }
    return opts;
}

int run_apply_update_mode(const CliOptions& opts) {
    auto paths = aether::AppPaths::resolve();
    paths.ensure_user_dirs();
    auto log_line = [&](const std::string& msg) {
        std::ofstream out(paths.logs_dir / L"updater.log", std::ios::binary | std::ios::app);
        if (out.is_open()) {
            out << "[apply-update] " << msg << "\n";
        }
    };

    if (opts.source_dir.empty() || opts.target_dir.empty()) {
        log_line("ERROR: missing source-dir or target-dir");
        return 1;
    }

    log_line("Starting light app update waitPid=" + std::to_string(opts.wait_pid) +
             " src=\"" + aether::wide_to_utf8(opts.source_dir) +
             "\" dst=\"" + aether::wide_to_utf8(opts.target_dir) + "\"");

    if (opts.wait_pid != 0) {
        HANDLE hProc = OpenProcess(SYNCHRONIZE, FALSE, opts.wait_pid);
        if (hProc) {
            if (WaitForSingleObject(hProc, 12000) != WAIT_OBJECT_0) {
                HWND hwnd = FindWindowW(aether::kMainWindowClassName, nullptr);
                if (hwnd) {
                    PostMessageW(hwnd, WM_CLOSE, 0, 0);
                }
                WaitForSingleObject(hProc, 4000);
            }
            CloseHandle(hProc);
        }
    }

    // Wait briefly for the single-instance mutex to be released.
    for (int i = 0; i < 20; ++i) {
        HANDLE hMutex = OpenMutexW(SYNCHRONIZE, FALSE, aether::kSingleInstanceMutexName);
        if (!hMutex) break;
        DWORD wr = WaitForSingleObject(hMutex, 120);
        if (wr == WAIT_OBJECT_0 || wr == WAIT_ABANDONED) {
            ReleaseMutex(hMutex);
            CloseHandle(hMutex);
            break;
        }
        CloseHandle(hMutex);
        Sleep(100);
    }

    const std::filesystem::path src(opts.source_dir);
    const std::filesystem::path dst(opts.target_dir);
    const std::filesystem::path target_exe = dst / aether::kExeNameW;

    for (int attempt = 0; attempt < 24; ++attempt) {
        HANDLE hFile = CreateFileW(target_exe.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (hFile != INVALID_HANDLE_VALUE) {
            CloseHandle(hFile);
            break;
        }
        if (GetLastError() == ERROR_FILE_NOT_FOUND) break;
        Sleep(250);
    }

    // Copy only app artifacts; runtime\ and bin\ remain untouched.
    std::error_code ec;
    auto copy_file_retry = [&](const std::filesystem::path& from, const std::filesystem::path& to) -> bool {
        if (!std::filesystem::exists(from, ec)) return true;
        std::filesystem::create_directories(to.parent_path(), ec);
        for (int i = 0; i < 8; ++i) {
            SetFileAttributesW(to.c_str(), FILE_ATTRIBUTE_NORMAL);
            if (CopyFileW(from.c_str(), to.c_str(), FALSE)) {
                return true;
            }
            Sleep(200);
        }
        log_line("ERROR: failed to copy " + aether::path_to_utf8(from) + " -> " + aether::path_to_utf8(to));
        return false;
    };

    auto copy_tree = [&](const std::filesystem::path& from_dir, const std::filesystem::path& to_dir) -> bool {
        if (!std::filesystem::exists(from_dir, ec) || !std::filesystem::is_directory(from_dir, ec)) return true;
        for (const auto& entry : std::filesystem::recursive_directory_iterator(from_dir, ec)) {
            if (ec) return false;
            auto rel = std::filesystem::relative(entry.path(), from_dir, ec);
            if (ec) return false;
            auto out_path = to_dir / rel;
            if (entry.is_directory()) {
                std::filesystem::create_directories(out_path, ec);
            } else if (entry.is_regular_file()) {
                if (!copy_file_retry(entry.path(), out_path)) {
                    return false;
                }
            }
        }
        return true;
    };

    bool ok = copy_file_retry(src / aether::kExeNameW, dst / aether::kExeNameW) &&
              copy_file_retry(src / L"WebView2Loader.dll", dst / L"WebView2Loader.dll") &&
              copy_file_retry(src / L"aether.ico", dst / L"aether.ico") &&
              copy_tree(src / L"ui", dst / L"ui") &&
              copy_tree(src / L"engine-python", dst / L"engine-python");

    if (!ok) {
        log_line("ERROR: light update copy failed");
        return 1;
    }

    log_line("Light update applied cleanly; relaunching " + aether::path_to_utf8(target_exe));
    ShellExecuteW(nullptr, L"open", target_exe.c_str(), nullptr, dst.c_str(), SW_SHOWNORMAL);
    return 0;
}

void attach_parent_console_if_needed() {
    if (GetStdHandle(STD_OUTPUT_HANDLE) == nullptr) {
        AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

class SingleInstanceMutex {
public:
    SingleInstanceMutex() = default;
    ~SingleInstanceMutex() { release(); }

    SingleInstanceMutex(const SingleInstanceMutex&) = delete;
    SingleInstanceMutex& operator=(const SingleInstanceMutex&) = delete;

    // Returns true if this process now owns the single-instance mutex.
    bool acquire(const wchar_t* name, bool& already_exists_out) {
        release();
        already_exists_out = false;
        handle_ = CreateMutexW(nullptr, TRUE, name);
        if (!handle_) {
            return true;
        }
        if (GetLastError() == ERROR_ALREADY_EXISTS) {
            already_exists_out = true;
            return false;
        }
        owned_ = true;
        return true;
    }

    bool wait_acquire(DWORD timeout_ms) {
        if (!handle_ || owned_) return owned_;
        DWORD wait_res = WaitForSingleObject(handle_, timeout_ms);
        if (wait_res == WAIT_OBJECT_0 || wait_res == WAIT_ABANDONED) {
            owned_ = true;
            return true;
        }
        return false;
    }

    void release() {
        if (handle_) {
            if (owned_) {
                ReleaseMutex(handle_);
                owned_ = false;
            }
            CloseHandle(handle_);
            handle_ = nullptr;
        }
    }

private:
    HANDLE handle_{nullptr};
    bool owned_{false};
};

bool focus_existing_instance() {
    HWND existing = FindWindowW(aether::kMainWindowClassName, nullptr);
    if (!existing) {
        return false;
    }
    DWORD existing_pid = 0;
    GetWindowThreadProcessId(existing, &existing_pid);
    if (existing_pid != 0) {
        AllowSetForegroundWindow(existing_pid);
    }
    const UINT activate_msg = RegisterWindowMessageW(aether::kActivateWindowMessageName);
    if (activate_msg != 0) {
        PostMessageW(existing, activate_msg, 0, 0);
    }
    ShowWindow(existing, IsIconic(existing) ? SW_RESTORE : SW_SHOW);
    SetForegroundWindow(existing);
    return true;
}

bool loopback_get(uint16_t port,
                  const std::string& path,
                  const std::string& extra_header,
                  int& status_out,
                  std::string& headers_out,
                  std::string& body_out) {
    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return false;
    SOCKET sock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (sock == INVALID_SOCKET) {
        WSACleanup();
        return false;
    }

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(port);
    if (connect(sock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
        closesocket(sock);
        WSACleanup();
        return false;
    }

    std::ostringstream req;
    req << "GET " << path << " HTTP/1.1\r\n"
        << "Host: 127.0.0.1:" << port << "\r\n"
        << extra_header
        << "Connection: close\r\n\r\n";
    const std::string req_s = req.str();
    send(sock, req_s.data(), static_cast<int>(req_s.size()), 0);

    std::string raw;
    char buf[4096];
    int n = 0;
    while ((n = recv(sock, buf, sizeof(buf), 0)) > 0) {
        raw.append(buf, static_cast<size_t>(n));
    }
    closesocket(sock);
    WSACleanup();

    auto pos = raw.find("\r\n\r\n");
    if (pos == std::string::npos) return false;
    auto sp = raw.find(' ');
    if (sp == std::string::npos) return false;
    status_out = std::atoi(raw.c_str() + sp + 1);
    headers_out = raw.substr(0, pos);
    body_out = raw.substr(pos + 4);
    return true;
}

int run_self_test(const aether::AppPaths& paths,
                  aether::ConfigStore& config_store,
                  aether::LibraryScanner& library,
                  aether::LocalMediaServer& media_server,
                  aether::EngineManager& engine,
                  aether::AppUpdater& app_updater,
                  const std::string& session_token) {
    attach_parent_console_if_needed();
    std::cout << "[SELF-TEST] AppData: " << aether::path_to_utf8(paths.appdata_dir) << "\n";
    std::cout << "[SELF-TEST] UI Dir:  " << aether::path_to_utf8(paths.ui_dir) << "\n";
    std::cout << "[SELF-TEST] Music:   " << config_store.get_config().music_folder << "\n";

    auto tracks = library.get_tracks();
    std::cout << "[SELF-TEST] Tracks scanned: " << tracks.size() << "\n";
    for (const auto& t : tracks) {
        std::cout << "  - " << t.id << " | " << t.artist << " - " << t.title
                  << " (" << t.album << ", " << t.format << ", " << t.size_bytes << " bytes)\n";
    }

    int st = 0;
    std::string hdrs;
    std::string body;

    if (!loopback_get(media_server.port(), "/", "", st, hdrs, body) || st != 200) {
        std::cerr << "[SELF-TEST] FAIL: GET / returned " << st << "\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: GET / -> " << st << " (" << body.size() << " bytes)\n";

    if (!loopback_get(media_server.port(), "/api/health", "", st, hdrs, body) || st != 200) {
        std::cerr << "[SELF-TEST] FAIL: GET /api/health returned " << st << "\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: GET /api/health -> " << body << "\n";

    if (!tracks.empty()) {
        std::string track_url = "/media/track/" + tracks[0].id + "?token=" + session_token;
        if (!loopback_get(media_server.port(), track_url, "Range: bytes=0-511\r\n", st, hdrs, body) ||
            st != 206 || hdrs.find("Content-Range:") == std::string::npos) {
            std::cerr << "[SELF-TEST] FAIL: Byte-range GET returned " << st << "\n";
            return 1;
        }
        std::cout << "[SELF-TEST] PASS: Range GET " << track_url << " -> 206 (" << body.size() << " bytes)\n";
    }

    bool eng_ok = engine.wait_until_ready(5000);
    std::string eng_json = engine.get_status().dump();
    std::cout << "[SELF-TEST] Engine ready=" << (eng_ok ? "true" : "false") << " status=" << eng_json << "\n";
    if (!eng_ok) {
        std::cerr << "[SELF-TEST] FAIL: Python engine did not become ready within 5000ms\n";
        return 1;
    }

    // Hybrid playlist JSON persistence roundtrip (non-destructive)
    aether::JsonArray hybrid_items;
    aether::JsonObject loc_item;
    loc_item["id"] = "trk-local-selftest";
    loc_item["title"] = "Local Test";
    loc_item["isRemote"] = false;
    hybrid_items.emplace_back(std::move(loc_item));

    aether::JsonObject rem_item;
    rem_item["id"] = "yt-_8Gyye3NQRs";
    rem_item["videoId"] = "_8Gyye3NQRs";
    rem_item["title"] = "Resonance";
    rem_item["artist"] = "Home";
    rem_item["isRemote"] = true;
    hybrid_items.emplace_back(std::move(rem_item));

    auto created = config_store.create_playlist(
        "__aether_selftest__",
        "Hybrid roundtrip",
        {"trk-local-selftest", "yt-_8Gyye3NQRs"},
        hybrid_items);

    aether::JsonObject cover_patch;
    cover_patch["coverImage"] = "https://lh3.googleusercontent.com/test_cover=w360-h360";
    config_store.update_playlist(created.id, cover_patch);

    aether::ConfigStore reloaded(paths);
    reloaded.load();
    bool found_hybrid = false;
    for (const auto& pl : reloaded.list_playlists()) {
        if (pl.id == created.id && pl.items.size() == 2 && pl.track_ids.size() == 2 &&
            pl.cover_image == "https://lh3.googleusercontent.com/test_cover=w360-h360") {
            found_hybrid = true;
            break;
        }
    }
    config_store.delete_playlist(created.id);
    if (!found_hybrid) {
        std::cerr << "[SELF-TEST] FAIL: Hybrid playlist persistence roundtrip failed\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: Hybrid playlist persistence roundtrip (local + remote)\n";

    // Playlist recent-play ordering persistence roundtrip (non-destructive)
    auto pl_a = config_store.create_playlist("__aether_selftest_pl_a__", "Order A", {});
    auto pl_b = config_store.create_playlist("__aether_selftest_pl_b__", "Order B", {});
    config_store.mark_playlist_played(pl_b.id);

    aether::ConfigStore reloaded_order(paths);
    reloaded_order.load();
    const auto ordered_lists = reloaded_order.list_playlists();
    const bool order_ok = !ordered_lists.empty() &&
                          ordered_lists.front().id == pl_b.id &&
                          !ordered_lists.front().last_played_at.empty();
    config_store.delete_playlist(pl_a.id);
    config_store.delete_playlist(pl_b.id);
    if (!order_ok) {
        std::cerr << "[SELF-TEST] FAIL: Playlist recent-play ordering persistence roundtrip failed\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: Playlist recent-play ordering persistence roundtrip\n";

    // recentArtists persistence roundtrip (non-destructive)
    const auto original_recent = config_store.get_config().recent_artists;
    aether::JsonArray orig_arr;
    for (const auto& item : original_recent) {
        orig_arr.emplace_back(item);
    }

    aether::JsonArray test_arr;
    test_arr.emplace_back("The Weeknd");
    test_arr.emplace_back("NF");
    test_arr.emplace_back("the weeknd");
    aether::JsonObject recent_patch;
    recent_patch["recentArtists"] = aether::JsonValue(std::move(test_arr));
    config_store.update_config(recent_patch);

    aether::ConfigStore reloaded_cfg(paths);
    reloaded_cfg.load();
    const auto loaded_recent = reloaded_cfg.get_config().recent_artists;

    aether::JsonObject restore_patch;
    restore_patch["recentArtists"] = aether::JsonValue(std::move(orig_arr));
    config_store.update_config(restore_patch);

    if (loaded_recent.size() != 2 || loaded_recent[0] != "The Weeknd" || loaded_recent[1] != "NF") {
        std::cerr << "[SELF-TEST] FAIL: recentArtists persistence roundtrip failed\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: recentArtists persistence roundtrip\n";

    // followedArtists persistence roundtrip (non-destructive)
    const auto original_followed = config_store.get_config().followed_artists;
    aether::JsonArray followed_test;
    aether::JsonObject followed_probe;
    followed_probe["name"] = "The Weeknd";
    followed_probe["browseId"] = "UC_selftest_weeknd";
    followed_test.emplace_back(std::move(followed_probe));
    aether::JsonObject followed_patch;
    followed_patch["followedArtists"] = aether::JsonValue(std::move(followed_test));
    const auto orig_cfg = config_store.get_config();
    const auto orig_theme = orig_cfg.theme;
    const int orig_pause = orig_cfg.download_pause_sec;
    const auto orig_mini_pos = orig_cfg.mini_position;
    aether::JsonArray orig_dis_art;
    for (const auto& s : orig_cfg.dismissed_artists) orig_dis_art.emplace_back(s);
    aether::JsonArray orig_dis_cards;
    for (const auto& s : orig_cfg.dismissed_cards) orig_dis_cards.emplace_back(s);

    followed_patch["theme"] = "midnight-blue";
    followed_patch["downloadPauseSec"] = 9;
    followed_patch["miniPosition"] = "right";
    aether::JsonArray test_dis_art;
    test_dis_art.emplace_back("rainy jazz club");
    followed_patch["dismissedArtists"] = aether::JsonValue(std::move(test_dis_art));
    aether::JsonArray test_dis_cards;
    test_dis_cards.emplace_back("classical");
    followed_patch["dismissedCards"] = aether::JsonValue(std::move(test_dis_cards));
    config_store.update_config(followed_patch);

    aether::ConfigStore reloaded_followed_cfg(paths);
    reloaded_followed_cfg.load();
    const auto loaded_cfg_check = reloaded_followed_cfg.get_config();
    const auto loaded_followed = loaded_cfg_check.followed_artists;

    aether::JsonObject restore_followed_patch;
    restore_followed_patch["followedArtists"] = aether::JsonValue(original_followed);
    restore_followed_patch["theme"] = orig_theme;
    restore_followed_patch["downloadPauseSec"] = orig_pause;
    restore_followed_patch["miniPosition"] = orig_mini_pos;
    restore_followed_patch["dismissedArtists"] = aether::JsonValue(std::move(orig_dis_art));
    restore_followed_patch["dismissedCards"] = aether::JsonValue(std::move(orig_dis_cards));
    config_store.update_config(restore_followed_patch);

    bool found_followed = !loaded_followed.empty();
    if (found_followed) {
        const auto* n = loaded_followed[0].get("name");
        found_followed = n && n->is_string() && n->as_string() == "The Weeknd";
    }
    if (!found_followed || loaded_cfg_check.theme != "midnight-blue" || loaded_cfg_check.download_pause_sec != 9 ||
        loaded_cfg_check.mini_position != "right" ||
        loaded_cfg_check.dismissed_artists.empty() || loaded_cfg_check.dismissed_artists[0] != "rainy jazz club" ||
        loaded_cfg_check.dismissed_cards.empty() || loaded_cfg_check.dismissed_cards[0] != "classical") {
        std::cerr << "[SELF-TEST] FAIL: followedArtists / Block4 config persistence roundtrip failed\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: followedArtists & Block4 config persistence roundtrip\n";

    // favorites.json persistence roundtrip (non-destructive)
    aether::JsonObject fav_probe;
    fav_probe["id"] = "yt-__selftestfav";
    fav_probe["videoId"] = "__selftestfav";
    fav_probe["title"] = "SelfTest Favorite";
    fav_probe["artist"] = "Aether";
    fav_probe["isRemote"] = true;
    const aether::JsonValue fav_val(fav_probe);
    bool fav_liked = false;
    config_store.toggle_favorite(fav_val, fav_liked);

    aether::ConfigStore reloaded_fav(paths);
    reloaded_fav.load();
    bool found_fav = false;
    for (const auto& entry : reloaded_fav.list_favorites()) {
        if (const auto* vid = entry.get("videoId"); vid && vid->is_string() && vid->as_string() == "__selftestfav") {
            found_fav = true;
            break;
        }
    }
    if (fav_liked) {
        bool dummy = false;
        config_store.toggle_favorite(fav_val, dummy);
    }
    if (!found_fav) {
        std::cerr << "[SELF-TEST] FAIL: favorites.json persistence roundtrip failed\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: favorites.json persistence roundtrip\n";

    // Data export / import backup roundtrip (non-destructive)
    const auto backup_tmp = std::filesystem::temp_directory_path() / L"aether_selftest_backup.json";
    std::string exp_err;
    aether::JsonObject dummy_ui;
    dummy_ui["focusMinutes"] = 25;
    if (!config_store.export_bundle_to_file(backup_tmp, aether::JsonValue(dummy_ui), exp_err)) {
        std::cerr << "[SELF-TEST] FAIL: Data export failed: " << exp_err << "\n";
        return 1;
    }
    auto imp_res = config_store.import_bundle_from_file(backup_tmp, true);
    std::error_code rm_ec;
    std::filesystem::remove(backup_tmp, rm_ec);
    if (!imp_res.backup_path.empty()) {
        std::filesystem::remove(aether::path_from_utf8(imp_res.backup_path), rm_ec);
    }
    if (!imp_res.ok || imp_res.backup_path.empty()) {
        std::cerr << "[SELF-TEST] FAIL: Data import roundtrip failed: " << imp_res.error << "\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: Data export/import backup roundtrip\n";

    // Semver comparison check (1.2.x -> 1.3.0 -> 1.4.0)
    const bool semver_ok =
        aether::AppUpdater::compare_versions("1.3.0", "1.2.0") > 0 &&
        aether::AppUpdater::compare_versions("1.3.0", "1.2.9") > 0 &&
        aether::AppUpdater::compare_versions("1.3.0", "1.3.0") == 0 &&
        aether::AppUpdater::compare_versions("1.4.0", "1.3.0") > 0 &&
        aether::AppUpdater::compare_versions("1.2.0", "1.3.0") < 0;
    if (!semver_ok) {
        std::cerr << "[SELF-TEST] FAIL: AppUpdater semver comparison checks failed\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: AppUpdater semver comparisons (1.2.x -> 1.3.0 -> 1.4.0)\n";

    // lastSeenChangelogVersion persistence roundtrip (non-destructive)
    const std::string orig_seen_ver = config_store.get_config().last_seen_changelog_version;
    aether::JsonObject seen_patch;
    seen_patch["lastSeenChangelogVersion"] = "1.3.0";
    config_store.update_config(seen_patch);
    aether::ConfigStore reloaded_seen(paths);
    reloaded_seen.load();
    const bool seen_ok = reloaded_seen.get_config().last_seen_changelog_version == "1.3.0";
    aether::JsonObject restore_seen;
    restore_seen["lastSeenChangelogVersion"] = orig_seen_ver;
    config_store.update_config(restore_seen);
    if (!seen_ok) {
        std::cerr << "[SELF-TEST] FAIL: lastSeenChangelogVersion persistence roundtrip failed\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: lastSeenChangelogVersion persistence roundtrip\n";

    // AppUpdater non-blocking terminal-state check (verifies no mutex deadlock & dev build detection)
    app_updater.check_async(true);
    std::string upd_status = "checking";
    std::string upd_msg;
    for (int i = 0; i < 60; ++i) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
        auto st = app_updater.get_state();
        if (const auto* s = st.get("status"); s && s->is_string()) {
            upd_status = s->as_string();
        }
        if (const auto* m = st.get("message"); m && m->is_string()) {
            upd_msg = m->as_string();
        }
        if (upd_status != "checking" && upd_status != "idle") {
            break;
        }
    }
    if (upd_status == "checking" || upd_status == "idle") {
        std::cerr << "[SELF-TEST] FAIL: AppUpdater remained stuck in '" << upd_status << "'\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: AppUpdater terminal state=" << upd_status << " msg=\"" << upd_msg << "\"\n";

    // HKCU\...\Run\Aether startup registry roundtrip (non-destructive)
    const bool orig_startup = aether::is_run_at_startup_enabled();
    const bool toggled_ok = aether::set_run_at_startup(!orig_startup);
    const bool after_toggle = aether::is_run_at_startup_enabled();
    const bool restored_ok = aether::set_run_at_startup(orig_startup);
    if (!toggled_ok || after_toggle != !orig_startup || !restored_ok) {
        std::cerr << "[SELF-TEST] FAIL: HKCU Run startup toggle roundtrip failed\n";
        return 1;
    }
    std::cout << "[SELF-TEST] PASS: HKCU Run startup registry roundtrip\n";

    std::cout << "[SELF-TEST] ALL CHECKS PASSED\n";
    return 0;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    HRESULT com_hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    CliOptions opts = parse_cli(argc, argv);
    if (argv) {
        LocalFree(argv);
    }

    if (opts.apply_update) {
        int upd_exit = run_apply_update_mode(opts);
        if (SUCCEEDED(com_hr)) {
            CoUninitialize();
        }
        return upd_exit;
    }

    SingleInstanceMutex single_instance;
    if (!opts.self_test) {
        bool already_exists = false;
        if (!single_instance.acquire(aether::kSingleInstanceMutexName, already_exists) && already_exists) {
            // Brief wait so an updater relaunch (--relaunch) succeeds cleanly if the previous instance is exiting.
            bool acquired = false;
            for (int attempt = 0; attempt < 15; ++attempt) {
                if (single_instance.wait_acquire(40)) {
                    acquired = true;
                    break;
                }
                if (focus_existing_instance()) {
                    single_instance.release();
                    if (SUCCEEDED(com_hr)) {
                        CoUninitialize();
                    }
                    return 0;
                }
            }
            if (!acquired) {
                single_instance.release();
                if (SUCCEEDED(com_hr)) {
                    CoUninitialize();
                }
                return 0;
            }
        }
    }

    aether::AppPaths paths = aether::AppPaths::resolve();
    paths.ensure_user_dirs();

    aether::ConfigStore config_store(paths);
    config_store.load();

    std::string scan_folder = opts.music_dir.empty()
                                  ? config_store.get_config().music_folder
                                  : opts.music_dir;

    aether::LibraryScanner library;
    if (opts.self_test) {
        library.scan_folder(scan_folder);
    }

    const auto cfg = config_store.get_config();
    const bool run_update = !opts.no_update && cfg.auto_update_ytdlp;
    const std::string session_token = aether::generate_random_hex(24);

    aether::EngineManager engine(paths, run_update, cfg.update_timeout_sec);
    aether::AppUpdater app_updater(paths);
    aether::IpcRouter router(paths, config_store, library, engine, app_updater, session_token);

    aether::LocalMediaServer media_server(
        paths.ui_dir,
        paths.localappdata_dir / L"thumb-cache",
        library,
        engine,
        session_token,
        [&router](const std::string& method, const aether::JsonObject& params) {
            return router.handle_rpc(method, params);
        });

    if (!media_server.start()) {
        MessageBoxW(nullptr, L"No se pudo iniciar el servidor local de Aether.", L"Aether", MB_ICONERROR);
        if (SUCCEEDED(com_hr)) CoUninitialize();
        return 1;
    }

    router.set_media_base_url(media_server.base_url());
    engine.start_async();

    int exit_code = 0;
    if (opts.self_test) {
        exit_code = run_self_test(paths, config_store, library, media_server, engine, app_updater, session_token);
    } else {
        aether::WebViewWindow window(paths, router, media_server.base_url() + "/", opts.dev_mode);
        window.set_mini_position(cfg.mini_position);
        router.set_pick_folder_callback([&window]() {
            return window.pick_folder_dialog();
        });
        router.set_save_backup_callback([&window](const std::string& def_name) {
            return window.save_backup_dialog(def_name);
        });
        router.set_open_backup_callback([&window]() {
            return window.open_backup_dialog();
        });
        router.set_window_callbacks({
            .minimize = [&window]() { window.minimize_window(); },
            .toggle_maximize = [&window]() { return window.toggle_maximize_window(); },
            .close = [&window]() { window.close_window(); },
            .begin_drag = [&window]() { window.begin_drag(); },
            .is_maximized = [&window]() { return window.is_maximized(); },
            .set_mini_mode = [&window](bool enabled) { return window.set_mini_mode(enabled); },
            .is_mini_mode = [&window]() { return window.is_mini_mode(); },
            .set_mini_expanded = [&window](bool expanded) { return window.set_mini_expanded(expanded); },
            .set_mini_position = [&window](const std::string& pos) { return window.set_mini_position(pos); },
            .get_mini_position = [&window]() { return window.get_mini_position(); },
        });
        engine.set_event_emitter([&window](const std::string& ev, const aether::JsonValue& payload) {
            window.post_event(ev, payload);
        });
        app_updater.set_event_emitter([&window](const std::string& ev, const aether::JsonValue& payload) {
            window.post_event(ev, payload);
        });
        app_updater.set_close_callback([&window]() {
            window.close_window();
        });

        std::thread bg_scan([&library, &window, scan_folder]() {
            auto scanned = library.scan_folder(scan_folder);
            aether::JsonArray arr;
            arr.reserve(scanned.size());
            for (const auto& t : scanned) {
                arr.push_back(t.to_json());
            }
            aether::JsonObject payload;
            payload["folder"] = scan_folder;
            payload["count"] = static_cast<int>(scanned.size());
            payload["tracks"] = aether::JsonValue(std::move(arr));
            window.post_event("library.updated", aether::JsonValue(std::move(payload)));
        });

        if (!window.create_and_show(opts.smoke_window_ms)) {
            exit_code = 1;
        } else {
            if (opts.smoke_window_ms > 0) {
                attach_parent_console_if_needed();
                std::cout << "SMOKE_MAXIMIZED=" << (window.is_maximized() ? "true" : "false") << "\n";
                std::cout.flush();
            }
            exit_code = window.run_message_loop();
        }
        // Release the single-instance mutex immediately once the UI exits so updater relaunches never block.
        single_instance.release();
        if (bg_scan.joinable()) {
            bg_scan.join();
        }
        app_updater.set_close_callback(nullptr);
        app_updater.set_event_emitter(nullptr);
        engine.set_event_emitter(nullptr);
    }

    app_updater.stop();
    engine.stop();
    media_server.stop();

    if (SUCCEEDED(com_hr)) {
        CoUninitialize();
    }
    return exit_code;
}
