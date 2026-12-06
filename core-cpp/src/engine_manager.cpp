#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>

#include "aether/engine_manager.hpp"
#include "aether/utf8_util.hpp"

#include <algorithm>
#include <chrono>
#include <fstream>
#include <sstream>
#include <vector>

namespace aether {

namespace {

std::wstring find_python_executable(const std::filesystem::path& engine_dir) {
    std::error_code ec;
    const std::filesystem::path venv_win = engine_dir / L".venv" / L"Scripts" / L"python.exe";
    if (std::filesystem::exists(venv_win, ec)) {
        return venv_win.wstring();
    }
    const std::filesystem::path venv_posix = engine_dir / L".venv" / L"bin" / L"python.exe";
    if (std::filesystem::exists(venv_posix, ec)) {
        return venv_posix.wstring();
    }

    wchar_t buf[MAX_PATH]{};
    DWORD len = SearchPathW(nullptr, L"python.exe", nullptr, MAX_PATH, buf, nullptr);
    if (len > 0 && len < MAX_PATH) {
        std::wstring found(buf, len);
        if (found.find(L"WindowsApps") == std::wstring::npos) {
            return found;
        }
    }
    const std::filesystem::path msys_py = L"C:\\msys64\\ucrt64\\bin\\python.exe";
    if (std::filesystem::exists(msys_py, ec)) {
        return msys_py.wstring();
    }
    if (len > 0 && len < MAX_PATH) {
        return std::wstring(buf, len);
    }
    return L"python.exe";
}

std::vector<wchar_t> build_env_block_with_token(const std::string& token) {
    LPWCH raw_env = GetEnvironmentStringsW();
    std::vector<std::wstring> entries;
    if (raw_env) {
        const wchar_t* cur = raw_env;
        while (*cur != L'\0') {
            std::wstring item(cur);
            cur += item.size() + 1;
            if (_wcsnicmp(item.c_str(), L"AETHER_ENGINE_TOKEN=", 20) != 0) {
                entries.push_back(std::move(item));
            }
        }
        FreeEnvironmentStringsW(raw_env);
    }
    entries.push_back(L"AETHER_ENGINE_TOKEN=" + utf8_to_wide(token));
    entries.push_back(L"PYTHONIOENCODING=utf-8");

    std::vector<wchar_t> block;
    for (const auto& entry : entries) {
        block.insert(block.end(), entry.begin(), entry.end());
        block.push_back(L'\0');
    }
    block.push_back(L'\0');
    return block;
}

}  // namespace

EngineManager::EngineManager(AppPaths paths, bool auto_update, int timeout_sec)
    : paths_(std::move(paths)),
      auto_update_(auto_update),
      timeout_sec_(timeout_sec),
      token_(generate_random_hex(24)) {
    JsonObject init_upd;
    init_upd["status"] = auto_update_ ? "pending" : "skipped";
    init_upd["message"] = auto_update_
                              ? "Iniciando comprobación inteligente de yt-dlp..."
                              : "Auto-actualización omitida (--no-update).";
    updater_state_ = JsonValue(std::move(init_upd));
}

EngineManager::~EngineManager() {
    stop();
}

void EngineManager::set_event_emitter(EventEmitter emitter) {
    std::lock_guard lock(mutex_);
    emitter_ = std::move(emitter);
}

void EngineManager::emit(const std::string& event_name, const JsonValue& payload) {
    EventEmitter cb;
    {
        std::lock_guard lock(mutex_);
        cb = emitter_;
    }
    if (cb) {
        cb(event_name, payload);
    }
}

bool EngineManager::start_async() {
    stop_requested_.store(false);
    ready_.store(false);
    {
        std::lock_guard lock(mutex_);
        poll_updater_requested_ = true;
    }
    if (!spawn_process()) {
        emit("engine.status", get_status());
        return false;
    }
    monitor_thread_ = std::thread(&EngineManager::monitor_loop, this);
    return true;
}

bool EngineManager::spawn_process() {
    paths_.ensure_user_dirs();
    std::filesystem::path script_path = paths_.engine_dir / L"run_engine.py";
    std::error_code ec;
    if (!std::filesystem::exists(script_path, ec)) {
        std::lock_guard lock(mutex_);
        engine_state_ = "unavailable";
        engine_error_ = "No se encontró engine-python/run_engine.py";
        return false;
    }

    port_file_ = paths_.logs_dir / utf8_to_wide("engine-port-" + generate_random_hex(4) + ".txt");
    std::filesystem::remove(port_file_, ec);

    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    if (job) {
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli{};
        jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
        job_handle_ = job;
    }

    std::wstring python_exe = find_python_executable(paths_.engine_dir);
    std::wostringstream cmd;
    cmd << L"\"" << python_exe << L"\" "
        << L"\"" << script_path.wstring() << L"\" "
        << L"--mode server --port 0 "
        << L"--port-file \"" << port_file_.wstring() << L"\" "
        << L"--timeout " << timeout_sec_;
    if (auto_update_) {
        cmd << L" --update-on-start";
    }

    std::wstring cmd_str = cmd.str();
    std::vector<wchar_t> cmd_buf(cmd_str.begin(), cmd_str.end());
    cmd_buf.push_back(L'\0');

    std::vector<wchar_t> env_block = build_env_block_with_token(token_);

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};

