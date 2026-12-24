#include "aether/app_updater.hpp"
#include "aether/utf8_util.hpp"
#include "aether/version.hpp"

#include <windows.h>
#include <winhttp.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <tuple>
#include <vector>

namespace aether {

namespace {

std::string utc_now_iso() {
    auto now = std::chrono::system_clock::now();
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    std::tm tm_utc{};
    gmtime_s(&tm_utc, &t);
    char buf[32]{};
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
    return std::string(buf);
}

void append_updater_log(const std::filesystem::path& logs_dir, const std::string& message) {
    std::error_code ec;
    std::filesystem::create_directories(logs_dir, ec);
    std::ofstream out(logs_dir / L"updater.log", std::ios::binary | std::ios::app);
    if (!out.is_open()) {
        return;
    }
    out << utc_now_iso() << " " << message << "\n";
}

bool verify_pe_magic_header(const std::filesystem::path& file_path) {
    std::ifstream in(file_path, std::ios::binary);
    if (!in.is_open()) {
        return false;
    }
    char magic[2]{};
    in.read(magic, 2);
    return in.gcount() == 2 && magic[0] == 'M' && magic[1] == 'Z';
}

std::string strip_version_prefix(std::string_view raw) {
    size_t start = 0;
    while (start < raw.size() && std::isspace(static_cast<unsigned char>(raw[start]))) {
        ++start;
    }
    if (start < raw.size() && (raw[start] == 'v' || raw[start] == 'V')) {
        ++start;
    }
    size_t end = start;
    while (end < raw.size() && raw[end] != '-' && raw[end] != '+' &&
           !std::isspace(static_cast<unsigned char>(raw[end]))) {
        ++end;
    }
    return std::string(raw.substr(start, end - start));
}

std::tuple<int, int, int> parse_semver_tuple(std::string_view raw) {
    std::string clean = strip_version_prefix(raw);
    std::array<int, 3> parts{0, 0, 0};
    size_t idx = 0;
    size_t pos = 0;
    while (idx < 3 && pos < clean.size()) {
        int val = 0;
        bool any = false;
        while (pos < clean.size() && std::isdigit(static_cast<unsigned char>(clean[pos]))) {
            val = val * 10 + (clean[pos] - '0');
            ++pos;
            any = true;
        }
        if (any) {
            parts[idx] = val;
        }
        ++idx;
        if (pos < clean.size() && clean[pos] == '.') {
            ++pos;
        } else {
            break;
        }
    }
    return {parts[0], parts[1], parts[2]};
}

int compare_semver(std::string_view a, std::string_view b) {
    const auto ta = parse_semver_tuple(a);
    const auto tb = parse_semver_tuple(b);
    if (ta < tb) return -1;
    if (ta > tb) return 1;
    return 0;
}

bool is_allowed_github_url(const std::wstring& url) {
    URL_COMPONENTS uc{};
    uc.dwStructSize = sizeof(uc);
    wchar_t host[256]{};
    uc.lpszHostName = host;
    uc.dwHostNameLength = static_cast<DWORD>(std::size(host));
    if (!WinHttpCrackUrl(url.c_str(), static_cast<DWORD>(url.size()), 0, &uc)) {
        return false;
    }
    if (uc.nScheme != INTERNET_SCHEME_HTTPS) {
        return false;
    }
    std::string h = ascii_lower(wide_to_utf8(std::wstring(uc.lpszHostName, uc.dwHostNameLength)));
    return h == "github.com" ||
           (h.size() > 11 && h.ends_with(".github.com")) ||
           h == "githubusercontent.com" ||
           (h.size() > 22 && h.ends_with(".githubusercontent.com"));
}

std::string sanitize_tag_for_path(const std::string& tag) {
    std::string out;
    out.reserve(tag.size());
    for (char c : tag) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
            (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '_') {
            out.push_back(c);
        }
    }
    return out.empty() ? "latest" : out;
}

bool crack_https_url(const std::wstring& url,
                     std::wstring& host_out,
                     INTERNET_PORT& port_out,
                     std::wstring& path_out) {
    URL_COMPONENTS uc{};
    uc.dwStructSize = sizeof(uc);
    wchar_t host[256]{};
    wchar_t path[4096]{};
    wchar_t extra[2048]{};
    uc.lpszHostName = host;
    uc.dwHostNameLength = static_cast<DWORD>(std::size(host));
    uc.lpszUrlPath = path;
    uc.dwUrlPathLength = static_cast<DWORD>(std::size(path));
    uc.lpszExtraInfo = extra;
    uc.dwExtraInfoLength = static_cast<DWORD>(std::size(extra));
    if (!WinHttpCrackUrl(url.c_str(), static_cast<DWORD>(url.size()), 0, &uc)) {
        return false;
    }
    if (uc.nScheme != INTERNET_SCHEME_HTTPS) {
        return false;
    }
    host_out.assign(uc.lpszHostName, uc.dwHostNameLength);
    port_out = uc.nPort ? uc.nPort : INTERNET_DEFAULT_HTTPS_PORT;
    path_out.assign(uc.lpszUrlPath, uc.dwUrlPathLength);
    if (uc.dwExtraInfoLength > 0) {
        path_out.append(uc.lpszExtraInfo, uc.dwExtraInfoLength);
    }
    if (path_out.empty()) {
        path_out = L"/";
    }
    return true;
}

bool query_location_header(HINTERNET request, std::wstring& location_out) {
    DWORD needed = 0;
    WinHttpQueryHeaders(request, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX, nullptr, &needed, WINHTTP_NO_HEADER_INDEX);
    if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || needed == 0) {
        return false;
    }
    std::wstring buf(needed / sizeof(wchar_t) + 2, L'\0');
    if (!WinHttpQueryHeaders(request, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX, buf.data(), &needed, WINHTTP_NO_HEADER_INDEX)) {
        return false;
    }
    buf.resize(wcslen(buf.c_str()));
    location_out = std::move(buf);
    return !location_out.empty();
}

}  // namespace

