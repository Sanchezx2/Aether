#include <windows.h>
#include <gdiplus.h>
#include <objbase.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <shellapi.h>
#include <commdlg.h>

#include <atomic>
#include <chrono>
#include <cstring>
#include <ctime>
#include <fstream>
#include <string>
#include <thread>
#include <vector>

#include "lily_art.hpp"
#include "resource.h"

namespace {

constexpr int kWinW = 580;
constexpr int kWinH = 360;
constexpr UINT_PTR kAnimTimerId = 1;
constexpr UINT WM_APP_INSTALL_PROGRESS = WM_APP + 10;
constexpr UINT WM_APP_INSTALL_DONE = WM_APP + 11;

constexpr int IDC_EDIT_DIR = 1001;
constexpr int IDC_BTN_BROWSE = 1002;
constexpr int IDC_CHK_DESKTOP = 1003;
constexpr int IDC_CHK_LAUNCH = 1004;
constexpr int IDC_BTN_ACTION = 1005;
constexpr int IDC_BTN_CANCEL = 1006;
constexpr int IDC_BTN_CLOSE = 1007;

struct InstallConfig {
    std::wstring install_dir;
    bool create_desktop_shortcut = true;
    bool launch_after = true;
    bool silent = false;
    bool skip_deps = false;
    DWORD wait_pid = 0;
};

struct ProgressPayload {
    int percent;
    std::wstring message;
};

struct DonePayload {
    bool success;
    std::wstring message;
};

HWND g_hwnd = nullptr;
HWND g_editDir = nullptr;
HWND g_btnBrowse = nullptr;
HWND g_chkDesktop = nullptr;
HWND g_chkLaunch = nullptr;
HWND g_btnAction = nullptr;
HWND g_btnCancel = nullptr;
HWND g_btnClose = nullptr;

HFONT g_fontBody = nullptr;
HFONT g_fontSmall = nullptr;
HBRUSH g_panelBrush = nullptr;
HBRUSH g_inputBrush = nullptr;

int g_progress = 0;
std::wstring g_statusText = L"Listo para instalar en tu equipo";
std::wstring g_installedDir;
bool g_installing = false;
bool g_installSuccess = false;
std::atomic<bool> g_cancelRequested{false};
std::chrono::steady_clock::time_point g_animStart = std::chrono::steady_clock::now();

std::wstring get_known_folder_path(REFKNOWNFOLDERID id) {
    PWSTR raw = nullptr;
    std::wstring out;
    if (SUCCEEDED(SHGetKnownFolderPath(id, 0, nullptr, &raw)) && raw) {
        out = raw;
        CoTaskMemFree(raw);
    }
    return out;
}

std::wstring default_install_dir() {
    wchar_t localApp[MAX_PATH] = {};
    if (GetEnvironmentVariableW(L"LOCALAPPDATA", localApp, MAX_PATH) > 0) {
        return std::wstring(localApp) + L"\\Programs\\Aether";
    }
    std::wstring kf = get_known_folder_path(FOLDERID_LocalAppData);
    if (!kf.empty()) {
        return kf + L"\\Programs\\Aether";
    }
    return L"C:\\Aether";
}

bool ensure_directory_recursive(const std::wstring& dir) {
    if (dir.empty()) return false;
    DWORD attrs = GetFileAttributesW(dir.c_str());
    if (attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_DIRECTORY)) {
        return true;
    }
    size_t pos = 0;
    if (dir.size() >= 2 && dir[1] == L':') {
        pos = 3;
    }
    while ((pos = dir.find(L'\\', pos)) != std::wstring::npos) {
        std::wstring sub = dir.substr(0, pos);
        if (!sub.empty()) {
            CreateDirectoryW(sub.c_str(), nullptr);
        }
        ++pos;
    }
    if (CreateDirectoryW(dir.c_str(), nullptr)) {
        return true;
    }
    attrs = GetFileAttributesW(dir.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_DIRECTORY);
}

void delete_directory_recursive(const std::wstring& dir) {
    WIN32_FIND_DATAW fd = {};
    std::wstring pattern = dir + L"\\*";
    HANDLE hFind = FindFirstFileW(pattern.c_str(), &fd);
    if (hFind == INVALID_HANDLE_VALUE) {
        RemoveDirectoryW(dir.c_str());
        return;
    }
    do {
        if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) {
            continue;
        }
        std::wstring full = dir + L"\\" + fd.cFileName;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            delete_directory_recursive(full);
        } else {
            SetFileAttributesW(full.c_str(), FILE_ATTRIBUTE_NORMAL);
            DeleteFileW(full.c_str());
        }
    } while (FindNextFileW(hFind, &fd));
    FindClose(hFind);
    RemoveDirectoryW(dir.c_str());
}

bool copy_directory_recursive(const std::wstring& src, const std::wstring& dst) {
    if (!ensure_directory_recursive(dst)) return false;
    WIN32_FIND_DATAW fd = {};
    std::wstring pattern = src + L"\\*";
    HANDLE hFind = FindFirstFileW(pattern.c_str(), &fd);
    if (hFind == INVALID_HANDLE_VALUE) return false;

    bool ok = true;
    do {
        if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) {
            continue;
        }
        std::wstring s = src + L"\\" + fd.cFileName;
        std::wstring d = dst + L"\\" + fd.cFileName;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            if (!copy_directory_recursive(s, d)) {
                ok = false;
                break;
            }
        } else {
            SetFileAttributesW(d.c_str(), FILE_ATTRIBUTE_NORMAL);
            bool copied = false;
            for (int attempt = 0; attempt < 6; ++attempt) {
                if (CopyFileW(s.c_str(), d.c_str(), FALSE)) {
                    copied = true;
                    break;
                }
                Sleep(200);
            }
            if (!copied) {
                ok = false;
                break;
            }
        }
    } while (FindNextFileW(hFind, &fd));
    FindClose(hFind);
    return ok;
}