    BOOL ok = CreateProcessW(
        nullptr,
        cmd_buf.data(),
        nullptr,
        nullptr,
        FALSE,
        CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
        env_block.data(),
        paths_.engine_dir.wstring().c_str(),
        &si,
        &pi);

    if (!ok) {
        std::lock_guard lock(mutex_);
        engine_state_ = "error";
        engine_error_ = "No se pudo lanzar Python (" + std::to_string(GetLastError()) + ")";
        if (job_handle_) {
            CloseHandle(static_cast<HANDLE>(job_handle_));
            job_handle_ = nullptr;
        }
        return false;
    }

    if (job_handle_) {
        AssignProcessToJobObject(static_cast<HANDLE>(job_handle_), pi.hProcess);
    }
    CloseHandle(pi.hThread);
    process_handle_ = pi.hProcess;
    return true;
}

void EngineManager::monitor_loop() {
    using namespace std::chrono_literals;

    // Wait up to 5 seconds for port_file_ without blocking UI
    uint16_t bound_port = 0;
    for (int i = 0; i < 100 && !stop_requested_.load(); ++i) {
        std::ifstream in(port_file_, std::ios::binary);
        if (in.is_open()) {
            int p = 0;
            in >> p;
            if (p > 0 && p <= 65535) {
                bound_port = static_cast<uint16_t>(p);
                break;
            }
        }
        if (process_handle_ && WaitForSingleObject(static_cast<HANDLE>(process_handle_), 0) == WAIT_OBJECT_0) {
            break;
        }
        std::this_thread::sleep_for(50ms);
    }

    if (stop_requested_.load()) {
        return;
    }

    if (bound_port == 0) {
        {
            std::lock_guard lock(mutex_);
            engine_state_ = "error";
            engine_error_ = "El motor Python no abrió su puerto local a tiempo.";
        }
        emit("engine.status", get_status());
        return;
    }

    {
        std::lock_guard lock(mutex_);
        port_ = bound_port;
        engine_state_ = "ready";
        engine_error_.clear();
    }
    ready_.store(true);
    emit("engine.status", get_status());

    while (!stop_requested_.load()) {
        {
            std::unique_lock lock(mutex_);
            wake_cv_.wait(lock, [this]() {
                return stop_requested_.load() || poll_updater_requested_;
            });
            if (stop_requested_.load()) {
                break;
            }
            poll_updater_requested_ = false;
        }
        poll_updater_until_done();
    }
}

void EngineManager::poll_updater_until_done() {
    using namespace std::chrono_literals;

    const int max_iters = std::max(40, (timeout_sec_ + 6) * 4);
    std::string last_status;
    bool reached_terminal = false;

    for (int i = 0; i < max_iters && !stop_requested_.load(); ++i) {
        int code = 0;
        std::string resp;
        if (http_call("GET", "/updater/status", "", code, resp) && code == 200) {
            if (auto parsed = JsonValue::parse(resp)) {
                if (const auto* upd = parsed->get("updater"); upd && upd->is_object()) {
                    std::string s;
                    if (const auto* st = upd->get("status"); st && st->is_string()) {
                        s = st->as_string();
                    }
                    {
                        std::lock_guard lock(mutex_);
                        updater_state_ = *upd;
                    }
                    const bool terminal = (!s.empty() && s != "pending" && s != "running");
                    if (s != last_status || terminal) {
                        last_status = s;
                        emit("updater.status", *upd);
                    }
                    if (terminal) {
                        reached_terminal = true;
                        break;
                    }
                }
            }
        }
        std::unique_lock lock(mutex_);
        if (wake_cv_.wait_for(lock, 250ms, [this]() { return stop_requested_.load(); })) {
            break;
        }
    }

    if (!reached_terminal && !stop_requested_.load()) {
        JsonObject fallback;
        fallback["status"] = "timeout";
        fallback["message"] = "Comprobación de yt-dlp excedió el tiempo de espera; modo local listo.";
        JsonValue val(std::move(fallback));
        {
            std::lock_guard lock(mutex_);
            updater_state_ = val;
        }
        emit("updater.status", val);
    }
}

bool EngineManager::wait_until_ready(int timeout_ms) {
    using namespace std::chrono;
    const auto deadline = steady_clock::now() + milliseconds(timeout_ms);
    while (!ready_.load() && steady_clock::now() < deadline) {
        {
            std::lock_guard lock(mutex_);
            if (engine_state_ == "error" || engine_state_ == "unavailable") {
                return false;
            }
        }
        std::this_thread::sleep_for(milliseconds(30));
    }
    return ready_.load();
}