AppUpdater::AppUpdater(AppPaths paths) : paths_(std::move(paths)) {}

AppUpdater::~AppUpdater() {
    stop();
}

int AppUpdater::compare_versions(std::string_view a, std::string_view b) {
    return compare_semver(a, b);
}

void AppUpdater::log_event(const std::string& message) const {
    append_updater_log(paths_.logs_dir, message);
}

void AppUpdater::set_event_emitter(EventEmitter emitter) {
    std::lock_guard lock(mutex_);
    emitter_ = std::move(emitter);
}

void AppUpdater::set_close_callback(std::function<void()> close_cb) {
    std::lock_guard lock(mutex_);
    close_cb_ = std::move(close_cb);
}

void AppUpdater::join_worker_if_done() {
    if (worker_.joinable() && !busy_.load()) {
        worker_.join();
    }
}

void AppUpdater::stop() {
    cancel_requested_.store(true);
    if (worker_.joinable()) {
        worker_.join();
    }
}

JsonValue AppUpdater::build_state_locked() const {
    JsonObject obj;
    obj["status"] = status_;
    obj["currentVersion"] = std::string(kAppVersion);
    obj["latestVersion"] = latest_version_;
    obj["tagName"] = tag_name_;
    obj["releaseNotes"] = release_notes_;
    obj["releaseUrl"] = release_url_;
    obj["assetName"] = asset_name_;
    obj["assetUrl"] = asset_url_;
    obj["assetSize"] = static_cast<double>(asset_size_);
    obj["progress"] = progress_;
    obj["downloadedBytes"] = static_cast<double>(downloaded_bytes_);
    obj["totalBytes"] = static_cast<double>(total_bytes_);
    obj["message"] = message_;
    obj["checkedAt"] = checked_at_;
    obj["manual"] = manual_;
    obj["isDevBuild"] = is_dev_build_;
    return JsonValue(std::move(obj));
}

JsonValue AppUpdater::get_state() const {
    std::lock_guard lock(mutex_);
    return build_state_locked();
}

