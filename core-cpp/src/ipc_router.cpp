#include "aether/ipc_router.hpp"
#include "aether/startup_registry.hpp"
#include "aether/utf8_util.hpp"
#include "aether/version.hpp"

#include <windows.h>
#include <winhttp.h>

#include <array>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <utility>

namespace aether {

namespace {

std::string url_encode(std::string_view value) {
    static constexpr std::array<char, 16> kHex{
        '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'A', 'B', 'C', 'D', 'E', 'F'};
    std::string out;
    out.reserve(value.size() * 2);
    for (unsigned char c : value) {
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
            c == '-' || c == '_' || c == '.' || c == '~') {
            out.push_back(static_cast<char>(c));
        } else {
            out.push_back('%');
            out.push_back(kHex[(c >> 4) & 0x0F]);
            out.push_back(kHex[c & 0x0F]);
        }
    }
    return out;
}

std::string extract_engine_error(const std::string& resp_body, int status) {
    if (auto parsed = JsonValue::parse(resp_body)) {
        if (const auto* msg = parsed->get("message"); msg && msg->is_string()) {
            return msg->as_string();
        }
    }
    return "El motor remoto respondió con estado HTTP " + std::to_string(status);
}

bool probe_https_endpoint(HINTERNET session,
                          const wchar_t* host,
                          const wchar_t* verb,
                          const wchar_t* path,
                          DWORD& status_out,
                          DWORD& err_out) {
    status_out = 0;
    err_out = 0;
    HINTERNET connect = WinHttpConnect(session, host, INTERNET_DEFAULT_HTTPS_PORT, 0);
    if (!connect) {
        err_out = GetLastError();
        return false;
    }
    HINTERNET request = WinHttpOpenRequest(
        connect,
        verb,
        path,
        nullptr,
        WINHTTP_NO_REFERER,
        WINHTTP_DEFAULT_ACCEPT_TYPES,
        WINHTTP_FLAG_SECURE | WINHTTP_FLAG_BYPASS_PROXY_CACHE);
    if (!request) {
        err_out = GetLastError();
        WinHttpCloseHandle(connect);
        return false;
    }

    BOOL ok = WinHttpSendRequest(
        request,
        WINHTTP_NO_ADDITIONAL_HEADERS,
        0,
        WINHTTP_NO_REQUEST_DATA,
        0,
        0,
        0);
    if (ok) {
        ok = WinHttpReceiveResponse(request, nullptr);
    }
    if (!ok) {
        err_out = GetLastError();
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        return false;
    }

    DWORD status_code = 0;
    DWORD status_size = sizeof(status_code);
    if (WinHttpQueryHeaders(
            request,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &status_code,
            &status_size,
            WINHTTP_NO_HEADER_INDEX)) {
        status_out = status_code;
    } else {
        err_out = GetLastError();
    }

    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connect);
    return status_out >= 200 && status_out < 500;
}

JsonValue probe_internet_connectivity() {
    const auto t0 = std::chrono::steady_clock::now();
    HINTERNET session = WinHttpOpen(
        L"Aether/1.1 ConnectivityCheck",
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
        WINHTTP_NO_PROXY_NAME,
        WINHTTP_NO_PROXY_BYPASS,
        0);
    if (!session) {
        JsonObject res;
        res["online"] = false;
        res["latencyMs"] = 0;
        res["statusCode"] = 0;
        res["host"] = "";
        res["error"] = "No se pudo inicializar WinHTTP (" + std::to_string(GetLastError()) + ")";
        return JsonValue(std::move(res));
    }

    WinHttpSetTimeouts(session, 1800, 1800, 1800, 1800);

    DWORD status = 0;
    DWORD err = 0;
    std::string hit_host = "music.youtube.com";
    bool online = probe_https_endpoint(session, L"music.youtube.com", L"HEAD", L"/", status, err);
    if (!online) {
        WinHttpSetTimeouts(session, 1200, 1200, 1200, 1200);
        DWORD status2 = 0;
        DWORD err2 = 0;
        if (probe_https_endpoint(session, L"www.gstatic.com", L"GET", L"/generate_204", status2, err2)) {
            online = true;
            status = status2;
            err = 0;
            hit_host = "www.gstatic.com";
        } else if (err == 0) {
            err = err2;
        }
    }

    WinHttpCloseHandle(session);
    const auto elapsed_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - t0).count();

    JsonObject res;
    res["online"] = online;
    res["latencyMs"] = static_cast<int>(elapsed_ms);
    res["statusCode"] = static_cast<int>(status);
    res["host"] = online ? hit_host : "";
    res["error"] = online ? "" : ("Sin conexión a internet (WinHTTP " + std::to_string(err) + ")");
    return JsonValue(std::move(res));
}

