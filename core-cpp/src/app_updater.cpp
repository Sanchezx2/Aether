#include "aether/app_updater.hpp"
#include "aether/app_metadata.hpp"
#include "aether/utf8_util.hpp"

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

constexpr int kMaxDownloadAttempts = 3;
constexpr int kMaxAutoAttemptsForTarget = 2;
constexpr int kMaxFailuresForTarget = 2;
constexpr int64_t kAutoRetryCooldownSec = 30 * 60;  // 30 minutes
constexpr int kMaxManualAttemptsPerSession = 2;
constexpr DWORD kReadStallTimeoutMs = 45000;

int64_t unix_now_sec() {
    return static_cast<int64_t>(std::time(nullptr));
}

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

bool verify_pe_executable_header(const std::filesystem::path& file_path) {
    std::ifstream in(file_path, std::ios::binary);
    if (!in.is_open()) {
        return false;
    }
    unsigned char dos[64]{};
    in.read(reinterpret_cast<char*>(dos), sizeof(dos));
    if (in.gcount() != static_cast<std::streamsize>(sizeof(dos))) {
        return false;
    }
    if (dos[0] != 'M' || dos[1] != 'Z') {
        return false;
    }
    uint32_t pe_offset = static_cast<uint32_t>(dos[0x3C]) |
                         (static_cast<uint32_t>(dos[0x3D]) << 8) |
                         (static_cast<uint32_t>(dos[0x3E]) << 16) |
                         (static_cast<uint32_t>(dos[0x3F]) << 24);
    if (pe_offset < 64 || pe_offset > 16 * 1024 * 1024) {
        return false;
    }
    in.seekg(static_cast<std::streamoff>(pe_offset), std::ios::beg);
    unsigned char pe[4]{};
    in.read(reinterpret_cast<char*>(pe), sizeof(pe));
    return in.gcount() == 4 && pe[0] == 'P' && pe[1] == 'E' && pe[2] == 0 && pe[3] == 0;
}

bool verify_zip_magic_header(const std::filesystem::path& file_path) {
    std::ifstream in(file_path, std::ios::binary);
    if (!in.is_open()) {
        return false;
    }
    unsigned char magic[4]{};
    in.read(reinterpret_cast<char*>(magic), sizeof(magic));
    return in.gcount() == 4 && magic[0] == 'P' && magic[1] == 'K' && magic[2] == 0x03 && magic[3] == 0x04;
}

std::wstring find_system_tar_exe() {
    wchar_t sys_dir[MAX_PATH]{};
    UINT len = GetSystemDirectoryW(sys_dir, MAX_PATH);
    if (len > 0 && len < MAX_PATH) {
        std::filesystem::path candidate = std::filesystem::path(std::wstring(sys_dir, len)) / L"tar.exe";
        std::error_code ec;
        if (std::filesystem::exists(candidate, ec)) {
            return candidate.wstring();
        }
    }
    return L"tar.exe";
}