void AppUpdater::emit_state() {
    EventEmitter cb;
    JsonValue snap{JsonObject{}};
    {
        std::lock_guard lock(mutex_);
        cb = emitter_;
        snap = build_state_locked();
    }
    if (cb) {
        cb("appUpdate.state", snap);
    }
}

void AppUpdater::set_terminal_state(const std::string& status,
                                    const std::string& message,
                                    bool manual,
                                    bool is_dev_build) {
    EventEmitter cb;
    JsonValue snap{JsonObject{}};
    {
        std::lock_guard lock(mutex_);
        status_ = status;
        message_ = message;
        manual_ = manual;
        is_dev_build_ = is_dev_build;
        progress_ = 0;
        if (status != "available") {
            asset_url_.clear();
            asset_name_.clear();
            asset_size_ = 0;
        }
        checked_at_ = utc_now_iso();
        cb = emitter_;
        snap = build_state_locked();
    }
    busy_.store(false);
    if (cb) {
        cb("appUpdate.state", snap);
    }
}

bool AppUpdater::check_async(bool manual, bool auto_apply) {
    if (busy_.exchange(true)) {
        return false;
    }
    cancel_requested_.store(false);
    if (worker_.joinable()) {
        worker_.join();
    }
    {
        std::lock_guard lock(mutex_);
        status_ = "checking";
        manual_ = manual;
        is_dev_build_ = false;
        progress_ = 0;
        message_ = "Buscando actualizaciones en GitHub...";
        checked_at_ = utc_now_iso();
    }
    emit_state();
    log_event("[check] started manual=" + std::string(manual ? "true" : "false") +
              " autoApply=" + std::string(auto_apply ? "true" : "false") +
              " current=" + std::string(kAppVersion));
    worker_ = std::thread(&AppUpdater::run_check_worker, this, manual, auto_apply);
    return true;
}

