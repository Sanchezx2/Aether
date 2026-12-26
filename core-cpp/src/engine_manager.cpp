#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>

#include "aether/engine_manager.hpp"
#include "aether/utf8_util.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <ctime>
#include <fstream>
#include <sstream>
#include <vector>

namespace aether {

namespace {

std::string utc_now_log_timestamp() {
    auto now = std::chrono::system_clock::now();
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    std::tm tm_utc{};
    gmtime_s(&tm_utc, &t);
    char buf[32]{};
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
    return std::string(buf);
}

void append_engine_log(const std::filesystem::path& logs_dir, const std::string& message) {
    std::error_code ec;
    std::filesystem::create_directories(logs_dir, ec);
    std::ofstream out(logs_dir / L"engine.log", std::ios::binary | std::ios::app);
    if (!out.is_open()) {
        return;
    }
    out << "[" << utc_now_log_timestamp() << "] " << message << "\n";
}

std::wstring trim_wide(std::wstring_view input) {
    size_t start = 0;
    while (start < input.size() && (input[start] == L' ' || input[start] == L'\t' || input[start] == L'\r' || input[start] == L'\n')) {
        ++start;
    }
    size_t end = input.size();
    while (end > start && (input[end - 1] == L' ' || input[end - 1] == L'\t' || input[end - 1] == L'\r' || input[end - 1] == L'\n')) {
        --end;
    }
    return std::wstring(input.substr(start, end - start));
}

std::wstring get_env_wide(const wchar_t* name) {
    wchar_t buf[MAX_PATH * 2]{};
    DWORD len = GetEnvironmentVariableW(name, buf, static_cast<DWORD>(std::size(buf)));
    if (len > 0 && len < std::size(buf)) {
        return std::wstring(buf, len);
    }
    return {};
}

std::wstring probe_py_launcher_312() {
    SECURITY_ATTRIBUTES sa{};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;

    HANDLE read_pipe = nullptr;
    HANDLE write_pipe = nullptr;
    if (!CreatePipe(&read_pipe, &write_pipe, &sa, 0)) {
        return {};
    }
    SetHandleInformation(read_pipe, HANDLE_FLAG_INHERIT, 0);

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    si.hStdOutput = write_pipe;
    si.hStdError = write_pipe;
    si.hStdInput = nullptr;

    std::wstring cmd = L"py -3.12 -c \"import sys; print(sys.executable)\"";
    std::vector<wchar_t> cmd_buf(cmd.begin(), cmd.end());
    cmd_buf.push_back(L'\0');

    PROCESS_INFORMATION pi{};
    BOOL ok = CreateProcessW(
        nullptr,
        cmd_buf.data(),
        nullptr,
        nullptr,
        TRUE,
        CREATE_NO_WINDOW,
        nullptr,
        nullptr,
        &si,
        &pi);
    CloseHandle(write_pipe);

    if (!ok) {
        CloseHandle(read_pipe);
        return {};
    }

    std::string raw;
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(2500);
    char buf[512];
    while (std::chrono::steady_clock::now() < deadline) {
        DWORD avail = 0;
        if (PeekNamedPipe(read_pipe, nullptr, 0, nullptr, &avail, nullptr) && avail > 0) {
            DWORD read_bytes = 0;
            if (ReadFile(read_pipe, buf, static_cast<DWORD>(std::min<DWORD>(avail, sizeof(buf))), &read_bytes, nullptr) && read_bytes > 0) {
                raw.append(buf, read_bytes);
                continue;
            }
        }
        if (WaitForSingleObject(pi.hProcess, 25) == WAIT_OBJECT_0) {
            while (PeekNamedPipe(read_pipe, nullptr, 0, nullptr, &avail, nullptr) && avail > 0) {
                DWORD read_bytes = 0;
                if (!ReadFile(read_pipe, buf, static_cast<DWORD>(std::min<DWORD>(avail, sizeof(buf))), &read_bytes, nullptr) || read_bytes == 0) {
                    break;
                }
                raw.append(buf, read_bytes);
            }
            break;
        }
    }

    DWORD exit_code = 1;
    if (WaitForSingleObject(pi.hProcess, 0) != WAIT_OBJECT_0) {
        TerminateProcess(pi.hProcess, 1);
        WaitForSingleObject(pi.hProcess, 500);
    } else {
        GetExitCodeProcess(pi.hProcess, &exit_code);
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    CloseHandle(read_pipe);

    if (exit_code != 0) {
        return {};
    }
    std::wstring line = trim_wide(utf8_to_wide(raw));
    auto nl = line.find_first_of(L"\r\n");
    if (nl != std::wstring::npos) {
        line = trim_wide(std::wstring_view(line).substr(0, nl));
    }
    std::error_code ec;
    if (!line.empty() && std::filesystem::exists(line, ec) && std::filesystem::is_regular_file(line, ec)) {
        return line;
    }
    return {};
}

std::wstring find_python_executable(const AppPaths& paths, std::string& source_out) {
    std::error_code ec;

    // 1. Bundled embedded Python runtime (<install_dir>\runtime\python.exe)
    const std::filesystem::path embedded_py = paths.runtime_dir / L"python.exe";
    if (std::filesystem::exists(embedded_py, ec)) {
        source_out = "embedded_runtime";
        return embedded_py.wstring();
    }

    // 2. Dedicated Aether user venv (%LOCALAPPDATA%\Aether\venv) - legacy fallback
    const std::filesystem::path user_venv_win = paths.venv_dir / L"Scripts" / L"python.exe";
    if (std::filesystem::exists(user_venv_win, ec)) {
        source_out = "user_venv";
        return user_venv_win.wstring();
    }

    // 2. Local project dev venv
    const std::filesystem::path venv_win = paths.engine_dir / L".venv" / L"Scripts" / L"python.exe";
    if (std::filesystem::exists(venv_win, ec)) {
        source_out = "dev_venv";
        return venv_win.wstring();
    }
    const std::filesystem::path venv_posix = paths.engine_dir / L".venv" / L"bin" / L"python.exe";
    if (std::filesystem::exists(venv_posix, ec)) {
        source_out = "dev_venv";
        return venv_posix.wstring();
    }

    // 3. Known Python 3.12 installation paths (works even without terminal PATH refresh)
    const std::wstring local_app = get_env_wide(L"LOCALAPPDATA");
    const std::wstring prog_files = get_env_wide(L"ProgramFiles");
    const std::wstring prog_files_x86 = get_env_wide(L"ProgramFiles(x86)");
    std::vector<std::filesystem::path> py312_candidates;
    if (!local_app.empty()) {
        py312_candidates.emplace_back(std::filesystem::path(local_app) / L"Programs" / L"Python" / L"Python312" / L"python.exe");
    }
    if (!prog_files.empty()) {
        py312_candidates.emplace_back(std::filesystem::path(prog_files) / L"Python312" / L"python.exe");
    }
    if (!prog_files_x86.empty()) {
        py312_candidates.emplace_back(std::filesystem::path(prog_files_x86) / L"Python312" / L"python.exe");
    }
    py312_candidates.emplace_back(L"C:\\Python312\\python.exe");

    for (const auto& candidate : py312_candidates) {
        if (std::filesystem::exists(candidate, ec)) {
            source_out = "python312_path";
            return candidate.wstring();
        }
    }

    // 4. Windows Python launcher (`py -3.12`)
    if (std::wstring launched = probe_py_launcher_312(); !launched.empty()) {
        source_out = "py_launcher";
        return launched;
    }

    // 5. PATH fallback (skip WindowsApps Store stub when possible)
    wchar_t buf[MAX_PATH]{};
    DWORD len = SearchPathW(nullptr, L"python.exe", nullptr, MAX_PATH, buf, nullptr);
    if (len > 0 && len < MAX_PATH) {
        std::wstring found(buf, len);
        if (found.find(L"WindowsApps") == std::wstring::npos) {
            source_out = "path";
            return found;
        }
    }
    const std::filesystem::path msys_py = L"C:\\msys64\\ucrt64\\bin\\python.exe";
    if (std::filesystem::exists(msys_py, ec)) {
        source_out = "msys";
        return msys_py.wstring();
    }
    if (len > 0 && len < MAX_PATH) {
        source_out = "path_windowsapps";
        return std::wstring(buf, len);
    }
    source_out = "fallback";
    return L"python.exe";
}

std::vector<wchar_t> build_env_block_with_token(const std::string& token,
                                                const AppPaths& paths,
                                                const std::wstring& python_exe) {
    LPWCH raw_env = GetEnvironmentStringsW();
    std::vector<std::wstring> entries;
    std::wstring existing_path;

    if (raw_env) {
        const wchar_t* cur = raw_env;
        while (*cur != L'\0') {
            std::wstring item(cur);
            cur += item.size() + 1;
            if (_wcsnicmp(item.c_str(), L"AETHER_ENGINE_TOKEN=", 20) == 0) {
                continue;
            }
            if (_wcsnicmp(item.c_str(), L"AETHER_INSTALL_DIR=", 19) == 0) {
                continue;
            }
            if (_wcsnicmp(item.c_str(), L"AETHER_BIN_DIR=", 15) == 0) {
                continue;
            }
            if (_wcsnicmp(item.c_str(), L"PYTHONIOENCODING=", 17) == 0) {
                continue;
            }
            if (_wcsnicmp(item.c_str(), L"PATH=", 5) == 0) {
                existing_path = item.substr(5);
                continue;
            }
            entries.push_back(std::move(item));
        }
        FreeEnvironmentStringsW(raw_env);
    }

    std::wstring path_prefix;
    auto add_prefix = [&](const std::filesystem::path& dir) {
        if (dir.empty()) return;
        std::wstring s = dir.wstring();
        if (!path_prefix.empty()) {
            path_prefix.push_back(L';');
        }
        path_prefix += s;
    };
    add_prefix(paths.localappdata_dir / L"bin");
    add_prefix(paths.bin_dir);
    add_prefix(paths.runtime_dir);
    add_prefix(paths.venv_dir / L"Scripts");
    std::filesystem::path py_dir = std::filesystem::path(python_exe).parent_path();
    if (!py_dir.empty()) {
        add_prefix(py_dir);
    }

    std::wstring merged_path = path_prefix;
    if (!existing_path.empty()) {
        if (!merged_path.empty()) {
            merged_path.push_back(L';');
        }
        merged_path += existing_path;
    }

    entries.push_back(L"PATH=" + merged_path);
    entries.push_back(L"AETHER_ENGINE_TOKEN=" + utf8_to_wide(token));
    entries.push_back(L"AETHER_INSTALL_DIR=" + paths.exe_dir.wstring());
    entries.push_back(L"AETHER_BIN_DIR=" + paths.bin_dir.wstring());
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

void EngineManager::append_log(const std::string& message) const {
    append_engine_log(paths_.logs_dir, message);
}

void EngineManager::set_event_emitter(EventEmitter emitter) {
    bool emit_now = false;
    {
        std::lock_guard lock(mutex_);
        emitter_ = std::move(emitter);
        emit_now = (emitter_ != nullptr) &&
                   (engine_state_ == "ready" || engine_state_ == "error" || engine_state_ == "unavailable");
    }
    if (emit_now) {
        emit("engine.status", get_status());
    }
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
        engine_state_ = "starting";
        engine_error_.clear();
        poll_updater_requested_ = true;
    }
    if (!spawn_process()) {
        emit("engine.status", get_status());
        return false;
    }
    monitor_thread_ = std::thread(&EngineManager::monitor_loop, this);
    return true;
}

bool EngineManager::restart_async() {
    append_engine_log(paths_.logs_dir, "[engine_manager] Restart requested by UI.");
    stop();
    return start_async();
}

bool EngineManager::spawn_process() {
    paths_.ensure_user_dirs();
    std::filesystem::path script_path = paths_.engine_dir / L"run_engine.py";
    std::error_code ec;
    if (!std::filesystem::exists(script_path, ec)) {
        append_engine_log(paths_.logs_dir, "[engine_manager] ERROR: Missing engine-python/run_engine.py");
        std::lock_guard lock(mutex_);
        engine_state_ = "unavailable";
        engine_error_ = "No se encontró engine-python/run_engine.py";
        JsonObject err_upd;
        err_upd["status"] = "error";
        err_upd["message"] = engine_error_;
        updater_state_ = JsonValue(std::move(err_upd));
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

    std::string py_source;
    std::wstring python_exe = find_python_executable(paths_, py_source);
    {
        std::lock_guard lock(mutex_);
        python_exe_ = wide_to_utf8(python_exe);
        python_source_ = py_source;
    }
    append_engine_log(paths_.logs_dir, "[engine_manager] Spawning Python engine [source=" + py_source + "] exe=" + wide_to_utf8(python_exe));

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

    std::vector<wchar_t> env_block = build_env_block_with_token(token_, paths_, python_exe);

    SECURITY_ATTRIBUTES sa{};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;
    const std::filesystem::path stderr_log_path = paths_.logs_dir / L"engine-stderr.log";
    HANDLE h_log = CreateFileW(
        stderr_log_path.c_str(),
        FILE_APPEND_DATA,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        &sa,
        OPEN_ALWAYS,
        FILE_ATTRIBUTE_NORMAL,
        nullptr);

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    BOOL inherit_handles = FALSE;
    if (h_log != INVALID_HANDLE_VALUE) {
        si.dwFlags = STARTF_USESTDHANDLES;
        si.hStdOutput = h_log;
        si.hStdError = h_log;
        si.hStdInput = nullptr;
        inherit_handles = TRUE;
        stderr_log_handle_ = h_log;
    }

    PROCESS_INFORMATION pi{};

    BOOL ok = CreateProcessW(
        nullptr,
        cmd_buf.data(),
        nullptr,
        nullptr,
        inherit_handles,
        CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
        env_block.data(),
        paths_.engine_dir.wstring().c_str(),
        &si,
        &pi);

    if (!ok) {
        DWORD err = GetLastError();
        if (stderr_log_handle_) {
            CloseHandle(static_cast<HANDLE>(stderr_log_handle_));
            stderr_log_handle_ = nullptr;
        }
        append_engine_log(paths_.logs_dir, "[engine_manager] ERROR: CreateProcessW failed (err=" + std::to_string(err) + ") [source=" + py_source + "] exe=" + wide_to_utf8(python_exe));
        std::lock_guard lock(mutex_);
        engine_state_ = "error";
        engine_error_ = "No se pudo lanzar Python (" + std::to_string(err) + ")";
        JsonObject err_upd;
        err_upd["status"] = "error";
        err_upd["message"] = engine_error_;
        updater_state_ = JsonValue(std::move(err_upd));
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

    // Wait up to 8 seconds for port_file_ while detecting early process exit
    uint16_t bound_port = 0;
    bool exited_early = false;
    DWORD exit_code = 0;
    for (int i = 0; i < 160 && !stop_requested_.load(); ++i) {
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
            exited_early = true;
            GetExitCodeProcess(static_cast<HANDLE>(process_handle_), &exit_code);
            break;
        }
        std::this_thread::sleep_for(50ms);
    }

    if (stop_requested_.load()) {
        return;
    }

    if (bound_port == 0) {
        if (exited_early) {
            append_engine_log(paths_.logs_dir, "[engine_manager] ERROR: Python exited early (exitCode=" + std::to_string(exit_code) + ") — see engine-stderr.log");
        } else {
            append_engine_log(paths_.logs_dir, "[engine_manager] ERROR: Python startup timeout (8000ms) — see engine-stderr.log");
            if (process_handle_) {
                TerminateProcess(static_cast<HANDLE>(process_handle_), 1);
            }
        }
        JsonValue upd_snapshot;
        {
            std::lock_guard lock(mutex_);
            engine_state_ = "error";
            engine_error_ = exited_early
                                ? ("El motor Python se cerró al arrancar (código " + std::to_string(exit_code) + ").")
                                : "El motor Python no abrió su puerto local a tiempo (8s).";
            JsonObject err_upd;
            err_upd["status"] = exited_early ? "error" : "timeout";
            err_upd["message"] = engine_error_;
            updater_state_ = JsonValue(std::move(err_upd));
            upd_snapshot = updater_state_;
        }
        emit("updater.status", upd_snapshot);
        emit("engine.status", get_status());
        return;
    }

    append_engine_log(paths_.logs_dir, "[engine_manager] Python engine ready on port " + std::to_string(bound_port));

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
    if (stderr_log_handle_) {
        CloseHandle(static_cast<HANDLE>(stderr_log_handle_));
        stderr_log_handle_ = nullptr;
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
    obj["pythonExe"] = python_exe_;
    obj["pythonSource"] = python_source_;
    obj["updater"] = updater_state_;
    return JsonValue(std::move(obj));
}

JsonValue EngineManager::trigger_update_check() {
    int code = 0;
    std::string resp;
    if (!ready_.load() || !http_call("POST", "/updater/check", "{\"force\":true}", code, resp)) {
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