void EngineManager::stop() {
    stop_requested_.store(true);
    wake_cv_.notify_all();
    if (monitor_thread_.joinable()) {
        monitor_thread_.join();
    }

    if (process_handle_) {
        TerminateProcess(static_cast<HANDLE>(process_handle_), 0);
        WaitForSingleObject(static_cast<HANDLE>(process_handle_), 1500);
        CloseHandle(static_cast<HANDLE>(process_handle_));
        process_handle_ = nullptr;
    }
    if (job_handle_) {
        CloseHandle(static_cast<HANDLE>(job_handle_));
        job_handle_ = nullptr;
    }
    if (!port_file_.empty()) {
        std::error_code ec;
        std::filesystem::remove(port_file_, ec);
    }
}

JsonValue EngineManager::get_status() const {
    std::lock_guard lock(mutex_);
    JsonObject obj;
    obj["state"] = engine_state_;
    obj["ready"] = ready_.load();
    obj["port"] = static_cast<int>(port_);
    obj["error"] = engine_error_;
    obj["updater"] = updater_state_;
    return JsonValue(std::move(obj));
}

JsonValue EngineManager::trigger_update_check() {
    int code = 0;
    std::string resp;
    if (!ready_.load() || !http_call("POST", "/updater/check", "{}", code, resp)) {
        JsonObject err_upd;
        err_upd["status"] = "error";
        err_upd["message"] = "El motor Python no respondió al comprobar yt-dlp.";
        JsonValue val(std::move(err_upd));
        {
            std::lock_guard lock(mutex_);
            updater_state_ = val;
        }
        emit("updater.status", val);
        return get_status();
    }
    if (auto parsed = JsonValue::parse(resp)) {
        if (const auto* upd = parsed->get("updater"); upd && upd->is_object()) {
            {
                std::lock_guard lock(mutex_);
                updater_state_ = *upd;
                poll_updater_requested_ = true;
            }
            emit("updater.status", *upd);
            wake_cv_.notify_one();
        }
    }
    return get_status();
}

uint16_t EngineManager::engine_port() const {
    std::lock_guard lock(mutex_);
    return port_;
}

bool EngineManager::proxy_json(const std::string& method,
                               const std::string& path,
                               const std::string& body,
                               int& status_out,
                               std::string& resp_body_out,
                               int timeout_ms) const {
    if (!ready_.load()) {
        return false;
    }
    return http_call(method, path, body, status_out, resp_body_out, timeout_ms);
}

bool EngineManager::http_call(const std::string& method,
                              const std::string& path,
                              const std::string& body,
                              int& status_out,
                              std::string& resp_body_out,
                              int timeout_ms) const {
    uint16_t target_port = 0;
    {
        std::lock_guard lock(mutex_);
        target_port = port_;
    }
    if (target_port == 0) {
        return false;
    }

    WSADATA wsa{};
    bool wsa_ok = (WSAStartup(MAKEWORD(2, 2), &wsa) == 0);
    if (!wsa_ok) return false;

    SOCKET sock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (sock == INVALID_SOCKET) {
        WSACleanup();
        return false;
    }

    DWORD tv = static_cast<DWORD>(timeout_ms > 0 ? timeout_ms : 2000);
    setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));
    setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(target_port);

    if (connect(sock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
        closesocket(sock);
        WSACleanup();
        return false;
    }

    std::ostringstream req;
    req << method << " " << path << " HTTP/1.1\r\n"
        << "Host: 127.0.0.1:" << target_port << "\r\n"
        << "X-Aether-Token: " << token_ << "\r\n"
        << "Connection: close\r\n";
    if (!body.empty()) {
        req << "Content-Type: application/json\r\n"
            << "Content-Length: " << body.size() << "\r\n";
    } else if (method == "POST") {
        req << "Content-Length: 0\r\n";
    }
    req << "\r\n" << body;

    const std::string req_str = req.str();
    send(sock, req_str.data(), static_cast<int>(req_str.size()), 0);

    std::string raw;
    char buf[4096];
    int n = 0;
    while ((n = recv(sock, buf, sizeof(buf), 0)) > 0) {
        raw.append(buf, static_cast<size_t>(n));
    }

    closesocket(sock);
    WSACleanup();

    auto hdr_end = raw.find("\r\n\r\n");
    if (hdr_end == std::string::npos) {
        return false;
    }
    auto sp1 = raw.find(' ');
    if (sp1 == std::string::npos) return false;
    status_out = std::atoi(raw.c_str() + sp1 + 1);
    resp_body_out = raw.substr(hdr_end + 4);
    return true;
}

}  // namespace aether