void AppUpdater::run_check_worker(bool manual, bool auto_apply) {
    struct CheckGuard {
        AppUpdater* self;
        bool manual_flag;
        bool finalized = false;
        ~CheckGuard() {
            if (!finalized) {
                self->log_event("[check] ERROR: worker exited unexpectedly");
                self->set_terminal_state(
                    "error",
                    "La comprobación de actualizaciones terminó de forma inesperada.",
                    manual_flag,
                    false);
            }
            self->busy_.store(false);
        }
    } guard{this, manual, false};

    auto finish_terminal = [&](const std::string& st, const std::string& msg, bool dev_build = false) {
        log_event("[check] terminal status=" + st + " dev=" + (dev_build ? "true" : "false") + " msg=\"" + msg + "\"");
        guard.finalized = true;
        set_terminal_state(st, msg, manual, dev_build);
    };

    const std::wstring ua = L"Aether-Updater/" + utf8_to_wide(kAppVersion);
    HINTERNET session = WinHttpOpen(
        ua.c_str(),
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
        WINHTTP_NO_PROXY_NAME,
        WINHTTP_NO_PROXY_BYPASS,
        0);
    if (!session) {
        finish_terminal("error", "No se pudo inicializar la conexión HTTPS para buscar actualizaciones.");
        return;
    }

    // Explicit short WinHTTP timeouts (resolve, connect, send, receive = 4s)
    WinHttpSetTimeouts(session, 4000, 4000, 4000, 4000);

    HINTERNET connect = WinHttpConnect(session, L"api.github.com", INTERNET_DEFAULT_HTTPS_PORT, 0);
    if (!connect) {
        WinHttpCloseHandle(session);
        finish_terminal("error", "No se pudo conectar con GitHub Releases.");
        return;
    }

    const std::wstring path = L"/repos/" + utf8_to_wide(kGithubRepoOwner) + L"/" +
                              utf8_to_wide(kGithubRepoName) + L"/releases/latest";
    HINTERNET request = WinHttpOpenRequest(
        connect,
        L"GET",
        path.c_str(),
        nullptr,
        WINHTTP_NO_REFERER,
        WINHTTP_DEFAULT_ACCEPT_TYPES,
        WINHTTP_FLAG_SECURE | WINHTTP_FLAG_BYPASS_PROXY_CACHE);
    if (!request) {
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        finish_terminal("error", "No se pudo preparar la consulta a GitHub Releases.");
        return;
    }

    const std::wstring headers =
        L"User-Agent: Aether-Updater/" + utf8_to_wide(kAppVersion) + L"\r\n"
        L"Accept: application/vnd.github+json\r\n"
        L"X-GitHub-Api-Version: 2022-11-28\r\n";
    BOOL ok = WinHttpSendRequest(
        request,
        headers.c_str(),
        static_cast<DWORD>(-1),
        WINHTTP_NO_REQUEST_DATA,
        0,
        0,
        0);
    if (ok) {
        ok = WinHttpReceiveResponse(request, nullptr);
    }

    if (!ok || cancel_requested_.load()) {
        DWORD win_err = GetLastError();
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        if (cancel_requested_.load()) {
            finish_terminal("error", "Comprobación cancelada.");
        } else if (win_err == ERROR_WINHTTP_TIMEOUT) {
            finish_terminal("error", "Tiempo agotado al comprobar actualizaciones en GitHub.");
        } else {
            finish_terminal("error", "Sin conexión al comprobar actualizaciones en GitHub.");
        }
        return;
    }

    DWORD status_code = 0;
    DWORD status_size = sizeof(status_code);
    WinHttpQueryHeaders(
        request,
        WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_HEADER_NAME_BY_INDEX,
        &status_code,
        &status_size,
        WINHTTP_NO_HEADER_INDEX);

    std::string body;
    DWORD avail = 0;
    bool timed_out_read = false;
    const auto read_deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(4500);
    while (!cancel_requested_.load() && WinHttpQueryDataAvailable(request, &avail) && avail > 0) {
        if (std::chrono::steady_clock::now() > read_deadline) {
            timed_out_read = true;
            break;
        }
        if (body.size() > 512 * 1024) break;
        std::vector<char> chunk(std::min<DWORD>(avail, 16384));
        DWORD read_bytes = 0;
        if (!WinHttpReadData(request, chunk.data(), static_cast<DWORD>(chunk.size()), &read_bytes) || read_bytes == 0) {
            break;
        }
        body.append(chunk.data(), read_bytes);
    }

    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connect);
    WinHttpCloseHandle(session);

    if (cancel_requested_.load()) {
        finish_terminal("error", "Comprobación cancelada.");
        return;
    }

    if (timed_out_read) {
        finish_terminal("error", "Tiempo agotado leyendo respuesta de GitHub Releases.");
        return;
    }

    if (status_code == 403 || status_code == 429) {
        finish_terminal("error", "Límite de consultas de GitHub alcanzado; inténtalo más tarde.");
        return;
    }

    if (status_code == 404) {
        finish_terminal("up_to_date", "No hay versiones publicadas todavía.");
        return;
    }

    if (status_code != 200) {
        finish_terminal("error", "GitHub respondió con estado HTTP " + std::to_string(status_code) + ".");
        return;
    }

    auto parsed = JsonValue::parse(body);
    if (!parsed || !parsed->is_object()) {
        finish_terminal("error", "Respuesta inválida de GitHub Releases.");
        return;
    }

    std::string tag;
    if (const auto* tv = parsed->get("tag_name"); tv && tv->is_string()) {
        tag = tv->as_string();
    }
    const std::string latest_ver = strip_version_prefix(tag);
    if (latest_ver.empty()) {
        finish_terminal("error", "Respuesta de GitHub Releases sin etiqueta de versión.");
        return;
    }

    std::string html_url;
    if (const auto* hv = parsed->get("html_url"); hv && hv->is_string()) {
        html_url = hv->as_string();
    }
    std::string notes;
    if (const auto* bv = parsed->get("body"); bv && bv->is_string()) {
        notes = bv->as_string();
        if (notes.size() > 500) {
            notes.resize(500);
            notes += "...";
        }
    }

    std::string chosen_name;
    std::string chosen_url;
    int64_t chosen_size = 0;

    if (const auto* assets = parsed->get("assets"); assets && assets->is_array()) {
        for (const auto& asset : *assets->as_array()) {
            if (!asset.is_object()) continue;
            std::string name = (asset.get("name") && asset.get("name")->is_string()) ? asset.get("name")->as_string() : "";
            std::string dl_url = (asset.get("browser_download_url") && asset.get("browser_download_url")->is_string())
                                     ? asset.get("browser_download_url")->as_string()
                                     : "";
            int64_t sz = (asset.get("size") && asset.get("size")->is_number()) ? asset.get("size")->as_int(0) : 0;
            std::string lower_name = ascii_lower(name);
            if (lower_name == "installaether.exe") {
                chosen_name = name;
                chosen_url = dl_url;
                chosen_size = sz;
                break;
            }
            if (chosen_url.empty() && lower_name.ends_with(".exe")) {
                chosen_name = name;
                chosen_url = dl_url;
                chosen_size = sz;
            }
        }
    }

    const int cmp = compare_semver(latest_ver, kAppVersion);
    log_event("[check] http=" + std::to_string(status_code) +
              " local=" + std::string(kAppVersion) +
              " remote=" + latest_ver +
              " tag=" + tag +
              " cmp=" + std::to_string(cmp) +
              " asset=" + (chosen_name.empty() ? "none" : chosen_name));
    bool should_auto_download = false;
    std::function<void()> close_cb_snapshot;
    {
        std::lock_guard lock(mutex_);
        tag_name_ = tag;
        latest_version_ = latest_ver;
        release_url_ = html_url;
        release_notes_ = notes;
        manual_ = manual;
        progress_ = 0;
        checked_at_ = utc_now_iso();
        if (cmp > 0) {
            status_ = "available";
            is_dev_build_ = false;
            asset_name_ = chosen_name;
            asset_url_ = chosen_url;
            asset_size_ = chosen_size;
            close_cb_snapshot = close_cb_;
            const bool valid_url = !chosen_url.empty() && is_allowed_github_url(utf8_to_wide(chosen_url));
            if (auto_apply && valid_url && close_cb_snapshot && !auto_apply_attempted_.exchange(true)) {
                should_auto_download = true;
                message_ = "Nueva versión v" + latest_ver + " detectada. Descargando automáticamente...";
            } else {
                message_ = !chosen_url.empty()
                               ? ("Nueva versión v" + latest_ver + " disponible para instalar.")
                               : ("Nueva versión v" + latest_ver + " disponible en GitHub (sin instalador .exe adjunto).");
            }
        } else if (cmp < 0) {
            status_ = "up_to_date";
            is_dev_build_ = true;
            asset_name_.clear();
            asset_url_.clear();
            asset_size_ = 0;
            message_ = "Al día (versión de desarrollo v" + std::string(kAppVersion) + " · publicada " + tag + ").";
        } else {
            status_ = "up_to_date";
            is_dev_build_ = false;
            asset_name_.clear();
            asset_url_.clear();
            asset_size_ = 0;
            message_ = "Tienes la última versión (v" + std::string(kAppVersion) + ").";
        }
    }

    if (should_auto_download) {
        log_event("[auto-update] newer release detected tag=" + tag + "; starting automatic download");
        emit_state();
        {
            std::lock_guard lock(mutex_);
            status_ = "downloading";
            progress_ = 0;
            downloaded_bytes_ = 0;
            total_bytes_ = chosen_size;
            message_ = "Descargando actualización " + tag + " automáticamente...";
        }
        guard.finalized = true;
        emit_state();
        run_download_worker(close_cb_snapshot);
        return;
    }

    guard.finalized = true;
    busy_.store(false);
    emit_state();
}