bool run_hidden_tar_extract(const std::filesystem::path& zip_path, const std::filesystem::path& dest_dir, DWORD& exit_code_out) {
    std::error_code ec;
    std::filesystem::remove_all(dest_dir, ec);
    std::filesystem::create_directories(dest_dir, ec);

    std::wostringstream cmd;
    cmd << L"\"" << find_system_tar_exe() << L"\" -xf \"" << zip_path.wstring()
        << L"\" -C \"" << dest_dir.wstring() << L"\"";
    std::wstring cmd_str = cmd.str();
    std::vector<wchar_t> cmd_buf(cmd_str.begin(), cmd_str.end());
    cmd_buf.push_back(L'\0');

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(nullptr, cmd_buf.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
        exit_code_out = GetLastError();
        return false;
    }
    DWORD wait_res = WaitForSingleObject(pi.hProcess, 120000);
    DWORD code = 1;
    if (wait_res == WAIT_OBJECT_0) {
        GetExitCodeProcess(pi.hProcess, &code);
    } else {
        TerminateProcess(pi.hProcess, 1);
        WaitForSingleObject(pi.hProcess, 1000);
        code = WAIT_TIMEOUT;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    exit_code_out = code;
    return code == 0;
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

AppUpdater::AppUpdater(AppPaths paths) : paths_(std::move(paths)) {
    load_anti_loop_state();
}

AppUpdater::~AppUpdater() {
    stop();
}

int AppUpdater::compare_versions(std::string_view a, std::string_view b) {
    return compare_semver(a, b);
}

void AppUpdater::log_event(const std::string& message) const {
    append_updater_log(paths_.logs_dir, message);
}

void AppUpdater::load_anti_loop_state() {
    std::filesystem::path state_path = paths_.logs_dir / L"updater-state.json";
    std::ifstream in(state_path, std::ios::binary);
    if (!in.is_open()) {
        return;
    }
    std::ostringstream ss;
    ss << in.rdbuf();
    auto parsed = JsonValue::parse(ss.str());
    if (!parsed || !parsed->is_object()) {
        return;
    }

    AntiLoopState st;
    if (const auto* v = parsed->get("lastAttemptedVersion"); v && v->is_string()) {
        st.last_attempted_version = v->as_string();
    }
    if (const auto* v = parsed->get("lastAttemptFromVersion"); v && v->is_string()) {
        st.last_attempt_from_version = v->as_string();
    }
    if (const auto* v = parsed->get("attemptsForTarget"); v && v->is_number()) {
        st.attempts_for_target = static_cast<int>(v->as_int(0));
    }
    if (const auto* v = parsed->get("failedVersion"); v && v->is_string()) {
        st.failed_version = v->as_string();
    }
    if (const auto* v = parsed->get("failureCount"); v && v->is_number()) {
        st.failure_count = static_cast<int>(v->as_int(0));
    }
    if (const auto* v = parsed->get("lastAttemptEpoch"); v && v->is_number()) {
        st.last_attempt_epoch = v->as_int(0);
    }
    if (const auto* v = parsed->get("lastError"); v && v->is_string()) {
        st.last_error = v->as_string();
    }

    // Clear anti-loop counters automatically once the running binary reaches or passes the target version.
    bool updated_successfully = false;
    if (!st.last_attempted_version.empty() && compare_semver(kAppVersion, st.last_attempted_version) >= 0) {
        log_event("[anti-loop] cleared state: running v" + std::string(kAppVersion) +
                  " >= lastAttempted v" + st.last_attempted_version);
        st = AntiLoopState{};
        updated_successfully = true;
    }
    {
        std::lock_guard lock(mutex_);
        anti_loop_ = std::move(st);
    }
    if (updated_successfully) {
        save_anti_loop_state();
    }
}

void AppUpdater::save_anti_loop_state() const {
    std::error_code ec;
    std::filesystem::create_directories(paths_.logs_dir, ec);
    JsonObject obj;
    {
        std::lock_guard lock(mutex_);
        obj["lastAttemptedVersion"] = anti_loop_.last_attempted_version;
        obj["lastAttemptFromVersion"] = anti_loop_.last_attempt_from_version;
        obj["attemptsForTarget"] = anti_loop_.attempts_for_target;
        obj["failedVersion"] = anti_loop_.failed_version;
        obj["failureCount"] = anti_loop_.failure_count;
        obj["lastAttemptEpoch"] = static_cast<double>(anti_loop_.last_attempt_epoch);
        obj["lastError"] = anti_loop_.last_error;
    }
    std::filesystem::path state_path = paths_.logs_dir / L"updater-state.json";
    std::filesystem::path tmp_path = state_path;
    tmp_path += L".tmp";
    std::ofstream out(tmp_path, std::ios::binary | std::ios::trunc);
    if (!out.is_open()) {
        return;
    }
    out << JsonValue(std::move(obj)).dump(true) << "\n";
    out.close();
    std::filesystem::rename(tmp_path, state_path, ec);
    if (ec) {
        std::filesystem::remove(state_path, ec);
        ec.clear();
        std::filesystem::rename(tmp_path, state_path, ec);
    }
}

bool AppUpdater::is_auto_apply_blocked_locked(const std::string& target_version,
                                              int64_t now_epoch,
                                              std::string& reason_out) const {
    if (target_version.empty()) {
        return false;
    }
    if (anti_loop_.last_attempted_version == target_version &&
        anti_loop_.last_attempt_from_version == kAppVersion &&
        anti_loop_.attempts_for_target >= kMaxAutoAttemptsForTarget) {
        reason_out = "Ya se intentó instalar v" + target_version + " " +
                     std::to_string(anti_loop_.attempts_for_target) + " veces sin completarse.";
        return true;
    }
    if (anti_loop_.failed_version == target_version &&
        anti_loop_.failure_count >= kMaxFailuresForTarget) {
        reason_out = "La actualización v" + target_version + " falló " +
                     std::to_string(anti_loop_.failure_count) + " veces seguidas.";
        return true;
    }
    if (anti_loop_.last_attempted_version == target_version &&
        anti_loop_.last_attempt_from_version == kAppVersion &&
        anti_loop_.last_attempt_epoch > 0 &&
        (now_epoch - anti_loop_.last_attempt_epoch) < kAutoRetryCooldownSec) {
        reason_out = "Enfriamiento antibucle activo tras un intento reciente para v" + target_version + ".";
        return true;
    }
    return false;
}

void AppUpdater::record_update_attempt(const std::string& target_version) {
    {
        std::lock_guard lock(mutex_);
        if (anti_loop_.last_attempted_version == target_version &&
            anti_loop_.last_attempt_from_version == kAppVersion) {
            anti_loop_.attempts_for_target += 1;
        } else {
            anti_loop_.last_attempted_version = target_version;
            anti_loop_.last_attempt_from_version = kAppVersion;
            anti_loop_.attempts_for_target = 1;
        }
        anti_loop_.last_attempt_epoch = unix_now_sec();
    }
    save_anti_loop_state();
}

void AppUpdater::record_update_failure(const std::string& target_version, const std::string& error_msg) {
    {
        std::lock_guard lock(mutex_);
        if (anti_loop_.failed_version == target_version) {
            anti_loop_.failure_count += 1;
        } else {
            anti_loop_.failed_version = target_version;
            anti_loop_.failure_count = 1;
        }
        anti_loop_.last_error = error_msg;
        anti_loop_.last_attempt_epoch = unix_now_sec();
    }
    save_anti_loop_state();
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
    obj["updateMode"] = update_mode_;
    obj["assetSize"] = static_cast<double>(asset_size_);
    obj["progress"] = progress_;
    obj["attempt"] = attempt_;
    obj["maxAttempts"] = max_attempts_;
    obj["downloadedBytes"] = static_cast<double>(downloaded_bytes_);
    obj["totalBytes"] = static_cast<double>(total_bytes_);
    obj["message"] = message_;
    obj["checkedAt"] = checked_at_;
    obj["manual"] = manual_;
    obj["isDevBuild"] = is_dev_build_;
    obj["autoApplyBlocked"] = auto_apply_blocked_;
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
        attempt_ = 0;
        if (status != "available") {
            asset_url_.clear();
            asset_name_.clear();
            update_mode_.clear();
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
        auto_apply_blocked_ = false;
        progress_ = 0;
        attempt_ = 0;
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

    const std::wstring ua = utf8_to_wide(std::string(kAppName) + "-Updater/" + std::string(kAppVersion));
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
        L"User-Agent: " + ua + L"\r\n"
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

    // Prefer lightweight app-only update ZIP (preserves runtime\ and bin\), fallback to installer EXE.
    std::string zip_name;
    std::string zip_url;
    int64_t zip_size = 0;

    std::string exe_name;
    std::string exe_url;
    int64_t exe_size = 0;

    if (const auto* assets = parsed->get("assets"); assets && assets->is_array()) {
        for (const auto& asset : *assets->as_array()) {
            if (!asset.is_object()) continue;
            std::string name = (asset.get("name") && asset.get("name")->is_string()) ? asset.get("name")->as_string() : "";
            std::string dl_url = (asset.get("browser_download_url") && asset.get("browser_download_url")->is_string())
                                     ? asset.get("browser_download_url")->as_string()
                                     : "";
            int64_t sz = (asset.get("size") && asset.get("size")->is_number()) ? asset.get("size")->as_int(0) : 0;
            std::string lower_name = ascii_lower(name);

            if (lower_name.find("app-update") != std::string::npos && lower_name.ends_with(".zip")) {
                zip_name = name;
                zip_url = dl_url;
                zip_size = sz;
            } else if (lower_name == ascii_lower(wide_to_utf8(kInstallerNameW))) {
                exe_name = name;
                exe_url = dl_url;
                exe_size = sz;
            } else if (exe_url.empty() && lower_name.ends_with(".exe")) {
                exe_name = name;
                exe_url = dl_url;
                exe_size = sz;
            }
        }
    }

    const bool use_zip = !zip_url.empty();
    const std::string chosen_name = use_zip ? zip_name : exe_name;
    const std::string chosen_url = use_zip ? zip_url : exe_url;
    const std::string chosen_mode = use_zip ? "app-zip" : (!exe_url.empty() ? "installer-exe" : "");
    const int64_t chosen_size = use_zip ? zip_size : exe_size;

    const int cmp = compare_semver(latest_ver, kAppVersion);
    log_event("[check] http=" + std::to_string(status_code) +
              " local=" + std::string(kAppVersion) +
              " remote=" + latest_ver +
              " tag=" + tag +
              " cmp=" + std::to_string(cmp) +
              " mode=" + (chosen_mode.empty() ? "none" : chosen_mode) +
              " asset=" + (chosen_name.empty() ? "none" : chosen_name));

    bool should_auto_download = false;
    std::string block_reason;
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
            update_mode_ = chosen_mode;
            asset_size_ = chosen_size;
            close_cb_snapshot = close_cb_;
            const bool valid_url = !chosen_url.empty() && is_allowed_github_url(utf8_to_wide(chosen_url));
            const bool blocked = is_auto_apply_blocked_locked(latest_ver, unix_now_sec(), block_reason);
            auto_apply_blocked_ = blocked;

            if (blocked) {
                message_ = "v" + latest_ver + " disponible (auto-actualización pausada: " + block_reason + " Puedes reintentar manualmente).";
            } else if (auto_apply && valid_url && close_cb_snapshot && !auto_apply_attempted_.exchange(true)) {
                should_auto_download = true;
                message_ = "Nueva versión v" + latest_ver + " detectada. Descargando actualización ligera...";
            } else {
                message_ = !chosen_url.empty()
                               ? ("Nueva versión v" + latest_ver + " disponible (" + (use_zip ? "paquete ligero" : "instalador") + ").")
                               : ("Nueva versión v" + latest_ver + " disponible en GitHub (sin paquete compatible adjunto).");
            }
        } else if (cmp < 0) {
            status_ = "up_to_date";
            is_dev_build_ = true;
            auto_apply_blocked_ = false;
            asset_name_.clear();
            asset_url_.clear();
            update_mode_.clear();
            asset_size_ = 0;
            message_ = "Al día (versión de desarrollo v" + std::string(kAppVersion) + " · publicada " + tag + ").";
        } else {
            status_ = "up_to_date";
            is_dev_build_ = false;
            auto_apply_blocked_ = false;
            asset_name_.clear();
            asset_url_.clear();
            update_mode_.clear();
            asset_size_ = 0;
            message_ = "Tienes la última versión (v" + std::string(kAppVersion) + ").";
        }
    }

    if (!block_reason.empty()) {
        log_event("[anti-loop] auto-apply blocked for v" + latest_ver + ": " + block_reason);
    }

    if (should_auto_download) {
        log_event("[auto-update] starting automatic download tag=" + tag + " mode=" + chosen_mode);
        emit_state();
        {
            std::lock_guard lock(mutex_);
            status_ = "downloading";
            progress_ = 0;
            attempt_ = 1;
            max_attempts_ = kMaxDownloadAttempts;
            downloaded_bytes_ = 0;
            total_bytes_ = chosen_size;
            message_ = "Descargando actualización " + tag + "...";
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
    bool limit_hit = false;
    {
        std::lock_guard lock(mutex_);
        if (status_ != "available" || asset_url_.empty()) {
            return false;
        }
        if (session_manual_attempts_.load() >= kMaxManualAttemptsPerSession) {
            status_ = "error";
            auto_apply_blocked_ = true;
            message_ = "Límite de reintentos por sesión alcanzado. Reinicia la app o descarga la versión desde GitHub.";
            limit_hit = true;
        } else if (!is_allowed_github_url(utf8_to_wide(asset_url_))) {
            status_ = "error";
            message_ = "URL de descarga no permitida por seguridad.";
            bad_url = true;
        }
    }
    if (bad_url || limit_hit) {
        if (limit_hit) {
            log_event("[anti-loop] manual retry limit reached in session");
        }
        emit_state();
        return false;
    }
    if (busy_.exchange(true)) {
        return false;
    }
    session_manual_attempts_.fetch_add(1);
    cancel_requested_.store(false);
    if (worker_.joinable()) {
        worker_.join();
    }
    {
        std::lock_guard lock(mutex_);
        status_ = "downloading";
        progress_ = 0;
        attempt_ = 1;
        max_attempts_ = kMaxDownloadAttempts;
        downloaded_bytes_ = 0;
        total_bytes_ = asset_size_;
        message_ = "Iniciando descarga de " + (asset_name_.empty() ? "actualización" : asset_name_) + "...";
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
    std::string latest_ver;
    std::string asset_name;
    std::string mode;
    int64_t expected_size = 0;
    {
        std::lock_guard lock(mutex_);
        start_url = asset_url_;
        tag = tag_name_;
        latest_ver = latest_version_.empty() ? strip_version_prefix(tag_name_) : latest_version_;
        asset_name = asset_name_.empty() ? "installaether.exe" : asset_name_;
        mode = update_mode_.empty() ? "installer-exe" : update_mode_;
        expected_size = asset_size_;
    }

    auto fail = [&](const std::string& msg) {
        log_event("[download] ERROR: " + msg);
        record_update_failure(latest_ver, msg);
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

    // Keep downloaded updates cleanly under %LOCALAPPDATA%\<App>\updates\<tag>\ (never %TEMP%).
    std::error_code ec;
    std::filesystem::path update_dir = paths_.updates_dir / utf8_to_wide(sanitize_tag_for_path(tag));
    std::filesystem::create_directories(update_dir, ec);
    if (ec) {
        fail("No se pudo preparar la carpeta local de actualizaciones.");
        return;
    }

    std::filesystem::path dest_file = update_dir / utf8_to_wide(asset_name);
    std::filesystem::path part_file = dest_file;
    part_file += L".part";

    log_event("[download] started tag=" + tag + " mode=" + mode + " asset=" + asset_name +
              " expectedBytes=" + std::to_string(expected_size));

    std::wstring ua = utf8_to_wide(std::string(kAppName) + "-Updater/" + std::string(kAppVersion));
    int64_t total_read = 0;
    bool download_ok = false;
    std::string last_dl_error;

    for (int attempt = 1; attempt <= kMaxDownloadAttempts; ++attempt) {
        if (cancel_requested_.load()) {
            std::filesystem::remove(part_file, ec);
            cancel_terminal();
            return;
        }

        if (attempt > 1) {
            const int backoff_ms = (attempt == 2) ? 500 : 1500;
            log_event("[download] retry attempt=" + std::to_string(attempt) + "/" + std::to_string(kMaxDownloadAttempts) +
                      " backoffMs=" + std::to_string(backoff_ms) + " prevErr=\"" + last_dl_error + "\"");
            {
                std::lock_guard lock(mutex_);
                attempt_ = attempt;
                progress_ = 0;
                downloaded_bytes_ = 0;
                message_ = "Reintentando descarga (" + std::to_string(attempt) + "/" + std::to_string(kMaxDownloadAttempts) + ")...";
            }
            emit_state();
            std::this_thread::sleep_for(std::chrono::milliseconds(backoff_ms));
            if (cancel_requested_.load()) {
                std::filesystem::remove(part_file, ec);
                cancel_terminal();
                return;
            }
        }

        std::filesystem::remove(part_file, ec);
        total_read = 0;
        bool retryable = false;

        HINTERNET session = WinHttpOpen(
            ua.c_str(),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            WINHTTP_NO_PROXY_NAME,
            WINHTTP_NO_PROXY_BYPASS,
            0);
        if (!session) {
            last_dl_error = "No se pudo inicializar WinHTTP.";
            retryable = true;
            continue;
        }
        WinHttpSetTimeouts(session, 4000, 6000, 8000, 20000);

        std::wstring current_url = utf8_to_wide(start_url);
        HINTERNET connect = nullptr;
        HINTERNET request = nullptr;
        DWORD status_code = 0;
        bool hop_failed = false;

        for (int hop = 0; hop < 6; ++hop) {
            if (cancel_requested_.load()) {
                WinHttpCloseHandle(session);
                std::filesystem::remove(part_file, ec);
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
                last_dl_error = "Error al conectar con el servidor de descarga.";
                retryable = true;
                hop_failed = true;
                break;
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
                connect = nullptr;
                last_dl_error = "Error al abrir la solicitud de descarga.";
                retryable = true;
                hop_failed = true;
                break;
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
                request = nullptr;
                connect = nullptr;
                last_dl_error = "Conexión interrumpida durante la descarga.";
                retryable = true;
                hop_failed = true;
                break;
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
                current_url = std::move(next_loc);
                continue;
            }
            break;
        }

        if (hop_failed) {
            WinHttpCloseHandle(session);
            if (retryable && attempt < kMaxDownloadAttempts) continue;
            fail(last_dl_error);
            return;
        }

        if (!request || status_code != 200) {
            if (request) WinHttpCloseHandle(request);
            if (connect) WinHttpCloseHandle(connect);
            WinHttpCloseHandle(session);
            last_dl_error = "Error HTTP " + std::to_string(status_code) + " al descargar la actualización.";
            if (status_code >= 500 && status_code < 600 && attempt < kMaxDownloadAttempts) {
                continue;
            }
            fail(last_dl_error);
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

        std::ofstream out(part_file, std::ios::binary | std::ios::trunc);
        if (!out.is_open()) {
            WinHttpCloseHandle(request);
            WinHttpCloseHandle(connect);
            WinHttpCloseHandle(session);
            fail("No se pudo guardar el paquete de actualización en disco.");
            return;
        }

        std::vector<char> io_buf(32 * 1024);
        auto last_emit = std::chrono::steady_clock::now();
        auto last_progress_ts = std::chrono::steady_clock::now();
        bool read_error = false;

        while (!cancel_requested_.load()) {
            DWORD avail = 0;
            if (!WinHttpQueryDataAvailable(request, &avail)) {
                last_dl_error = "Error al recibir datos de la actualización.";
                read_error = true;
                retryable = true;
                break;
            }
            if (avail == 0) {
                break;
            }
            DWORD to_read = static_cast<DWORD>(std::min<size_t>(avail, io_buf.size()));
            DWORD got = 0;
            if (!WinHttpReadData(request, io_buf.data(), to_read, &got)) {
                last_dl_error = "Fallo de lectura durante la descarga.";
                read_error = true;
                retryable = true;
                break;
            }
            if (got == 0) {
                break;
            }
            out.write(io_buf.data(), static_cast<std::streamsize>(got));
            if (!out.good()) {
                last_dl_error = "Error de escritura al guardar la actualización.";
                read_error = true;
                retryable = false;
                break;
            }
            total_read += got;
            auto now = std::chrono::steady_clock::now();
            last_progress_ts = now;

            if (std::chrono::duration_cast<std::chrono::milliseconds>(now - last_emit).count() >= 150) {
                last_emit = now;
                int pct = (expected_size > 0)
                              ? static_cast<int>(std::clamp<int64_t>((total_read * 100) / expected_size, 0, 99))
                              : 0;
                {
                    std::lock_guard lock(mutex_);
                    attempt_ = attempt;
                    downloaded_bytes_ = total_read;
                    total_bytes_ = expected_size;
                    progress_ = pct;
                    message_ = expected_size > 0
                                   ? ("Descargando actualización (" + std::to_string(pct) + "%)...")
                                   : "Descargando actualización...";
                }
                emit_state();
            }

            if (std::chrono::duration_cast<std::chrono::milliseconds>(now - last_progress_ts).count() > kReadStallTimeoutMs) {
                last_dl_error = "La descarga se estancó demasiado tiempo.";
                read_error = true;
                retryable = true;
                break;
            }
        }

        out.close();
        WinHttpCloseHandle(request);
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);

        if (cancel_requested_.load()) {
            std::filesystem::remove(part_file, ec);
            cancel_terminal();
            return;
        }
        if (read_error) {
            std::filesystem::remove(part_file, ec);
            if (retryable && attempt < kMaxDownloadAttempts) continue;
            fail(last_dl_error);
            return;
        }
        if (total_read < 100 * 1024 || (expected_size > 0 && total_read != expected_size)) {
            last_dl_error = "La descarga quedó incompleta (" + std::to_string(total_read) + " bytes).";
            std::filesystem::remove(part_file, ec);
            if (attempt < kMaxDownloadAttempts) continue;
            fail(last_dl_error);
            return;
        }

        download_ok = true;
        break;
    }

    if (!download_ok) {
        fail(last_dl_error.empty() ? "No se pudo descargar la actualización." : last_dl_error);
        return;
    }

    std::filesystem::remove(dest_file, ec);
    ec.clear();
    std::filesystem::rename(part_file, dest_file, ec);
    if (ec) {
        std::filesystem::remove(part_file, ec);
        fail("No se pudo finalizar el archivo descargado.");
        return;
    }

    // Record persistent attempt BEFORE spawning external updater so crashes/restarts trigger anti-loop.
    if (mode == "app-zip") {
        if (!verify_zip_magic_header(dest_file)) {
            std::filesystem::remove(dest_file, ec);
            fail("El paquete ligero de actualización (.zip) está dañado.");
            return;
        }

        std::filesystem::path stage_dir = update_dir / L"stage";
        DWORD tar_exit = 1;
        if (!run_hidden_tar_extract(dest_file, stage_dir, tar_exit)) {
            log_event("[download] tar extract failed exit=" + std::to_string(tar_exit));
            fail("No se pudo extraer el paquete ligero de actualización.");
            return;
        }

        std::filesystem::path staged_exe = stage_dir / kExeNameW;
        std::filesystem::path staged_ui_index = stage_dir / L"ui" / L"index.html";
        if (!verify_pe_executable_header(staged_exe) || !std::filesystem::exists(staged_ui_index, ec)) {
            log_event("[download] staged app-zip integrity check failed");
            std::filesystem::remove_all(stage_dir, ec);
            fail("El paquete de actualización no contiene un ejecutable o interfaz válidos.");
            return;
        }

        log_event("[download] app-zip verified OK totalBytes=" + std::to_string(total_read));
        record_update_attempt(latest_ver);

        {
            std::lock_guard lock(mutex_);
            status_ = "installing";
            progress_ = 100;
            downloaded_bytes_ = total_read;
            total_bytes_ = expected_size > 0 ? expected_size : total_read;
            message_ = "Aplicando actualización ligera y reiniciando...";
        }
        emit_state();

        std::wostringstream cmd;
        cmd << L"\"" << staged_exe.wstring() << L"\" "
            << L"--apply-update "
            << L"--wait-pid=" << GetCurrentProcessId() << L" "
            << L"--source-dir=\"" << stage_dir.wstring() << L"\" "
            << L"--target-dir=\"" << paths_.exe_dir.wstring() << L"\"";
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
            stage_dir.wstring().c_str(),
            &si,
            &pi);
        if (!started) {
            fail("No se pudo iniciar la aplicación ligera de la actualización (err=" + std::to_string(GetLastError()) + ").");
            return;
        }
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
        log_event("[install] launched app-zip helper pid=" + std::to_string(pi.dwProcessId) +
                  " waitPid=" + std::to_string(GetCurrentProcessId()));
    } else {
        if (!verify_pe_executable_header(dest_file)) {
            log_event("[download] invalid PE header (expected MZ + PE\\0\\0)");
            std::filesystem::remove(dest_file, ec);
            fail("El instalador descargado no es un ejecutable válido de Windows.");
            return;
        }

        log_event("[download] installer-exe verified OK totalBytes=" + std::to_string(total_read));
        record_update_attempt(latest_ver);

        {
            std::lock_guard lock(mutex_);
            status_ = "installing";
            progress_ = 100;
            downloaded_bytes_ = total_read;
            total_bytes_ = expected_size > 0 ? expected_size : total_read;
            message_ = "Instalando actualización y reiniciando...";
        }
        emit_state();

        std::wostringstream cmd;
        cmd << L"\"" << dest_file.wstring() << L"\" "
            << L"--silent --relaunch --app-only "
            << L"--wait-pid=" << GetCurrentProcessId() << L" "
            << L"--dir=\"" << paths_.exe_dir.wstring() << L"\"";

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
                  " waitPid=" + std::to_string(GetCurrentProcessId()) + " appOnly=true");
    }

    std::this_thread::sleep_for(std::chrono::milliseconds(200));
    guard.flag.store(false);
    log_event("[install] requesting clean window close for relaunch");
    if (request_close) {
        request_close();
    }
}

}  // namespace aether