std::string probe_local_ytdlp_path(const AppPaths& paths) {
    std::error_code ec;
    const std::array<std::filesystem::path, 3> candidates = {
        paths.localappdata_dir / L"bin" / L"yt-dlp.exe",
        paths.venv_dir / L"Scripts" / L"yt-dlp.exe",
        paths.engine_dir / L".venv" / L"Scripts" / L"yt-dlp.exe",
    };
    for (const auto& c : candidates) {
        if (std::filesystem::exists(c, ec) && std::filesystem::is_regular_file(c, ec)) {
            return path_to_utf8(c);
        }
    }
    wchar_t buf[MAX_PATH]{};
    DWORD len = SearchPathW(nullptr, L"yt-dlp.exe", nullptr, MAX_PATH, buf, nullptr);
    if (len > 0 && len < MAX_PATH) {
        return wide_to_utf8(std::wstring(buf, len));
    }
    return {};
}

}  // namespace

IpcRouter::IpcRouter(AppPaths paths,
                     ConfigStore& config,
                     LibraryScanner& library,
                     EngineManager& engine,
                     AppUpdater& app_updater,
                     std::string session_token)
    : paths_(std::move(paths)),
      config_(config),
      library_(library),
      engine_(engine),
      app_updater_(app_updater),
      session_token_(std::move(session_token)) {}

JsonValue IpcRouter::make_ok(JsonValue result) {
    JsonObject obj;
    obj["ok"] = true;
    obj["result"] = std::move(result);
    return JsonValue(std::move(obj));
}

JsonValue IpcRouter::make_error(const std::string& code, const std::string& message) {
    JsonObject err;
    err["code"] = code;
    err["message"] = message;
    JsonObject obj;
    obj["ok"] = false;
    obj["error"] = JsonValue(std::move(err));
    return JsonValue(std::move(obj));
}