bool AppUpdater::download_and_apply_async(std::function<void()> request_close) {
    bool bad_url = false;
    {
        std::lock_guard lock(mutex_);
        if (status_ != "available" || asset_url_.empty()) {
            return false;
        }
        if (!is_allowed_github_url(utf8_to_wide(asset_url_))) {
            status_ = "error";
            message_ = "URL de descarga no permitida por seguridad.";
            bad_url = true;
        }
    }
    if (bad_url) {
        emit_state();
        return false;
    }
    if (busy_.exchange(true)) {
        return false;
    }
    cancel_requested_.store(false);
    if (worker_.joinable()) {
        worker_.join();
    }
    {
        std::lock_guard lock(mutex_);
        status_ = "downloading";
        progress_ = 0;
        downloaded_bytes_ = 0;
        total_bytes_ = asset_size_;
        message_ = "Iniciando descarga de " + (asset_name_.empty() ? "installaether.exe" : asset_name_) + "...";
    }
    emit_state();
    worker_ = std::thread(&AppUpdater::run_download_worker, this, std::move(request_close));
    return true;
}

void AppUpdater::run_download_worker(std::function<void()> request_close) {
    struct BusyGuard {
        std::atomic<bool>& flag;
        ~BusyGuard() { flag.store(false); }
    } guard{busy_};

    std::string start_url;
    std::string tag;
    std::string asset_name;
    int64_t expected_size = 0;
    {
        std::lock_guard lock(mutex_);
        start_url = asset_url_;
        tag = tag_name_;
        asset_name = asset_name_.empty() ? "installaether.exe" : asset_name_;
        expected_size = asset_size_;
    }

    auto fail = [&](const std::string& msg) {
        log_event("[download] ERROR: " + msg);
        {
            std::lock_guard lock(mutex_);
            status_ = "error";
            message_ = msg;
        }
        guard.flag.store(false);
        emit_state();
    };

    auto cancel_terminal = [&]() {
        log_event("[download] CANCELLED");
        {
            std::lock_guard lock(mutex_);
            status_ = "cancelled";
            progress_ = 0;
            message_ = "Actualización cancelada.";
        }
        guard.flag.store(false);
        emit_state();
    };

    wchar_t temp_base[MAX_PATH]{};
    if (GetTempPathW(MAX_PATH, temp_base) == 0) {
        fail("No se pudo acceder a la carpeta temporal.");
        return;
    }
    std::filesystem::path update_dir = std::filesystem::path(temp_base) / utf8_to_wide("aether-update-" + sanitize_tag_for_path(tag));
    std::error_code ec;
    std::filesystem::create_directories(update_dir, ec);
    std::filesystem::path dest_exe = update_dir / utf8_to_wide(asset_name);
    std::filesystem::path part_exe = dest_exe;
    part_exe += L".part";
    std::filesystem::remove(part_exe, ec);
    log_event("[download] started tag=" + tag + " asset=" + asset_name +
              " expectedBytes=" + std::to_string(expected_size));

    std::wstring ua = L"Aether-Updater/" + utf8_to_wide(kAppVersion);
    HINTERNET session = WinHttpOpen(
        ua.c_str(),
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
        WINHTTP_NO_PROXY_NAME,
        WINHTTP_NO_PROXY_BYPASS,
        0);
    if (!session) {
        fail("No se pudo inicializar WinHTTP para la descarga.");
        return;
    }
    WinHttpSetTimeouts(session, 5000, 8000, 10000, 30000);

    std::wstring current_url = utf8_to_wide(start_url);
    HINTERNET connect = nullptr;
    HINTERNET request = nullptr;
    DWORD status_code = 0;

    for (int hop = 0; hop < 6; ++hop) {
        if (cancel_requested_.load()) {
            WinHttpCloseHandle(session);
            std::filesystem::remove(part_exe, ec);
            cancel_terminal();
            return;
        }
        if (!is_allowed_github_url(current_url)) {
            WinHttpCloseHandle(session);
            fail("Redirección bloqueada: dominio no permitido.");
            return;
        }

        std::wstring host;
        INTERNET_PORT port = INTERNET_DEFAULT_HTTPS_PORT;
        std::wstring path;
        if (!crack_https_url(current_url, host, port, path)) {
            WinHttpCloseHandle(session);
            fail("URL de descarga inválida.");
            return;
        }

        connect = WinHttpConnect(session, host.c_str(), port, 0);
        if (!connect) {
            WinHttpCloseHandle(session);
            fail("Error al conectar con el servidor de descarga.");
            return;
        }

        request = WinHttpOpenRequest(
            connect,
            L"GET",
            path.c_str(),
            nullptr,
            WINHTTP_NO_REFERER,
            WINHTTP_DEFAULT_ACCEPT_TYPES,
            WINHTTP_FLAG_SECURE | WINHTTP_FLAG_BYPASS_PROXY_CACHE);
        if (!request) {
            WinHttpCloseHandle(connect);
            WinHttpCloseHandle(session);
            fail("Error al abrir la solicitud de descarga.");
            return;
        }

        DWORD redirect_disable = WINHTTP_DISABLE_REDIRECTS;
        WinHttpSetOption(request, WINHTTP_OPTION_DISABLE_FEATURE, &redirect_disable, sizeof(redirect_disable));

        BOOL ok = WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0);
        if (ok) {
            ok = WinHttpReceiveResponse(request, nullptr);
        }
        if (!ok) {
            WinHttpCloseHandle(request);
            WinHttpCloseHandle(connect);
            WinHttpCloseHandle(session);
            fail("Se interrumpió la conexión durante la descarga.");
            return;
        }

        DWORD sc_size = sizeof(status_code);
        status_code = 0;
        WinHttpQueryHeaders(
            request,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &status_code,
            &sc_size,
            WINHTTP_NO_HEADER_INDEX);

        if (status_code == 301 || status_code == 302 || status_code == 303 ||
            status_code == 307 || status_code == 308) {
            std::wstring next_loc;
            bool has_loc = query_location_header(request, next_loc);
            WinHttpCloseHandle(request);
            WinHttpCloseHandle(connect);
            request = nullptr;
            connect = nullptr;
            if (!has_loc) {
                WinHttpCloseHandle(session);
                fail("Redirección de descarga sin destino válido.");
                return;
            }
            log_event("[download] redirect hop=" + std::to_string(hop + 1));
            current_url = std::move(next_loc);
            continue;
        }
        break;
    }

    if (!request || status_code != 200) {
        if (request) WinHttpCloseHandle(request);
        if (connect) WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        fail("No se pudo descargar el instalador (HTTP " + std::to_string(status_code) + ").");
        return;
    }

    DWORD content_len = 0;
    DWORD cl_size = sizeof(content_len);
    if (WinHttpQueryHeaders(
            request,
            WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &content_len,
            &cl_size,
            WINHTTP_NO_HEADER_INDEX) && content_len > 0) {
        expected_size = static_cast<int64_t>(content_len);
    }

    std::ofstream out(part_exe, std::ios::binary | std::ios::trunc);
    if (!out.is_open()) {
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        fail("No se pudo guardar el instalador en %TEMP%.");
        return;
    }

    std::vector<char> io_buf(32 * 1024);
    int64_t total_read = 0;
    auto last_emit = std::chrono::steady_clock::now();

    while (!cancel_requested_.load()) {
        DWORD avail = 0;
        if (!WinHttpQueryDataAvailable(request, &avail)) {
            out.close();
            WinHttpCloseHandle(request);
            WinHttpCloseHandle(connect);
            WinHttpCloseHandle(session);
            std::filesystem::remove(part_exe, ec);
            fail("Error al recibir datos de la actualización.");
            return;
        }
        if (avail == 0) {
            break;
        }
        DWORD to_read = static_cast<DWORD>(std::min<size_t>(avail, io_buf.size()));
        DWORD got = 0;
        if (!WinHttpReadData(request, io_buf.data(), to_read, &got)) {
            out.close();
            WinHttpCloseHandle(request);
            WinHttpCloseHandle(connect);
            WinHttpCloseHandle(session);
            std::filesystem::remove(part_exe, ec);
            fail("Fallo de lectura durante la descarga de la actualización.");
            return;
        }
        if (got == 0) {
            break;
        }
        out.write(io_buf.data(), static_cast<std::streamsize>(got));
        if (!out.good()) {
            out.close();
            WinHttpCloseHandle(request);
            WinHttpCloseHandle(connect);
            WinHttpCloseHandle(session);
            std::filesystem::remove(part_exe, ec);
            fail("Error de escritura en disco al descargar la actualización.");
            return;
        }
        total_read += got;

        auto now = std::chrono::steady_clock::now();
        if (std::chrono::duration_cast<std::chrono::milliseconds>(now - last_emit).count() >= 150) {
            last_emit = now;
            int pct = (expected_size > 0)
                          ? static_cast<int>(std::clamp<int64_t>((total_read * 100) / expected_size, 0, 99))
                          : 0;
            {
                std::lock_guard lock(mutex_);
                downloaded_bytes_ = total_read;
                total_bytes_ = expected_size;
                progress_ = pct;
                message_ = expected_size > 0
                               ? ("Descargando actualización (" + std::to_string(pct) + "%)...")
                               : "Descargando actualización...";
            }
            emit_state();
        }
    }

    out.close();
    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connect);
    WinHttpCloseHandle(session);

    if (cancel_requested_.load()) {
        std::filesystem::remove(part_exe, ec);
        cancel_terminal();
        return;
    }

    if (total_read < 100 * 1024 || (expected_size > 0 && total_read != expected_size)) {
        log_event("[download] size mismatch totalRead=" + std::to_string(total_read) +
                  " expected=" + std::to_string(expected_size));
        std::filesystem::remove(part_exe, ec);
        fail("La descarga quedó incompleta. Inténtalo de nuevo.");
        return;
    }

    if (!verify_pe_magic_header(part_exe)) {
        log_event("[download] invalid PE header (expected MZ)");
        std::filesystem::remove(part_exe, ec);
        fail("El instalador descargado no es un ejecutable válido de Windows.");
        return;
    }

    std::filesystem::remove(dest_exe, ec);
    ec.clear();
    std::filesystem::rename(part_exe, dest_exe, ec);
    if (ec) {
        std::filesystem::remove(part_exe, ec);
        fail("No se pudo finalizar el archivo del instalador descargado.");
        return;
    }
    log_event("[download] verified OK totalBytes=" + std::to_string(total_read) +
              " peMagic=MZ file=" + asset_name);

    {
        std::lock_guard lock(mutex_);
        status_ = "installing";
        progress_ = 100;
        downloaded_bytes_ = total_read;
        total_bytes_ = expected_size > 0 ? expected_size : total_read;
        message_ = "Instalando actualización y reiniciando Aether...";
    }
    emit_state();

    std::wostringstream cmd;
    cmd << L"\"" << dest_exe.wstring() << L"\" "
        << L"--silent --relaunch "
        << L"--wait-pid=" << GetCurrentProcessId() << L" "
        << L"--dir=\"" << paths_.exe_dir.wstring() << L"\"";
    if (std::filesystem::exists(paths_.venv_dir / L"Scripts" / L"python.exe", ec)) {
        cmd << L" --skip-deps";
    }

    std::wstring cmd_str = cmd.str();
    std::vector<wchar_t> cmd_buf(cmd_str.begin(), cmd_str.end());
    cmd_buf.push_back(L'\0');

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION pi{};

    BOOL started = CreateProcessW(
        nullptr,
        cmd_buf.data(),
        nullptr,
        nullptr,
        FALSE,
        CREATE_NO_WINDOW | DETACHED_PROCESS,
        nullptr,
        update_dir.wstring().c_str(),
        &si,
        &pi);
    if (!started) {
        fail("No se pudo iniciar el instalador de la actualización (err=" + std::to_string(GetLastError()) + ").");
        return;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    log_event("[install] launched installer pid=" + std::to_string(pi.dwProcessId) +
              " waitPid=" + std::to_string(GetCurrentProcessId()) +
              " skipDeps=" + (std::filesystem::exists(paths_.venv_dir / L"Scripts" / L"python.exe", ec) ? "true" : "false"));

    std::this_thread::sleep_for(std::chrono::milliseconds(250));
    guard.flag.store(false);
    log_event("[install] requesting clean window close for relaunch");
    if (request_close) {
        request_close();
    }
}

}  // namespace aether