bool run_hidden_command(const std::wstring& cmdLine, DWORD* outExitCode = nullptr, DWORD timeoutMs = 120000) {
    std::vector<wchar_t> buf(cmdLine.begin(), cmdLine.end());
    buf.push_back(L'\0');

    STARTUPINFOW si = {};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;

    PROCESS_INFORMATION pi = {};
    if (!CreateProcessW(nullptr, buf.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
        return false;
    }
    DWORD waitRes = WaitForSingleObject(pi.hProcess, timeoutMs);
    DWORD exitCode = 1;
    if (waitRes == WAIT_OBJECT_0) {
        GetExitCodeProcess(pi.hProcess, &exitCode);
    } else {
        TerminateProcess(pi.hProcess, 1);
        WaitForSingleObject(pi.hProcess, 1000);
        exitCode = WAIT_TIMEOUT;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    if (outExitCode) *outExitCode = exitCode;
    return exitCode == 0;
}

std::string wide_to_utf8(const std::wstring& input) {
    if (input.empty()) return {};
    int needed = WideCharToMultiByte(CP_UTF8, 0, input.data(), static_cast<int>(input.size()), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) return {};
    std::string out(static_cast<size_t>(needed), '\0');
    WideCharToMultiByte(CP_UTF8, 0, input.data(), static_cast<int>(input.size()), out.data(), needed, nullptr, nullptr);
    return out;
}

std::wstring utf8_to_wide(const std::string& input) {
    if (input.empty()) return {};
    int needed = MultiByteToWideChar(CP_UTF8, 0, input.data(), static_cast<int>(input.size()), nullptr, 0);
    if (needed <= 0) return {};
    std::wstring out(static_cast<size_t>(needed), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, input.data(), static_cast<int>(input.size()), out.data(), needed);
    return out;
}

std::wstring trim_w(const std::wstring& s) {
    size_t a = 0;
    while (a < s.size() && (s[a] == L' ' || s[a] == L'\t' || s[a] == L'\r' || s[a] == L'\n')) ++a;
    size_t b = s.size();
    while (b > a && (s[b - 1] == L' ' || s[b - 1] == L'\t' || s[b - 1] == L'\r' || s[b - 1] == L'\n')) --b;
    return s.substr(a, b - a);
}

std::wstring get_env_w(const wchar_t* name) {
    wchar_t buf[MAX_PATH * 2] = {};
    DWORD len = GetEnvironmentVariableW(name, buf, static_cast<DWORD>(std::size(buf)));
    if (len > 0 && len < std::size(buf)) {
        return std::wstring(buf, len);
    }
    return {};
}

bool file_exists_w(const std::wstring& path) {
    if (path.empty()) return false;
    DWORD attrs = GetFileAttributesW(path.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_DIRECTORY);
}

std::wstring installer_log_path() {
    std::wstring localApp = get_env_w(L"LOCALAPPDATA");
    if (localApp.empty()) {
        localApp = get_known_folder_path(FOLDERID_LocalAppData);
    }
    if (localApp.empty()) {
        return {};
    }
    std::wstring logsDir = localApp + L"\\Aether\\logs";
    ensure_directory_recursive(logsDir);
    return logsDir + L"\\installer.log";
}

void log_installer(const std::string& message) {
    std::wstring path = installer_log_path();
    if (path.empty()) return;
    std::ofstream out(wide_to_utf8(path).c_str(), std::ios::binary | std::ios::app);
    if (!out.is_open()) {
        // Fallback using wide Win32 handle for Unicode user paths
        HANDLE h = CreateFileW(path.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (h == INVALID_HANDLE_VALUE) return;
        std::time_t now = std::time(nullptr);
        std::tm tm_utc = {};
        gmtime_s(&tm_utc, &now);
        char ts[32] = {};
        std::strftime(ts, sizeof(ts), "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
        std::string line = "[" + std::string(ts) + "] " + message + "\r\n";
        DWORD written = 0;
        WriteFile(h, line.data(), static_cast<DWORD>(line.size()), &written, nullptr);
        CloseHandle(h);
        return;
    }
    std::time_t now = std::time(nullptr);
    std::tm tm_utc = {};
    gmtime_s(&tm_utc, &now);
    char ts[32] = {};
    std::strftime(ts, sizeof(ts), "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
    out << "[" << ts << "] " << message << "\r\n";
}

bool run_hidden_command_capture(const std::wstring& cmdLine, std::string& outputOut, DWORD timeoutMs, DWORD* outExitCode = nullptr) {
    outputOut.clear();
    SECURITY_ATTRIBUTES sa = {};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;

    HANDLE readPipe = nullptr;
    HANDLE writePipe = nullptr;
    if (!CreatePipe(&readPipe, &writePipe, &sa, 0)) {
        if (outExitCode) *outExitCode = 1;
        return false;
    }
    SetHandleInformation(readPipe, HANDLE_FLAG_INHERIT, 0);

    std::vector<wchar_t> buf(cmdLine.begin(), cmdLine.end());
    buf.push_back(L'\0');

    STARTUPINFOW si = {};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    si.hStdOutput = writePipe;
    si.hStdError = writePipe;
    si.hStdInput = nullptr;

    PROCESS_INFORMATION pi = {};
    BOOL ok = CreateProcessW(nullptr, buf.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi);
    CloseHandle(writePipe);

    if (!ok) {
        DWORD err = GetLastError();
        CloseHandle(readPipe);
        outputOut = "CreateProcessW failed (err=" + std::to_string(err) + ")";
        if (outExitCode) *outExitCode = err;
        return false;
    }

    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
    char chunk[1024];
    bool timedOut = false;

    while (true) {
        DWORD avail = 0;
        while (PeekNamedPipe(readPipe, nullptr, 0, nullptr, &avail, nullptr) && avail > 0) {
            DWORD toRead = avail < sizeof(chunk) ? avail : static_cast<DWORD>(sizeof(chunk));
            DWORD got = 0;
            if (!ReadFile(readPipe, chunk, toRead, &got, nullptr) || got == 0) {
                break;
            }
            if (outputOut.size() < 65536) {
                outputOut.append(chunk, got);
            }
        }

        if (WaitForSingleObject(pi.hProcess, 40) == WAIT_OBJECT_0) {
            while (PeekNamedPipe(readPipe, nullptr, 0, nullptr, &avail, nullptr) && avail > 0) {
                DWORD toRead = avail < sizeof(chunk) ? avail : static_cast<DWORD>(sizeof(chunk));
                DWORD got = 0;
                if (!ReadFile(readPipe, chunk, toRead, &got, nullptr) || got == 0) {
                    break;
                }
                if (outputOut.size() < 65536) {
                    outputOut.append(chunk, got);
                }
            }
            break;
        }

        if (std::chrono::steady_clock::now() >= deadline) {
            timedOut = true;
            TerminateProcess(pi.hProcess, 1);
            WaitForSingleObject(pi.hProcess, 1000);
            break;
        }
    }

    DWORD exitCode = WAIT_TIMEOUT;
    if (!timedOut) {
        GetExitCodeProcess(pi.hProcess, &exitCode);
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    CloseHandle(readPipe);
    if (outExitCode) *outExitCode = exitCode;
    return !timedOut && exitCode == 0;
}

std::wstring find_python312_executable() {
    // 1. Query `py -3.12` launcher directly
    std::string out;
    DWORD exitCode = 1;
    if (run_hidden_command_capture(L"py -3.12 -c \"import sys; print(sys.executable)\"", out, 10000, &exitCode)) {
        std::wstring first = trim_w(utf8_to_wide(out));
        size_t nl = first.find_first_of(L"\r\n");
        if (nl != std::wstring::npos) {
            first = trim_w(first.substr(0, nl));
        }
        if (file_exists_w(first)) {
            return first;
        }
    }

    // 2. Check standard Python 3.12 install locations (works without PATH reload)
    std::vector<std::wstring> candidates;
    std::wstring localApp = get_env_w(L"LOCALAPPDATA");
    if (!localApp.empty()) {
        candidates.push_back(localApp + L"\\Programs\\Python\\Python312\\python.exe");
    }
    std::wstring progFiles = get_env_w(L"ProgramFiles");
    if (!progFiles.empty()) {
        candidates.push_back(progFiles + L"\\Python312\\python.exe");
    }
    std::wstring progFilesX86 = get_env_w(L"ProgramFiles(x86)");
    if (!progFilesX86.empty()) {
        candidates.push_back(progFilesX86 + L"\\Python312\\python.exe");
    }
    candidates.push_back(L"C:\\Python312\\python.exe");

    for (const auto& c : candidates) {
        if (file_exists_w(c)) {
            return c;
        }
    }
    return {};
}

std::wstring find_fallback_python_executable() {
    wchar_t buf[MAX_PATH] = {};
    DWORD len = SearchPathW(nullptr, L"python.exe", nullptr, MAX_PATH, buf, nullptr);
    if (len > 0 && len < MAX_PATH) {
        std::wstring found(buf, len);
        if (found.find(L"WindowsApps") == std::wstring::npos && file_exists_w(found)) {
            return found;
        }
    }
    std::wstring msys = L"C:\\msys64\\ucrt64\\bin\\python.exe";
    if (file_exists_w(msys)) {
        return msys;
    }
    return {};
}

void post_progress(HWND hwnd, int percent, const std::wstring& msg);

void ensure_python_runtime_and_venv(HWND hwnd, bool silent) {
    (void)silent;
    log_installer("=== Verificación de Python 3.12 y entorno venv ===");
    post_progress(hwnd, 68, L"Comprobando Python 3.12...");

    std::wstring pyExe = find_python312_executable();
    if (pyExe.empty()) {
        log_installer("Python 3.12 no encontrado. Ejecutando winget...");
        post_progress(hwnd, 71, L"Instalando Python 3.12 (winget)...");

        std::string wingetOut;
        DWORD wingetCode = 1;
        std::wstring wingetCmd =
            L"winget install -e --id Python.Python.3.12 --silent --accept-package-agreements --accept-source-agreements";
        bool wingetOk = run_hidden_command_capture(wingetCmd, wingetOut, 300000, &wingetCode);
        log_installer("winget exit=" + std::to_string(wingetCode) + " ok=" + (wingetOk ? "true" : "false") +
                      " output=" + wingetOut.substr(0, 1200));

        pyExe = find_python312_executable();
    } else {
        std::string verOut;
        DWORD verCode = 1;
        run_hidden_command_capture(L"\"" + pyExe + L"\" --version", verOut, 5000, &verCode);
        log_installer("Python 3.12 detectado: " + wide_to_utf8(pyExe) + " | " + wide_to_utf8(trim_w(utf8_to_wide(verOut))));
    }

    if (pyExe.empty()) {
        pyExe = find_fallback_python_executable();
        if (!pyExe.empty()) {
            log_installer("Usando Python alternativo detectado: " + wide_to_utf8(pyExe));
        } else {
            log_installer("ADVERTENCIA: No se encontró Python 3.12 ni alternativo. Se continuará con el modo integrado/local.");
            post_progress(hwnd, 80, L"Python no disponible; Aether usará el motor integrado.");
            return;
        }
    }

    std::wstring localApp = get_env_w(L"LOCALAPPDATA");
    if (localApp.empty()) {
        localApp = get_known_folder_path(FOLDERID_LocalAppData);
    }
    if (localApp.empty()) {
        log_installer("ERROR: No se pudo resolver LOCALAPPDATA para crear el venv.");
        return;
    }

    std::wstring venvDir = localApp + L"\\Aether\\venv";
    std::wstring venvPy = venvDir + L"\\Scripts\\python.exe";
    ensure_directory_recursive(localApp + L"\\Aether");

    bool venvValid = false;
    if (file_exists_w(venvPy)) {
        std::string checkOut;
        DWORD checkCode = 1;
        venvValid = run_hidden_command_capture(L"\"" + venvPy + L"\" --version", checkOut, 5000, &checkCode);
    }

    if (!venvValid) {
        post_progress(hwnd, 75, L"Creando entorno aislado de Aether (venv)...");
        log_installer("Creando venv en: " + wide_to_utf8(venvDir));
        std::string venvOut;
        DWORD venvCode = 1;
        if (!run_hidden_command_capture(L"\"" + pyExe + L"\" -m venv \"" + venvDir + L"\"", venvOut, 120000, &venvCode)) {
            log_installer("ERROR creando venv (exit=" + std::to_string(venvCode) + "): " + venvOut.substr(0, 1200));
            return;
        }
    }

    if (!file_exists_w(venvPy)) {
        log_installer("ERROR: Tras crear venv no existe " + wide_to_utf8(venvPy));
        return;
    }

    std::string pipVerOut;
    DWORD pipVerCode = 1;
    if (!run_hidden_command_capture(L"\"" + venvPy + L"\" -m pip --version", pipVerOut, 10000, &pipVerCode)) {
        log_installer("pip no presente en venv; ejecutando ensurepip...");
        std::string ensureOut;
        DWORD ensureCode = 1;
        if (!run_hidden_command_capture(L"\"" + venvPy + L"\" -m ensurepip --upgrade", ensureOut, 60000, &ensureCode)) {
            log_installer("ERROR ensurepip (exit=" + std::to_string(ensureCode) + "): " + ensureOut.substr(0, 1200));
            return;
        }
    }

    post_progress(hwnd, 79, L"Instalando/actualizando pip, ytmusicapi y yt-dlp...");
    std::string pipOut;
    DWORD pipCode = 1;
    std::wstring pipCmd =
        L"\"" + venvPy + L"\" -m pip install --disable-pip-version-check --no-input --upgrade pip ytmusicapi yt-dlp";
    bool pipOk = run_hidden_command_capture(pipCmd, pipOut, 240000, &pipCode);
    if (pipOk) {
        log_installer("Dependencias venv listas (pip, ytmusicapi, yt-dlp).");
    } else {
        log_installer("ADVERTENCIA pip install --upgrade (exit=" + std::to_string(pipCode) + "): " + pipOut.substr(0, 1500));
    }
}

void stop_running_aether() {
    run_hidden_command(L"taskkill /F /IM aether.exe /T");
    Sleep(250);
}

void wait_for_target_aether_exit(DWORD waitPid, const std::wstring& installDir) {
    if (waitPid != 0) {
        log_installer("Esperando cierre limpio del proceso Aether PID=" + std::to_string(waitPid));
        HANDLE hProc = OpenProcess(SYNCHRONIZE, FALSE, waitPid);
        if (hProc) {
            DWORD waitRes = WaitForSingleObject(hProc, 12000);
            CloseHandle(hProc);
            log_installer("Espera PID=" + std::to_string(waitPid) +
                          (waitRes == WAIT_OBJECT_0 ? " finalizada (exit limpio)." : " agotada; forzando cierre."));
        }
    }

    stop_running_aether();

    if (!installDir.empty()) {
        std::wstring targetExe = installDir + L"\\aether.exe";
        if (file_exists_w(targetExe)) {
            for (int attempt = 0; attempt < 16; ++attempt) {
                HANDLE hFile = CreateFileW(
                    targetExe.c_str(),
                    GENERIC_WRITE,
                    0,
                    nullptr,
                    OPEN_EXISTING,
                    FILE_ATTRIBUTE_NORMAL,
                    nullptr);
                if (hFile != INVALID_HANDLE_VALUE) {
                    CloseHandle(hFile);
                    break;
                }
                Sleep(250);
            }
        }
    }
}

bool extract_zip_resource(const std::wstring& outZipPath) {
    HRSRC hRes = FindResourceW(nullptr, MAKEINTRESOURCEW(IDR_AETHER_PAYLOAD), RT_RCDATA);
    if (!hRes) return false;
    HGLOBAL hMem = LoadResource(nullptr, hRes);
    if (!hMem) return false;
    DWORD sz = SizeofResource(nullptr, hRes);
    const void* ptr = LockResource(hMem);
    if (!ptr || sz == 0) return false;

    HANDLE hFile = CreateFileW(outZipPath.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (hFile == INVALID_HANDLE_VALUE) return false;

    DWORD written = 0;
    BOOL ok = WriteFile(hFile, ptr, sz, &written, nullptr);
    CloseHandle(hFile);
    return ok && written == sz;
}

bool create_shortcut(
    const std::wstring& linkPath,
    const std::wstring& targetPath,
    const std::wstring& workDir,
    const std::wstring& iconPath,
    const std::wstring& description)
{
    IShellLinkW* psl = nullptr;
    if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_IShellLinkW, reinterpret_cast<void**>(&psl)))) {
        return false;
    }
    psl->SetPath(targetPath.c_str());
    psl->SetWorkingDirectory(workDir.c_str());
    psl->SetDescription(description.c_str());
    if (!iconPath.empty()) {
        psl->SetIconLocation(iconPath.c_str(), 0);
    }

    IPersistFile* ppf = nullptr;
    bool saved = false;
    if (SUCCEEDED(psl->QueryInterface(IID_IPersistFile, reinterpret_cast<void**>(&ppf)))) {
        saved = SUCCEEDED(ppf->Save(linkPath.c_str(), TRUE));
        ppf->Release();
    }
    psl->Release();
    return saved;
}

void write_reg_sz(HKEY hKey, const wchar_t* name, const std::wstring& val) {
    RegSetValueExW(
        hKey,
        name,
        0,
        REG_SZ,
        reinterpret_cast<const BYTE*>(val.c_str()),
        static_cast<DWORD>((val.size() + 1) * sizeof(wchar_t)));
}

void write_reg_dword(HKEY hKey, const wchar_t* name, DWORD val) {
    RegSetValueExW(hKey, name, 0, REG_DWORD, reinterpret_cast<const BYTE*>(&val), sizeof(val));
}

void register_windows_uninstall_entry(const std::wstring& installDir) {
    HKEY hKey = nullptr;
    const wchar_t* subKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Aether";
    if (RegCreateKeyExW(HKEY_CURRENT_USER, subKey, 0, nullptr, 0, KEY_WRITE, nullptr, &hKey, nullptr) != ERROR_SUCCESS) {
        return;
    }
    const std::wstring exePath = installDir + L"\\aether.exe";
    const std::wstring iconPath = installDir + L"\\aether.ico";
    const std::wstring uninstExe = installDir + L"\\uninstallaether.exe";

    write_reg_sz(hKey, L"DisplayName", L"Aether");
    write_reg_sz(hKey, L"DisplayVersion", L"1.3.1");
    write_reg_sz(hKey, L"Publisher", L"Carlos");
    write_reg_sz(hKey, L"DisplayIcon", GetFileAttributesW(iconPath.c_str()) != INVALID_FILE_ATTRIBUTES ? iconPath : exePath);
    write_reg_sz(hKey, L"InstallLocation", installDir);
    write_reg_sz(hKey, L"UninstallString", L"\"" + uninstExe + L"\"");
    write_reg_sz(hKey, L"QuietUninstallString", L"\"" + uninstExe + L"\" --silent");
    write_reg_dword(hKey, L"NoModify", 1);
    write_reg_dword(hKey, L"NoRepair", 1);
    RegCloseKey(hKey);
}

void post_progress(HWND hwnd, int percent, const std::wstring& msg) {
    if (!hwnd) return;
    auto* payload = new ProgressPayload{percent, msg};
    PostMessageW(hwnd, WM_APP_INSTALL_PROGRESS, 0, reinterpret_cast<LPARAM>(payload));
}

void visual_pause(bool silent, DWORD ms) {
    if (!silent) {
        Sleep(ms);
    }
}

bool perform_install(const InstallConfig& cfg, HWND hwnd, std::wstring& outError) {
    if (cfg.install_dir.empty()) {
        outError = L"La ruta de instalación no es válida.";
        return false;
    }

    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    post_progress(hwnd, 8, L"Verificando sistema y cerrando instancias previas...");
    wait_for_target_aether_exit(cfg.wait_pid, cfg.install_dir);
    visual_pause(cfg.silent, 380);
    if (g_cancelRequested.load()) {
        CoUninitialize();
        outError = L"Instalación cancelada.";
        return false;
    }

    post_progress(hwnd, 18, L"Instalando virus... (es broma, limpiando versión anterior)");
    wchar_t tempBase[MAX_PATH] = {};
    GetTempPathW(MAX_PATH, tempBase);
    std::wstring workRoot = std::wstring(tempBase) + L"aether-setup-" + std::to_wstring(GetCurrentProcessId());
    std::wstring zipPath = workRoot + L"\\payload.zip";
    std::wstring stageDir = workRoot + L"\\stage";
    delete_directory_recursive(workRoot);
    if (!ensure_directory_recursive(stageDir)) {
        CoUninitialize();
        outError = L"No se pudo crear la carpeta temporal de instalación.";
        return false;
    }
    visual_pause(cfg.silent, 420);

    post_progress(hwnd, 34, L"Extrayendo núcleo C++20 y motor de audio...");
    if (!extract_zip_resource(zipPath)) {
        delete_directory_recursive(workRoot);
        CoUninitialize();
        outError = L"No se pudo leer el paquete interno de Aether.";
        return false;
    }

    std::wstring tarCmd = L"tar -xf \"" + zipPath + L"\" -C \"" + stageDir + L"\"";
    if (!run_hidden_command(tarCmd)) {
        std::wstring psCmd =
            L"powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command "
            L"\"Expand-Archive -LiteralPath '" + zipPath + L"' -DestinationPath '" + stageDir + L"' -Force\"";
        if (!run_hidden_command(psCmd)) {
            delete_directory_recursive(workRoot);
            CoUninitialize();
            outError = L"Falló la descompresión del paquete de Aether.";
            return false;
        }
    }
    visual_pause(cfg.silent, 360);

    post_progress(hwnd, 52, L"Encriptando System32... (tranquilo, solo copiando tu música)");
    ensure_directory_recursive(cfg.install_dir);
    if (!copy_directory_recursive(stageDir, cfg.install_dir)) {
        delete_directory_recursive(workRoot);
        CoUninitialize();
        outError = L"No se pudieron copiar los archivos a la carpeta seleccionada.";
        return false;
    }
    delete_directory_recursive(workRoot);
    visual_pause(cfg.silent, 460);

    post_progress(hwnd, 64, L"Verificando integridad de archivos...");
    const std::wstring exePath = cfg.install_dir + L"\\aether.exe";
    const std::wstring loaderPath = cfg.install_dir + L"\\WebView2Loader.dll";
    if (GetFileAttributesW(exePath.c_str()) == INVALID_FILE_ATTRIBUTES ||
        GetFileAttributesW(loaderPath.c_str()) == INVALID_FILE_ATTRIBUTES) {
        CoUninitialize();
        outError = L"Faltan archivos esenciales después de copiar.";
        return false;
    }

    if (!cfg.skip_deps) {
        ensure_python_runtime_and_venv(hwnd, cfg.silent);
    } else {
        log_installer("Omitiendo verificación de dependencias (--skip-deps).");
    }
    visual_pause(cfg.silent, 280);

    post_progress(hwnd, 86, L"Creando accesos directos...");
    const std::wstring iconPath = cfg.install_dir + L"\\aether.ico";
    const std::wstring shortcutIcon =
        (GetFileAttributesW(iconPath.c_str()) != INVALID_FILE_ATTRIBUTES) ? iconPath : exePath;

    if (cfg.create_desktop_shortcut) {
        std::wstring desktop = get_known_folder_path(FOLDERID_Desktop);
        if (!desktop.empty()) {
            create_shortcut(desktop + L"\\Aether.lnk", exePath, cfg.install_dir, shortcutIcon, L"Reproductor de música Aether");
        }
    }

    std::wstring programs = get_known_folder_path(FOLDERID_Programs);
    if (!programs.empty()) {
        std::wstring menuDir = programs + L"\\Aether";
        ensure_directory_recursive(menuDir);
        create_shortcut(menuDir + L"\\Aether.lnk", exePath, cfg.install_dir, shortcutIcon, L"Reproductor de música Aether");
        const std::wstring uninstExe = cfg.install_dir + L"\\uninstallaether.exe";
        if (GetFileAttributesW(uninstExe.c_str()) != INVALID_FILE_ATTRIBUTES) {
            create_shortcut(menuDir + L"\\Desinstalar Aether.lnk", uninstExe, cfg.install_dir, shortcutIcon, L"Desinstalar Aether");
        }
    }
    visual_pause(cfg.silent, 360);

    post_progress(hwnd, 93, L"Robando tus contraseñas... (es broma, registrando Aether en Windows)");
    register_windows_uninstall_entry(cfg.install_dir);
    visual_pause(cfg.silent, 440);

    post_progress(hwnd, 100, L"¡Aether está listo! Que disfrutes de tu música.");
    CoUninitialize();
    return true;
}

void browse_folder() {
    wchar_t current[MAX_PATH] = {};
    GetWindowTextW(g_editDir, current, MAX_PATH);

    BROWSEINFOW bi = {};
    bi.hwndOwner = g_hwnd;
    bi.lpszTitle = L"Elige la carpeta donde instalar Aether:";
    bi.ulFlags = BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE | BIF_USENEWUI;

    LPITEMIDLIST pidl = SHBrowseForFolderW(&bi);
    if (pidl) {
        wchar_t selected[MAX_PATH] = {};
        if (SHGetPathFromIDListW(pidl, selected)) {
            std::wstring path = selected;
            if (path.size() < 7 || _wcsicmp(path.substr(path.size() - 6).c_str(), L"Aether") != 0) {
                if (path.back() != L'\\') path += L'\\';
                path += L"Aether";
            }
            SetWindowTextW(g_editDir, path.c_str());
        }
        CoTaskMemFree(pidl);
    }
}

void launch_installed_aether(const std::wstring& dir) {
    if (dir.empty()) return;
    std::wstring exe = dir + L"\\aether.exe";
    ShellExecuteW(nullptr, L"open", exe.c_str(), nullptr, dir.c_str(), SW_SHOWNORMAL);
}

void start_installation() {
    if (g_installing || g_installSuccess) return;

    wchar_t dirBuf[MAX_PATH] = {};
    GetWindowTextW(g_editDir, dirBuf, MAX_PATH);
    InstallConfig cfg;
    cfg.install_dir = dirBuf;
    while (!cfg.install_dir.empty() && (cfg.install_dir.back() == L' ' || cfg.install_dir.back() == L'\\')) {
        cfg.install_dir.pop_back();
    }
    if (cfg.install_dir.size() == 2 && cfg.install_dir[1] == L':') {
        cfg.install_dir += L'\\';
    }
    cfg.create_desktop_shortcut = (SendMessageW(g_chkDesktop, BM_GETCHECK, 0, 0) == BST_CHECKED);
    cfg.launch_after = (SendMessageW(g_chkLaunch, BM_GETCHECK, 0, 0) == BST_CHECKED);
    cfg.silent = false;

    g_installing = true;
    g_cancelRequested = false;
    g_installedDir = cfg.install_dir;
    EnableWindow(g_editDir, FALSE);
    EnableWindow(g_btnBrowse, FALSE);
    EnableWindow(g_chkDesktop, FALSE);
    EnableWindow(g_chkLaunch, FALSE);
    EnableWindow(g_btnAction, FALSE);
    EnableWindow(g_btnCancel, FALSE);

    HWND targetHwnd = g_hwnd;
    std::thread([cfg, targetHwnd]() {
        std::wstring err;
        bool ok = perform_install(cfg, targetHwnd, err);
        auto* done = new DonePayload{ok, ok ? L"Instalación completada con éxito." : err};
        PostMessageW(targetHwnd, WM_APP_INSTALL_DONE, 0, reinterpret_cast<LPARAM>(done));
    }).detach();
}

void paint_window(HWND hwnd) {
    PAINTSTRUCT ps = {};
    HDC hdc = BeginPaint(hwnd, &ps);

    HDC memDc = CreateCompatibleDC(hdc);
    HBITMAP memBmp = CreateCompatibleBitmap(hdc, kWinW, kWinH);
    HGDIOBJ oldBmp = SelectObject(memDc, memBmp);

    {
        Gdiplus::Graphics g(memDc);
        float elapsed = std::chrono::duration<float>(std::chrono::steady_clock::now() - g_animStart).count();
        aether_art::paint_aether_canvas_background(g, kWinW, kWinH, elapsed);

        // Soft glass panel framing the interactive form
        Gdiplus::GraphicsPath card;
        aether_art::draw_rounded_rect_path(card, 24.0f, 88.0f, 532.0f, 206.0f, 16.0f);
        Gdiplus::SolidBrush cardBg(Gdiplus::Color(224, 19, 18, 34));
        g.FillPath(&cardBg, &card);
        Gdiplus::Pen cardPen(Gdiplus::Color(70, 167, 139, 250), 1.0f);
        g.DrawPath(&cardPen, &card);

        Gdiplus::FontFamily fam(L"Segoe UI");
        Gdiplus::Font titleFont(&fam, 20.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPoint);
        Gdiplus::Font subFont(&fam, 9.8f, Gdiplus::FontStyleRegular, Gdiplus::UnitPoint);
        Gdiplus::Font labelFont(&fam, 9.2f, Gdiplus::FontStyleBold, Gdiplus::UnitPoint);
        Gdiplus::Font statusFont(&fam, 9.2f, Gdiplus::FontStyleRegular, Gdiplus::UnitPoint);

        Gdiplus::SolidBrush whiteBrush(Gdiplus::Color(255, 246, 244, 255));
        Gdiplus::SolidBrush mutedBrush(Gdiplus::Color(255, 188, 180, 224));
        Gdiplus::SolidBrush accentBrush(Gdiplus::Color(255, 196, 181, 253));

        g.DrawString(L"Aether", -1, &titleFont, Gdiplus::PointF(26.0f, 20.0f), &whiteBrush);
        g.DrawString(L"Instalador oficial · Reproductor de música de escritorio", -1, &subFont, Gdiplus::PointF(28.0f, 54.0f), &mutedBrush);
        g.DrawString(L"Carpeta de destino", -1, &labelFont, Gdiplus::PointF(42.0f, 104.0f), &accentBrush);

        // Progress bar + humorous status line
        aether_art::paint_aether_progress_bar(g, 42, 232, 496, 10, g_progress);

        Gdiplus::RectF statusRect(42.0f, 250.0f, 446.0f, 26.0f);
        Gdiplus::StringFormat sf;
        sf.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
        g.DrawString(g_statusText.c_str(), -1, &statusFont, statusRect, &sf, &mutedBrush);

        std::wstring pctText = std::to_wstring(g_progress) + L"%";
        Gdiplus::RectF pctRect(488.0f, 250.0f, 50.0f, 24.0f);
        Gdiplus::StringFormat rf;
        rf.SetAlignment(Gdiplus::StringAlignmentFar);
        g.DrawString(pctText.c_str(), -1, &labelFont, pctRect, &rf, &accentBrush);
    }

    BitBlt(hdc, 0, 0, kWinW, kWinH, memDc, 0, 0, SRCCOPY);
    SelectObject(memDc, oldBmp);
    DeleteObject(memBmp);
    DeleteDC(memDc);

    EndPaint(hwnd, &ps);
}

LRESULT CALLBACK wnd_proc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CREATE: {
            g_fontBody = CreateFontW(-15, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_fontSmall = CreateFontW(-14, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_panelBrush = CreateSolidBrush(RGB(19, 18, 34));
            g_inputBrush = CreateSolidBrush(RGB(28, 26, 48));

            std::wstring initDir = default_install_dir();
            g_btnClose = CreateWindowW(L"BUTTON", L"×", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, kWinW - 44, 16, 28, 28, hwnd, reinterpret_cast<HMENU>(IDC_BTN_CLOSE), nullptr, nullptr);
            g_editDir = CreateWindowExW(WS_EX_CLIENTEDGE, L"EDIT", initDir.c_str(), WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL, 42, 128, 368, 28, hwnd, reinterpret_cast<HMENU>(IDC_EDIT_DIR), nullptr, nullptr);
            g_btnBrowse = CreateWindowW(L"BUTTON", L"Cambiar...", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 420, 128, 118, 28, hwnd, reinterpret_cast<HMENU>(IDC_BTN_BROWSE), nullptr, nullptr);

            g_chkDesktop = CreateWindowW(L"BUTTON", L"Acceso directo en el Escritorio", WS_CHILD | WS_VISIBLE | BS_AUTOCHECKBOX, 42, 170, 260, 24, hwnd, reinterpret_cast<HMENU>(IDC_CHK_DESKTOP), nullptr, nullptr);
            g_chkLaunch = CreateWindowW(L"BUTTON", L"Abrir Aether al finalizar", WS_CHILD | WS_VISIBLE | BS_AUTOCHECKBOX, 42, 198, 240, 24, hwnd, reinterpret_cast<HMENU>(IDC_CHK_LAUNCH), nullptr, nullptr);
            SendMessageW(g_chkDesktop, BM_SETCHECK, BST_CHECKED, 0);
            SendMessageW(g_chkLaunch, BM_SETCHECK, BST_CHECKED, 0);

            g_btnCancel = CreateWindowW(L"BUTTON", L"Cancelar", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 304, 308, 114, 34, hwnd, reinterpret_cast<HMENU>(IDC_BTN_CANCEL), nullptr, nullptr);
            g_btnAction = CreateWindowW(L"BUTTON", L"Instalar Aether", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 428, 308, 128, 34, hwnd, reinterpret_cast<HMENU>(IDC_BTN_ACTION), nullptr, nullptr);

            SendMessageW(g_editDir, WM_SETFONT, reinterpret_cast<WPARAM>(g_fontBody), TRUE);
            SendMessageW(g_chkDesktop, WM_SETFONT, reinterpret_cast<WPARAM>(g_fontSmall), TRUE);
            SendMessageW(g_chkLaunch, WM_SETFONT, reinterpret_cast<WPARAM>(g_fontSmall), TRUE);

            SetTimer(hwnd, kAnimTimerId, 33, nullptr);
            return 0;
        }
        case WM_NCHITTEST: {
            LRESULT hit = DefWindowProcW(hwnd, msg, wParam, lParam);
            if (hit == HTCLIENT) {
                POINT pt{static_cast<short>(LOWORD(lParam)), static_cast<short>(HIWORD(lParam))};
                ScreenToClient(hwnd, &pt);
                if (pt.y < 84 && pt.x < kWinW - 56) {
                    return HTCAPTION;
                }
            }
            return hit;
        }
        case WM_TIMER:
            if (wParam == kAnimTimerId) {
                InvalidateRect(hwnd, nullptr, FALSE);
            }
            return 0;
        case WM_ERASEBKGND:
            return 1;
        case WM_PAINT:
            paint_window(hwnd);
            return 0;
        case WM_CTLCOLORSTATIC:
        case WM_CTLCOLORBTN: {
            HDC hdc = reinterpret_cast<HDC>(wParam);
            SetTextColor(hdc, RGB(228, 224, 248));
            SetBkColor(hdc, RGB(19, 18, 34));
            return reinterpret_cast<LRESULT>(g_panelBrush);
        }
        case WM_CTLCOLOREDIT: {
            HDC hdc = reinterpret_cast<HDC>(wParam);
            SetTextColor(hdc, RGB(244, 242, 255));
            SetBkColor(hdc, RGB(28, 26, 48));
            return reinterpret_cast<LRESULT>(g_inputBrush);
        }
        case WM_DRAWITEM: {
            auto* dis = reinterpret_cast<DRAWITEMSTRUCT*>(lParam);
            if (dis->CtlID == IDC_BTN_ACTION) {
                aether_art::paint_owner_button(dis, true);
                return TRUE;
            }
            if (dis->CtlID == IDC_BTN_CLOSE) {
                aether_art::paint_owner_button(dis, false, true);
                return TRUE;
            }
            aether_art::paint_owner_button(dis, false);
            return TRUE;
        }
        case WM_COMMAND: {
            int id = LOWORD(wParam);
            if (id == IDC_BTN_BROWSE) {
                browse_folder();
            } else if (id == IDC_BTN_ACTION) {
                if (g_installSuccess) {
                    if (SendMessageW(g_chkLaunch, BM_GETCHECK, 0, 0) == BST_CHECKED) {
                        launch_installed_aether(g_installedDir);
                    }
                    DestroyWindow(hwnd);
                } else {
                    start_installation();
                }
            } else if (id == IDC_BTN_CANCEL || id == IDC_BTN_CLOSE) {
                if (!g_installing) {
                    DestroyWindow(hwnd);
                }
            }
            return 0;
        }
        case WM_APP_INSTALL_PROGRESS: {
            auto* p = reinterpret_cast<ProgressPayload*>(lParam);
            if (p) {
                g_progress = p->percent;
                g_statusText = p->message;
                delete p;
                InvalidateRect(hwnd, nullptr, FALSE);
            }
            return 0;
        }
        case WM_APP_INSTALL_DONE: {
            auto* d = reinterpret_cast<DonePayload*>(lParam);
            g_installing = false;
            if (d) {
                if (d->success) {
                    g_installSuccess = true;
                    g_progress = 100;
                    g_statusText = L"¡Aether está listo! Pulsa Finalizar para empezar.";
                    SetWindowTextW(g_btnAction, L"Finalizar");
                    SetWindowTextW(g_btnCancel, L"Cerrar");
                    EnableWindow(g_btnAction, TRUE);
                    EnableWindow(g_btnCancel, TRUE);
                    EnableWindow(g_chkLaunch, TRUE);
                } else {
                    g_statusText = L"Error: " + d->message;
                    EnableWindow(g_editDir, TRUE);
                    EnableWindow(g_btnBrowse, TRUE);
                    EnableWindow(g_chkDesktop, TRUE);
                    EnableWindow(g_chkLaunch, TRUE);
                    EnableWindow(g_btnAction, TRUE);
                    EnableWindow(g_btnCancel, TRUE);
                    MessageBoxW(hwnd, d->message.c_str(), L"Error de instalación", MB_OK | MB_ICONERROR);
                }
                delete d;
            }
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        }
        case WM_DESTROY:
            KillTimer(hwnd, kAnimTimerId);
            if (g_fontBody) DeleteObject(g_fontBody);
            if (g_fontSmall) DeleteObject(g_fontSmall);
            if (g_panelBrush) DeleteObject(g_panelBrush);
            if (g_inputBrush) DeleteObject(g_inputBrush);
            PostQuitMessage(0);
            return 0;
        default:
            return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
}

}  // namespace

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE, PWSTR, int nCmdShow) {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);

    bool silent = false;
    bool skipDeps = false;
    bool relaunch = false;
    DWORD waitPid = 0;
    std::wstring customDir;
    for (int i = 1; i < argc; ++i) {
        std::wstring arg = argv[i];
        if (arg == L"--silent" || arg == L"/S" || arg == L"/s") {
            silent = true;
        } else if (arg == L"--skip-deps") {
            skipDeps = true;
        } else if (arg == L"--relaunch") {
            relaunch = true;
        } else if (arg.rfind(L"--wait-pid=", 0) == 0) {
            waitPid = static_cast<DWORD>(_wtoi(arg.substr(11).c_str()));
        } else if (arg.rfind(L"--dir=", 0) == 0) {
            customDir = arg.substr(6);
            if (customDir.size() >= 2 && customDir.front() == L'"' && customDir.back() == L'"') {
                customDir = customDir.substr(1, customDir.size() - 2);
            }
        }
    }
    if (argv) LocalFree(argv);

    if (silent) {
        InstallConfig cfg;
        cfg.install_dir = customDir.empty() ? default_install_dir() : customDir;
        cfg.create_desktop_shortcut = false;
        cfg.launch_after = relaunch;
        cfg.silent = true;
        cfg.skip_deps = skipDeps;
        cfg.wait_pid = waitPid;
        std::wstring err;
        bool ok = perform_install(cfg, nullptr, err);
        if (ok && cfg.launch_after) {
            log_installer("Relanzando Aether actualizado en: " + wide_to_utf8(cfg.install_dir));
            launch_installed_aether(cfg.install_dir);
        }
        return ok ? 0 : 1;
    }

    Gdiplus::GdiplusStartupInput gdiInput;
    ULONG_PTR gdiToken = 0;
    Gdiplus::GdiplusStartup(&gdiToken, &gdiInput, nullptr);

    WNDCLASSEXW wc = {};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = wnd_proc;
    wc.hInstance = hInst;
    wc.hIcon = LoadIconW(hInst, MAKEINTRESOURCEW(IDI_AETHER_ICON));
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = nullptr;
    wc.lpszClassName = L"AetherInstallerClass";
    RegisterClassExW(&wc);

    int sx = (GetSystemMetrics(SM_CXSCREEN) - kWinW) / 2;
    int sy = (GetSystemMetrics(SM_CYSCREEN) - kWinH) / 2;

    g_hwnd = CreateWindowExW(
        WS_EX_APPWINDOW,
        wc.lpszClassName,
        L"Instalador de Aether",
        WS_POPUP | WS_CLIPCHILDREN | WS_SYSMENU,
        sx,
        sy,
        kWinW,
        kWinH,
        nullptr,
        nullptr,
        hInst,
        nullptr);

    if (g_hwnd && !customDir.empty()) {
        SetWindowTextW(g_editDir, customDir.c_str());
    }

    ShowWindow(g_hwnd, nCmdShow);
    UpdateWindow(g_hwnd);

    MSG msg = {};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    Gdiplus::GdiplusShutdown(gdiToken);
    return static_cast<int>(msg.wParam);
}