JsonValue IpcRouter::handle_rpc(const std::string& method, const JsonObject& params) {
    if (method == "app.info") {
        JsonObject info;
        info["name"] = std::string(kAppName);
        info["version"] = std::string(kAppVersion);
        JsonObject brand;
        brand["name"] = std::string(kAppName);
        brand["slug"] = std::string(kAppSlug);
        brand["version"] = std::string(kAppVersion);
        brand["publisher"] = std::string(kAppPublisher);
        brand["tagline"] = std::string(kAppTagline);
        brand["githubOwner"] = std::string(kGithubRepoOwner);
        brand["githubRepo"] = std::string(kGithubRepoName);
        brand["icon"] = std::string(kBrandIconPath);
        brand["logo"] = std::string(kBrandLogoPath);
        info["brand"] = JsonValue(std::move(brand));
        info["phase"] = 1;
        info["mediaBaseUrl"] = media_base_url_;
        info["sessionToken"] = session_token_;
        info["appdataDir"] = path_to_utf8(paths_.appdata_dir);
        info["config"] = config_.get_config().to_json();
        info["engine"] = engine_.get_status();
        info["appUpdate"] = app_updater_.get_state();
        info["launchAtStartup"] = is_run_at_startup_enabled();
        JsonObject win_info;
        win_info["maximized"] = window_cbs_.is_maximized ? window_cbs_.is_maximized() : false;
        win_info["miniMode"] = window_cbs_.is_mini_mode ? window_cbs_.is_mini_mode() : false;
        win_info["miniPosition"] = window_cbs_.get_mini_position ? window_cbs_.get_mini_position() : config_.get_config().mini_position;
        info["window"] = JsonValue(std::move(win_info));
        return make_ok(JsonValue(std::move(info)));
    }

    if (method == "config.get") {
        return make_ok(config_.get_config().to_json());
    }

    if (method == "config.update") {
        AppConfig updated = config_.update_config(params);
        if (params.find("miniPosition") != params.end() && window_cbs_.set_mini_position) {
            window_cbs_.set_mini_position(updated.mini_position);
        }
        return make_ok(updated.to_json());
    }

    if (method == "library.list") {
        auto tracks = library_.get_tracks();
        JsonArray arr;
        arr.reserve(tracks.size());
        for (const auto& t : tracks) {
            arr.push_back(t.to_json());
        }
        JsonObject res;
        res["folder"] = library_.last_scanned_folder().empty()
                            ? config_.get_config().music_folder
                            : library_.last_scanned_folder();
        res["count"] = static_cast<int>(tracks.size());
        res["tracks"] = JsonValue(std::move(arr));
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "library.scan") {
        std::string folder = config_.get_config().music_folder;
        if (auto it = params.find("folder"); it != params.end() && it->second.is_string()) {
            std::string candidate = it->second.as_string();
            if (!candidate.empty()) {
                folder = candidate;
                JsonObject patch;
                patch["musicFolder"] = folder;
                config_.update_config(patch);
            }
        }
        auto tracks = library_.scan_folder(folder);
        JsonArray arr;
        arr.reserve(tracks.size());
        for (const auto& t : tracks) {
            arr.push_back(t.to_json());
        }
        JsonObject res;
        res["folder"] = folder;
        res["count"] = static_cast<int>(tracks.size());
        res["tracks"] = JsonValue(std::move(arr));
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "library.pickFolder") {
        if (!pick_folder_cb_) {
            return make_error("unavailable", "El selector nativo de carpetas solo está disponible en la app de escritorio.");
        }
        auto chosen = pick_folder_cb_();
        if (!chosen) {
            JsonObject res;
            res["cancelled"] = true;
            return make_ok(JsonValue(std::move(res)));
        }
        JsonObject patch;
        patch["musicFolder"] = *chosen;
        config_.update_config(patch);
        auto tracks = library_.scan_folder(*chosen);
        JsonArray arr;
        arr.reserve(tracks.size());
        for (const auto& t : tracks) {
            arr.push_back(t.to_json());
        }
        JsonObject res;
        res["cancelled"] = false;
        res["folder"] = *chosen;
        res["count"] = static_cast<int>(tracks.size());
        res["tracks"] = JsonValue(std::move(arr));
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "playlists.list") {
        auto lists = config_.list_playlists();
        JsonArray arr;
        arr.reserve(lists.size());
        for (const auto& pl : lists) {
            arr.push_back(pl.to_json());
        }
        JsonObject res;
        res["playlists"] = JsonValue(std::move(arr));
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "playlists.create") {
        std::string name;
        std::string desc;
        std::vector<std::string> track_ids;
        JsonArray items;
        if (auto it = params.find("name"); it != params.end() && it->second.is_string()) {
            name = it->second.as_string();
        }
        if (auto it = params.find("description"); it != params.end() && it->second.is_string()) {
            desc = it->second.as_string();
        }
        if (auto it = params.find("trackIds"); it != params.end() && it->second.is_array()) {
            for (const auto& item : *it->second.as_array()) {
                if (item.is_string()) track_ids.push_back(item.as_string());
            }
        }
        if (auto it = params.find("items"); it != params.end() && it->second.is_array()) {
            for (const auto& item : *it->second.as_array()) {
                if (item.is_object()) items.push_back(item);
            }
        }
        Playlist created = config_.create_playlist(name, desc, track_ids, items);
        return make_ok(created.to_json());
    }

    if (method == "playlists.update") {
        std::string id;
        if (auto it = params.find("id"); it != params.end() && it->second.is_string()) {
            id = it->second.as_string();
        }
        if (id.empty()) {
            return make_error("invalid_params", "Falta el campo 'id' de la playlist.");
        }
        auto updated = config_.update_playlist(id, params);
        if (!updated) {
            return make_error("not_found", "Playlist no encontrada.");
        }
        return make_ok(updated->to_json());
    }

    if (method == "playlists.touchPlayed") {
        std::string id;
        if (auto it = params.find("id"); it != params.end() && it->second.is_string()) {
            id = it->second.as_string();
        }
        if (id.empty()) {
            return make_error("invalid_params", "Falta el campo 'id' de la playlist.");
        }
        auto touched = config_.mark_playlist_played(id);
        if (!touched) {
            return make_error("not_found", "Playlist no encontrada.");
        }
        auto lists = config_.list_playlists();
        JsonArray arr;
        arr.reserve(lists.size());
        for (const auto& pl : lists) {
            arr.push_back(pl.to_json());
        }
        JsonObject res;
        res["playlist"] = touched->to_json();
        res["playlists"] = JsonValue(std::move(arr));
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "playlists.delete") {
        std::string id;
        if (auto it = params.find("id"); it != params.end() && it->second.is_string()) {
            id = it->second.as_string();
        }
        if (!config_.delete_playlist(id)) {
            return make_error("not_found", "Playlist no encontrada.");
        }
        JsonObject res;
        res["deleted"] = true;
        res["id"] = id;
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "favorites.list") {
        JsonObject res;
        res["favorites"] = JsonValue(config_.list_favorites());
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "favorites.toggle") {
        auto it = params.find("item");
        if (it == params.end() || !it->second.is_object()) {
            return make_error("invalid_params", "Falta el objeto 'item' de la pista.");
        }
        bool liked = false;
        JsonArray next = config_.toggle_favorite(it->second, liked);
        JsonObject res;
        res["liked"] = liked;
        res["favorites"] = JsonValue(std::move(next));
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "favorites.remove") {
        std::string key;
        if (auto it = params.find("key"); it != params.end() && it->second.is_string()) {
            key = it->second.as_string();
        }
        JsonObject res;
        res["favorites"] = JsonValue(config_.remove_favorite(key));
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "pulse.get") {
        return make_ok(config_.get_pulse());
    }

    if (method == "pulse.save") {
        const bool ok = config_.save_pulse(JsonValue(params));
        JsonObject res;
        res["saved"] = ok;
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "engine.status") {
        return make_ok(engine_.get_status());
    }

    if (method == "engine.restart") {
        engine_.restart_async();
        return make_ok(engine_.get_status());
    }

    if (method == "engine.checkUpdate") {
        return make_ok(engine_.trigger_update_check());
    }

    if (method == "data.export") {
        JsonValue ui_prefs{JsonObject{}};
        if (auto it = params.find("uiPrefs"); it != params.end() && it->second.is_object()) {
            ui_prefs = it->second;
        }
        std::string target_path;
        if (auto it = params.find("filePath"); it != params.end() && it->second.is_string() && !it->second.as_string().empty()) {
            target_path = it->second.as_string();
        } else if (save_backup_cb_) {
            std::time_t now = std::time(nullptr);
            std::tm tm_utc{};
            gmtime_s(&tm_utc, &now);
            char date_buf[16]{};
            std::strftime(date_buf, sizeof(date_buf), "%Y%m%d", &tm_utc);
            auto chosen = save_backup_cb_(std::string("aether-backup-") + date_buf + ".json");
            if (!chosen) {
                JsonObject res;
                res["cancelled"] = true;
                return make_ok(JsonValue(std::move(res)));
            }
            target_path = *chosen;
        } else {
            return make_error("unavailable", "El selector nativo de archivo solo está disponible en la app de escritorio.");
        }

        std::string err;
        if (!config_.export_bundle_to_file(path_from_utf8(target_path), ui_prefs, err)) {
            return make_error("export_failed", err);
        }
        JsonObject res;
        res["cancelled"] = false;
        res["path"] = target_path;
        res["playlistsCount"] = static_cast<int>(config_.list_playlists().size());
        res["favoritesCount"] = static_cast<int>(config_.list_favorites().size());
        res["artistsCount"] = static_cast<int>(config_.get_config().followed_artists.size());
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "data.import") {
        std::string mode = "merge";
        if (auto it = params.find("mode"); it != params.end() && it->second.is_string()) {
            if (it->second.as_string() == "replace") {
                mode = "replace";
            }
        }
        std::string source_path;
        if (auto it = params.find("filePath"); it != params.end() && it->second.is_string() && !it->second.as_string().empty()) {
            source_path = it->second.as_string();
        } else if (open_backup_cb_) {
            auto chosen = open_backup_cb_();
            if (!chosen) {
                JsonObject res;
                res["cancelled"] = true;
                return make_ok(JsonValue(std::move(res)));
            }
            source_path = *chosen;
        } else {
            return make_error("unavailable", "El selector nativo de archivo solo está disponible en la app de escritorio.");
        }

        auto imp = config_.import_bundle_from_file(path_from_utf8(source_path), mode == "merge");
        if (!imp.ok) {
            return make_error("import_failed", imp.error);
        }

        AppConfig updated_cfg = config_.get_config();
        if (window_cbs_.set_mini_position) {
            window_cbs_.set_mini_position(updated_cfg.mini_position);
        }

        JsonArray pl_arr;
        for (const auto& pl : config_.list_playlists()) {
            pl_arr.push_back(pl.to_json());
        }

        JsonObject res;
        res["cancelled"] = false;
        res["mode"] = mode;
        res["backupPath"] = imp.backup_path;
        res["playlistsImported"] = imp.playlists_imported;
        res["favoritesImported"] = imp.favorites_imported;
        res["artistsImported"] = imp.artists_imported;
        res["config"] = updated_cfg.to_json();
        res["playlists"] = JsonValue(std::move(pl_arr));
        res["favorites"] = JsonValue(config_.list_favorites());
        res["uiPrefs"] = imp.ui_prefs;
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "appUpdate.status") {
        return make_ok(app_updater_.get_state());
    }

    if (method == "appUpdate.check") {
        bool manual = false;
        if (auto it = params.find("manual"); it != params.end() && it->second.is_bool()) {
            manual = it->second.as_bool(false);
        }
        bool auto_apply = true;
        if (auto it = params.find("autoApply"); it != params.end() && it->second.is_bool()) {
            auto_apply = it->second.as_bool(true);
        }
        app_updater_.check_async(manual, auto_apply);
        return make_ok(app_updater_.get_state());
    }

    if (method == "appUpdate.apply") {
        bool started = app_updater_.download_and_apply_async(window_cbs_.close);
        if (!started) {
            return make_error("update_unavailable", "No hay una actualización descargable disponible.");
        }
        return make_ok(app_updater_.get_state());
    }

    if (method == "remote.search") {
        std::string query;
        if (auto it = params.find("query"); it != params.end() && it->second.is_string()) {
            query = it->second.as_string();
        }
        int64_t limit = 20;
        if (auto it = params.find("limit"); it != params.end() && it->second.is_number()) {
            limit = it->second.as_int(20);
        }
        if (query.empty()) {
            return make_error("invalid_params", "Introduce un término de búsqueda.");
        }
        int status = 0;
        std::string resp;
        std::string path = "/remote/search?q=" + url_encode(query) + "&limit=" + std::to_string(limit);
        if (!engine_.proxy_json("GET", path, "", status, resp, 20000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_search_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida del buscador remoto.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.suggestions") {
        std::string query;
        if (auto it = params.find("query"); it != params.end() && it->second.is_string()) {
            query = it->second.as_string();
        }
        int64_t limit = 5;
        if (auto it = params.find("limit"); it != params.end() && it->second.is_number()) {
            limit = it->second.as_int(5);
        }
        int status = 0;
        std::string resp;
        std::string path = "/remote/suggestions?q=" + url_encode(query) + "&limit=" + std::to_string(limit);
        if (!engine_.proxy_json("GET", path, "", status, resp, 12000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_suggestions_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de sugerencias.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.lyrics") {
        std::string video_id;
        std::string title;
        std::string artist;
        if (auto it = params.find("videoId"); it != params.end() && it->second.is_string()) {
            video_id = it->second.as_string();
        }
        if (auto it = params.find("title"); it != params.end() && it->second.is_string()) {
            title = it->second.as_string();
        }
        if (auto it = params.find("artist"); it != params.end() && it->second.is_string()) {
            artist = it->second.as_string();
        }
        int status = 0;
        std::string resp;
        std::string path = "/remote/lyrics?videoId=" + url_encode(video_id) +
                           "&title=" + url_encode(title) +
                           "&artist=" + url_encode(artist);
        if (!engine_.proxy_json("GET", path, "", status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_lyrics_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de letras.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.related") {
        std::string video_id;
        std::string title;
        std::string artist;
        int64_t limit = 15;
        if (auto it = params.find("videoId"); it != params.end() && it->second.is_string()) {
            video_id = it->second.as_string();
        }
        if (auto it = params.find("title"); it != params.end() && it->second.is_string()) {
            title = it->second.as_string();
        }
        if (auto it = params.find("artist"); it != params.end() && it->second.is_string()) {
            artist = it->second.as_string();
        }
        if (auto it = params.find("limit"); it != params.end() && it->second.is_number()) {
            limit = it->second.as_int(15);
        }
        int status = 0;
        std::string resp;
        std::string path = "/remote/related?videoId=" + url_encode(video_id) +
                           "&title=" + url_encode(title) +
                           "&artist=" + url_encode(artist) +
                           "&limit=" + std::to_string(limit);
        if (!engine_.proxy_json("GET", path, "", status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_related_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de pistas similares.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.artists") {
        JsonArray names_arr;
        if (auto it = params.find("names"); it != params.end() && it->second.is_array()) {
            for (const auto& entry : *it->second.as_array()) {
                if (entry.is_string()) {
                    names_arr.push_back(entry);
                    if (names_arr.size() >= 12) {
                        break;
                    }
                }
            }
        }
        JsonObject req_obj;
        req_obj["names"] = JsonValue(std::move(names_arr));
        int status = 0;
        std::string resp;
        if (!engine_.proxy_json("POST", "/remote/artists", JsonValue(std::move(req_obj)).dump(), status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_artists_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de artistas.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.recommendations") {
        JsonArray items_arr;
        if (auto it = params.find("items"); it != params.end() && it->second.is_array()) {
            for (const auto& entry : *it->second.as_array()) {
                if (entry.is_object()) {
                    items_arr.push_back(entry);
                    if (items_arr.size() >= 8) {
                        break;
                    }
                }
            }
        }
        JsonObject req_obj;
        req_obj["items"] = JsonValue(std::move(items_arr));
        int status = 0;
        std::string resp;
        if (!engine_.proxy_json("POST", "/remote/recommendations", JsonValue(std::move(req_obj)).dump(), status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_recommendations_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de recomendaciones.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.explore") {
        bool force_refresh = false;
        if (auto it = params.find("force"); it != params.end() && it->second.is_bool()) {
            force_refresh = it->second.as_bool(false);
        }
        int status = 0;
        std::string resp;
        std::string path = force_refresh ? "/remote/explore?force=1" : "/remote/explore";
        if (!engine_.proxy_json("GET", path, "", status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_explore_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de exploración.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.moodPlaylists") {
        std::string cat_params;
        std::string cat_title;
        int64_t limit = 12;
        if (auto it = params.find("params"); it != params.end() && it->second.is_string()) {
            cat_params = it->second.as_string();
        }
        if (auto it = params.find("title"); it != params.end() && it->second.is_string()) {
            cat_title = it->second.as_string();
        }
        if (auto it = params.find("limit"); it != params.end() && it->second.is_number()) {
            limit = it->second.as_int(12);
        }
        int status = 0;
        std::string resp;
        std::string path = "/remote/mood-playlists?params=" + url_encode(cat_params) +
                           "&title=" + url_encode(cat_title) +
                           "&limit=" + std::to_string(limit);
        if (!engine_.proxy_json("GET", path, "", status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_mood_playlists_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de playlists de género.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.playlist") {
        std::string playlist_id;
        std::string query;
        int64_t limit = 25;
        if (auto it = params.find("playlistId"); it != params.end() && it->second.is_string()) {
            playlist_id = it->second.as_string();
        }
        if (auto it = params.find("query"); it != params.end() && it->second.is_string()) {
            query = it->second.as_string();
        }
        if (auto it = params.find("limit"); it != params.end() && it->second.is_number()) {
            limit = it->second.as_int(25);
        }
        int status = 0;
        std::string resp;
        std::string path = "/remote/playlist?playlistId=" + url_encode(playlist_id) +
                           "&query=" + url_encode(query) +
                           "&limit=" + std::to_string(limit);
        if (!engine_.proxy_json("GET", path, "", status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_playlist_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de playlist temática.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.artist") {
        std::string browse_id;
        std::string name;
        if (auto it = params.find("browseId"); it != params.end() && it->second.is_string()) {
            browse_id = it->second.as_string();
        }
        if (auto it = params.find("name"); it != params.end() && it->second.is_string()) {
            name = it->second.as_string();
        }
        int status = 0;
        std::string resp;
        std::string path = "/remote/artist?browseId=" + url_encode(browse_id) +
                           "&name=" + url_encode(name);
        if (!engine_.proxy_json("GET", path, "", status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_artist_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida del perfil de artista.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.album") {
        std::string browse_id;
        if (auto it = params.find("browseId"); it != params.end() && it->second.is_string()) {
            browse_id = it->second.as_string();
        }
        if (browse_id.empty()) {
            return make_error("invalid_params", "Falta el campo 'browseId'.");
        }
        int status = 0;
        std::string resp;
        std::string path = "/remote/album?browseId=" + url_encode(browse_id);
        if (!engine_.proxy_json("GET", path, "", status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python aún no está listo.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_album_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida del álbum.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.stream") {
        std::string video_id;
        if (auto it = params.find("videoId"); it != params.end() && it->second.is_string()) {
            video_id = it->second.as_string();
        }
        if (video_id.empty()) {
            return make_error("invalid_params", "Falta el campo 'videoId'.");
        }
        JsonObject req_obj;
        req_obj["videoId"] = video_id;
        if (auto it = params.find("forceRefresh"); it != params.end() && it->second.is_bool()) {
            req_obj["forceRefresh"] = it->second.as_bool();
        }
        int status = 0;
        std::string resp;
        if (!engine_.proxy_json("POST", "/remote/stream", JsonValue(std::move(req_obj)).dump(), status, resp, 25000)) {
            return make_error("engine_unavailable", "El motor Python no está disponible.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_stream_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed || !parsed->is_object()) {
            return make_error("bad_engine_response", "Respuesta inválida del extractor de flujo.");
        }
        JsonObject out = *parsed->as_object();
        out["streamUrl"] = media_base_url_ + "/media/remote/stream/" + video_id + "?token=" + session_token_;
        return make_ok(JsonValue(std::move(out)));
    }

    if (method == "remote.download") {
        std::string video_id;
        if (auto it = params.find("videoId"); it != params.end() && it->second.is_string()) {
            video_id = it->second.as_string();
        }
        if (video_id.empty()) {
            return make_error("invalid_params", "Falta el campo 'videoId'.");
        }

        std::string target_dir = config_.get_config().music_folder;
        if (target_dir.empty()) {
            target_dir = path_to_utf8(paths_.default_music_dir);
        }
        std::error_code ec;
        std::filesystem::create_directories(path_from_utf8(target_dir), ec);

        JsonObject req_obj;
        req_obj["videoId"] = video_id;
        req_obj["targetDir"] = target_dir;
        req_obj["pauseSec"] = config_.get_config().download_pause_sec;
        if (auto it = params.find("title"); it != params.end() && it->second.is_string()) {
            req_obj["title"] = it->second.as_string();
        }
        if (auto it = params.find("artist"); it != params.end() && it->second.is_string()) {
            req_obj["artist"] = it->second.as_string();
        }

        int status = 0;
        std::string resp;
        if (!engine_.proxy_json("POST", "/remote/download", JsonValue(std::move(req_obj)).dump(), status, resp, 15000)) {
            return make_error("engine_unavailable", "El motor Python no está disponible.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_download_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida del gestor de descargas.");
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "remote.downloadStatus") {
        std::string job_id;
        if (auto it = params.find("jobId"); it != params.end() && it->second.is_string()) {
            job_id = it->second.as_string();
        }
        const std::string path = job_id.empty() ? "/remote/downloads" : ("/remote/download/" + url_encode(job_id));
        int status = 0;
        std::string resp;
        if (!engine_.proxy_json("GET", path, "", status, resp, 10000)) {
            return make_error("engine_unavailable", "El motor Python no está disponible.");
        }
        if (status < 200 || status >= 300) {
            return make_error("remote_download_status_failed", extract_engine_error(resp, status));
        }
        auto parsed = JsonValue::parse(resp);
        if (!parsed) {
            return make_error("bad_engine_response", "Respuesta inválida de estado de descarga.");
        }
        if (const auto* job = parsed->get("job"); job && job->is_object()) {
            if (const auto* st = job->get("status"); st && st->is_string() && st->as_string() == "completed") {
                std::string folder = config_.get_config().music_folder;
                if (!folder.empty()) {
                    library_.scan_folder(folder);
                }
            }
        }
        return make_ok(std::move(*parsed));
    }

    if (method == "window.minimize") {
        if (window_cbs_.minimize) window_cbs_.minimize();
        return make_ok(JsonValue(JsonObject{{"ok", true}}));
    }

    if (method == "window.toggleMaximize") {
        bool max_now = window_cbs_.toggle_maximize ? window_cbs_.toggle_maximize() : false;
        return make_ok(JsonValue(JsonObject{{"maximized", max_now}}));
    }

    if (method == "window.close") {
        if (window_cbs_.close) window_cbs_.close();
        return make_ok(JsonValue(JsonObject{{"ok", true}}));
    }

    if (method == "window.drag") {
        if (window_cbs_.begin_drag) window_cbs_.begin_drag();
        return make_ok(JsonValue(JsonObject{{"ok", true}}));
    }

    if (method == "window.setMiniMode") {
        bool enabled = false;
        if (auto it = params.find("enabled"); it != params.end() && it->second.is_bool()) {
            enabled = it->second.as_bool(false);
        } else if (window_cbs_.is_mini_mode) {
            enabled = !window_cbs_.is_mini_mode();
        }
        bool mini_now = window_cbs_.set_mini_mode ? window_cbs_.set_mini_mode(enabled) : false;
        bool max_now = window_cbs_.is_maximized ? window_cbs_.is_maximized() : false;
        std::string pos_now = window_cbs_.get_mini_position ? window_cbs_.get_mini_position() : config_.get_config().mini_position;
        JsonObject res;
        res["miniMode"] = mini_now;
        res["maximized"] = max_now;
        res["miniPosition"] = pos_now;
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "window.setMiniExpanded") {
        bool expanded = false;
        if (auto it = params.find("expanded"); it != params.end() && it->second.is_bool()) {
            expanded = it->second.as_bool(false);
        }
        bool expanded_now = window_cbs_.set_mini_expanded ? window_cbs_.set_mini_expanded(expanded) : false;
        JsonObject res;
        res["miniExpanded"] = expanded_now;
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "window.setMiniPosition") {
        std::string raw_pos = "top";
        if (auto it = params.find("position"); it != params.end() && it->second.is_string()) {
            raw_pos = it->second.as_string();
        }
        std::string norm_pos = (raw_pos == "left" || raw_pos == "right") ? raw_pos : "top";
        JsonObject patch;
        patch["miniPosition"] = norm_pos;
        AppConfig updated = config_.update_config(patch);
        std::string applied = window_cbs_.set_mini_position
                                  ? window_cbs_.set_mini_position(updated.mini_position)
                                  : updated.mini_position;
        JsonObject res;
        res["miniPosition"] = applied;
        res["miniMode"] = window_cbs_.is_mini_mode ? window_cbs_.is_mini_mode() : false;
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "system.logBoot") {
        std::string stage;
        std::string detail;
        if (auto it = params.find("stage"); it != params.end() && it->second.is_string()) {
            stage = it->second.as_string();
        }
        if (auto it = params.find("detail"); it != params.end() && it->second.is_string()) {
            detail = it->second.as_string();
        }
        engine_.append_log("[ui-boot] " + (stage.empty() ? "event" : stage) + (detail.empty() ? "" : (": " + detail)));
        return make_ok(JsonValue(JsonObject{{"ok", true}}));
    }

    if (method == "system.checkConnectivity") {
        return make_ok(probe_internet_connectivity());
    }

    if (method == "system.checkStartupReadiness") {
        JsonValue net = probe_internet_connectivity();
        JsonValue eng = engine_.get_status();

        const bool online = net.get("online") && net.get("online")->as_bool(false);
        const int latency_ms = net.get("latencyMs") ? static_cast<int>(net.get("latencyMs")->as_int(0)) : 0;
        const std::string net_err = (net.get("error") && net.get("error")->is_string())
                                        ? net.get("error")->as_string()
                                        : "";

        const bool eng_ready = eng.get("ready") && eng.get("ready")->as_bool(false);
        const std::string eng_state = (eng.get("state") && eng.get("state")->is_string())
                                          ? eng.get("state")->as_string()
                                          : "starting";

        std::string ytdlp_path;
        std::string ytdlp_status = "pending";
        std::string ytdlp_msg;
        if (const auto* upd = eng.get("updater"); upd && upd->is_object()) {
            if (const auto* bp = upd->get("binary_path"); bp && bp->is_string()) {
                ytdlp_path = bp->as_string();
            }
            if (const auto* st = upd->get("status"); st && st->is_string()) {
                ytdlp_status = st->as_string();
            }
            if (const auto* msg = upd->get("message"); msg && msg->is_string()) {
                ytdlp_msg = msg->as_string();
            }
        }
        if (ytdlp_path.empty()) {
            ytdlp_path = probe_local_ytdlp_path(paths_);
        }

        std::error_code ec;
        const bool ytdlp_file_ok = !ytdlp_path.empty() &&
                                   std::filesystem::exists(path_from_utf8(ytdlp_path), ec);
        const bool ytdlp_available = ytdlp_file_ok && (ytdlp_status != "not_found");

        JsonObject res;
        res["online"] = online;
        res["latencyMs"] = latency_ms;
        res["networkError"] = net_err;
        res["engineReady"] = eng_ready;
        res["engineState"] = eng_state;
        res["ytDlpAvailable"] = ytdlp_available;
        res["ytDlpPath"] = ytdlp_path;
        res["ytDlpStatus"] = ytdlp_status;
        res["ytDlpMessage"] = ytdlp_msg;
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "system.getStartup") {
        JsonObject res;
        res["enabled"] = is_run_at_startup_enabled();
        return make_ok(JsonValue(std::move(res)));
    }

    if (method == "system.setStartup") {
        bool enabled = false;
        if (auto it = params.find("enabled"); it != params.end() && it->second.is_bool()) {
            enabled = it->second.as_bool(false);
        }
        if (!set_run_at_startup(enabled)) {
            return make_error("startup_registry_failed", "No se pudo actualizar la configuración de inicio en Windows.");
        }
        JsonObject res;
        res["enabled"] = is_run_at_startup_enabled();
        return make_ok(JsonValue(std::move(res)));
    }

    return make_error("method_not_found", "Método RPC desconocido: " + method);
}

std::string IpcRouter::handle_raw_envelope(std::string_view raw_json) {
    auto parsed = JsonValue::parse(raw_json);
    if (!parsed || !parsed->is_object()) {
        JsonObject resp;
        resp["id"] = nullptr;
        resp["type"] = "response";
        resp["ok"] = false;
        JsonObject err;
        err["code"] = "bad_json";
        err["message"] = "Mensaje JSON inválido";
        resp["error"] = JsonValue(std::move(err));
        return JsonValue(std::move(resp)).dump();
    }

    JsonValue req_id(nullptr);
    if (const auto* id_v = parsed->get("id")) {
        req_id = *id_v;
    }

    std::string method;
    if (const auto* m = parsed->get("method"); m && m->is_string()) {
        method = m->as_string();
    }
    JsonObject params;
    if (const auto* p = parsed->get("params"); p && p->is_object()) {
        params = *p->as_object();
    }

    JsonValue core_resp = handle_rpc(method, params);
    JsonObject envelope;
    envelope["id"] = std::move(req_id);
    envelope["type"] = "response";
    if (const auto* ok = core_resp.get("ok")) {
        envelope["ok"] = *ok;
    }
    if (const auto* result = core_resp.get("result")) {
        envelope["result"] = *result;
    }
    if (const auto* err = core_resp.get("error")) {
        envelope["error"] = *err;
    }
    return JsonValue(std::move(envelope)).dump();
}

}  // namespace aether
