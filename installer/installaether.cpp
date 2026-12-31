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
#include <cwctype>
#include <fstream>
#include <string>
#include <thread>
#include <vector>

#include "aether/app_metadata.hpp"
#include "lily_art.hpp"
#include "resource.h"

namespace {

constexpr int kWinW = 580;
constexpr int kWinH = 360;
constexpr int kSplitX = 220;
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
    bool app_only = false;
    bool skip_deps = false;  // Kept for backward CLI compatibility (no-op: no winget/pip)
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
std::wstring g_activeLogDir;
bool g_installing = false;
bool g_installSuccess = false;
bool g_optDesktop = true;
bool g_optLaunch = true;
Gdiplus::Image* g_espeonImg = nullptr;
IStream* g_espeonStream = nullptr;
std::atomic<bool> g_cancelRequested{false};
std::chrono::steady_clock::time_point g_animStart = std::chrono::steady_clock::now();

void load_espeon_png_resource(HINSTANCE hInst) {
    if (g_espeonImg) return;
    HRSRC hRes = FindResourceW(hInst, MAKEINTRESOURCEW(IDR_ESPEON_PNG), RT_RCDATA);
    if (!hRes) return;
    DWORD sz = SizeofResource(hInst, hRes);
    if (sz == 0) return;
    HGLOBAL hData = LoadResource(hInst, hRes);
    if (!hData) return;
    const void* src = LockResource(hData);
    if (!src) return;
    HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, sz);
    if (!hMem) return;
    void* dst = GlobalLock(hMem);
    if (!dst) {
        GlobalFree(hMem);
        return;
    }
    std::memcpy(dst, src, sz);
    GlobalUnlock(hMem);
    IStream* stream = nullptr;
    if (FAILED(CreateStreamOnHGlobal(hMem, TRUE, &stream)) || !stream) {
        GlobalFree(hMem);
        return;
    }
    auto* img = Gdiplus::Image::FromStream(stream);
    if (img && img->GetLastStatus() == Gdiplus::Ok) {
        g_espeonStream = stream;
        g_espeonImg = img;
    } else {
        delete img;
        stream->Release();
    }
}

void release_espeon_png_resource() {
    if (g_espeonImg) {
        delete g_espeonImg;
        g_espeonImg = nullptr;
    }
    if (g_espeonStream) {
        g_espeonStream->Release();
        g_espeonStream = nullptr;
    }
}

void enable_win11_rounded_corners(HWND hwnd) {
    HMODULE hDwm = LoadLibraryW(L"dwmapi.dll");
    if (!hDwm) return;
    using DwmSetWindowAttributeFn = HRESULT(WINAPI*)(HWND, DWORD, LPCVOID, DWORD);
    auto fn = reinterpret_cast<DwmSetWindowAttributeFn>(GetProcAddress(hDwm, "DwmSetWindowAttribute"));
    if (fn) {
        const DWORD attrCornerPref = 33;  // DWMWA_WINDOW_CORNER_PREFERENCE
        const DWORD prefRound = 2;        // DWMWCP_ROUND
        fn(hwnd, attrCornerPref, &prefRound, sizeof(prefRound));
    }
    FreeLibrary(hDwm);
}

std::wstring get_known_folder_path(REFKNOWNFOLDERID id) {
    PWSTR raw = nullptr;
    std::wstring out;
    if (SUCCEEDED(SHGetKnownFolderPath(id, 0, nullptr, &raw)) && raw) {
        out = raw;
        CoTaskMemFree(raw);
    }
    return out;
}

std::wstring get_env_w(const wchar_t* name) {
    wchar_t buf[MAX_PATH * 2] = {};
    DWORD len = GetEnvironmentVariableW(name, buf, static_cast<DWORD>(std::size(buf)));
    if (len > 0 && len < std::size(buf)) {
        return std::wstring(buf, len);
    }
    return {};
}

std::wstring default_install_dir() {
    std::wstring localApp = get_env_w(L"LOCALAPPDATA");
    if (localApp.empty()) {
        localApp = get_known_folder_path(FOLDERID_LocalAppData);
    }
    if (!localApp.empty()) {
        return localApp + L"\\Programs\\" + aether::kInstallFolderNameW;
    }
    return std::wstring(L"C:\\") + aether::kInstallFolderNameW;
}

bool file_exists_w(const std::wstring& path) {
    if (path.empty()) return false;
    DWORD attrs = GetFileAttributesW(path.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_DIRECTORY);
}

bool dir_exists_w(const std::wstring& path) {
    if (path.empty()) return false;
    DWORD attrs = GetFileAttributesW(path.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_DIRECTORY);
}

bool ensure_directory_recursive(const std::wstring& dir) {
    if (dir.empty()) return false;
    if (dir_exists_w(dir)) return true;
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
    return dir_exists_w(dir);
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

bool is_runtime_or_bin_entry(const wchar_t* name) {
    return _wcsicmp(name, L"runtime") == 0 || _wcsicmp(name, L"bin") == 0;
}

bool copy_directory_recursive(const std::wstring& src, const std::wstring& dst, bool skipTopRuntimeAndBin = false) {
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
        if (skipTopRuntimeAndBin && (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) && is_runtime_or_bin_entry(fd.cFileName)) {
            continue;
        }
        std::wstring s = src + L"\\" + fd.cFileName;
        std::wstring d = dst + L"\\" + fd.cFileName;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            if (!copy_directory_recursive(s, d, false)) {
                ok = false;
                break;
            }
        } else {
            SetFileAttributesW(d.c_str(), FILE_ATTRIBUTE_NORMAL);
            bool copied = false;
            for (int attempt = 0; attempt < 8; ++attempt) {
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

std::string wide_to_utf8(const std::wstring& input) {
    if (input.empty()) return {};
    int needed = WideCharToMultiByte(CP_UTF8, 0, input.data(), static_cast<int>(input.size()), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) return {};
    std::string out(static_cast<size_t>(needed), '\0');
    WideCharToMultiByte(CP_UTF8, 0, input.data(), static_cast<int>(input.size()), out.data(), needed, nullptr, nullptr);
    return out;
}

void append_log_file(const std::wstring& path, const std::string& line) {
    if (path.empty()) return;
    HANDLE h = CreateFileW(
        path.c_str(),
        FILE_APPEND_DATA,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        nullptr,
        OPEN_ALWAYS,
        FILE_ATTRIBUTE_NORMAL,
        nullptr);
    if (h == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    WriteFile(h, line.data(), static_cast<DWORD>(line.size()), &written, nullptr);
    CloseHandle(h);
}

void log_installer(const std::string& message) {
    std::time_t now = std::time(nullptr);
    std::tm tm_utc = {};
    gmtime_s(&tm_utc, &now);
    char ts[32] = {};
    std::strftime(ts, sizeof(ts), "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
    std::string line = "[" + std::string(ts) + "] " + message + "\r\n";

    // Primary log under <install_dir>\logs\installer.log
    if (!g_activeLogDir.empty()) {
        ensure_directory_recursive(g_activeLogDir);
        append_log_file(g_activeLogDir + L"\\installer.log", line);
    }

    // Mirror log under %LOCALAPPDATA%\<AppDataFolder>\logs\installer.log
    std::wstring localApp = get_env_w(L"LOCALAPPDATA");
    if (localApp.empty()) {
        localApp = get_known_folder_path(FOLDERID_LocalAppData);
    }
    if (!localApp.empty()) {
        std::wstring userLogs = localApp + L"\\" + aether::kAppDataFolderW + L"\\logs";
        ensure_directory_recursive(userLogs);
        append_log_file(userLogs + L"\\installer.log", line);
    }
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
        if (outExitCode) *outExitCode = GetLastError();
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

std::wstring find_system_tar() {
    wchar_t sysDir[MAX_PATH] = {};
    UINT len = GetSystemDirectoryW(sysDir, MAX_PATH);
    if (len > 0 && len < MAX_PATH) {
        std::wstring candidate = std::wstring(sysDir, len) + L"\\tar.exe";
        if (file_exists_w(candidate)) {
            return candidate;
        }
    }
    return L"tar.exe";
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

bool wait_for_file_writable(const std::wstring& path, int maxAttempts, DWORD sleepMs) {
    if (!file_exists_w(path)) return true;
    for (int attempt = 0; attempt < maxAttempts; ++attempt) {
        HANDLE hFile = CreateFileW(
            path.c_str(),
            GENERIC_WRITE,
            0,
            nullptr,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            nullptr);
        if (hFile != INVALID_HANDLE_VALUE) {
            CloseHandle(hFile);
            return true;
        }
        Sleep(sleepMs);
    }
    return false;
}

bool wait_for_mutex_release(const wchar_t* mutexName, DWORD timeoutMs) {
    auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(timeoutMs);
    while (std::chrono::steady_clock::now() < deadline) {
        HANDLE hMutex = OpenMutexW(SYNCHRONIZE, FALSE, mutexName);
        if (!hMutex) {
            return true;
        }
        DWORD res = WaitForSingleObject(hMutex, 120);
        if (res == WAIT_OBJECT_0 || res == WAIT_ABANDONED) {
            ReleaseMutex(hMutex);
            CloseHandle(hMutex);
            return true;
        }
        CloseHandle(hMutex);
        Sleep(100);
    }
    return false;
}

void stop_running_aether_gracefully() {
    HWND existing = FindWindowW(aether::kMainWindowClassName, nullptr);
    if (existing) {
        DWORD pid = 0;
        GetWindowThreadProcessId(existing, &pid);
        log_installer("Enviando WM_CLOSE a la ventana existente PID=" + std::to_string(pid));
        PostMessageW(existing, WM_CLOSE, 0, 0);

        if (pid != 0) {
            HANDLE hProc = OpenProcess(SYNCHRONIZE, FALSE, pid);
            if (hProc) {
                DWORD waitRes = WaitForSingleObject(hProc, 5000);
                CloseHandle(hProc);
                if (waitRes == WAIT_OBJECT_0) {
                    log_installer("Instancia previa cerrada limpiamente via WM_CLOSE.");
                    return;
                }
            }
        }
    }
    if (wait_for_mutex_release(aether::kSingleInstanceMutexName, 1200)) {
        return;
    }

    log_installer("La instancia previa no cerró a tiempo; usando taskkill como respaldo.");
    std::wstring killCmd = std::wstring(L"taskkill /F /IM ") + aether::kExeNameW + L" /T";
    DWORD killCode = 0;
    run_hidden_command(killCmd, &killCode, 8000);
    log_installer("taskkill exit=" + std::to_string(killCode));
    Sleep(250);
}

void wait_for_target_aether_exit(DWORD waitPid, const std::wstring& installDir) {
    if (waitPid != 0) {
        log_installer("Esperando cierre limpio del proceso PID=" + std::to_string(waitPid));
        HANDLE hProc = OpenProcess(SYNCHRONIZE, FALSE, waitPid);
        if (hProc) {
            DWORD waitRes = WaitForSingleObject(hProc, 12000);
            CloseHandle(hProc);
            log_installer("Espera PID=" + std::to_string(waitPid) +
                          (waitRes == WAIT_OBJECT_0 ? " finalizada (exit limpio)." : " agotada; comprobando cierre."));
        }
    }

    stop_running_aether_gracefully();
    wait_for_mutex_release(aether::kSingleInstanceMutexName, 2000);

    if (!installDir.empty()) {
        std::wstring targetExe = installDir + L"\\" + aether::kExeNameW;
        bool writable = wait_for_file_writable(targetExe, 20, 250);
        log_installer(std::string("Verificación de bloqueo sobre binario principal: ") +
                      (writable ? "libre para escritura." : "ADVERTENCIA sigue bloqueado."));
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
    if (RegCreateKeyExW(HKEY_CURRENT_USER, aether::kUninstallRegSubKeyW, 0, nullptr, 0, KEY_WRITE, nullptr, &hKey, nullptr) != ERROR_SUCCESS) {
        log_installer("ADVERTENCIA: No se pudo registrar la entrada de desinstalación en HKCU.");
        return;
    }
    const std::wstring exePath = installDir + L"\\" + aether::kExeNameW;
    const std::wstring iconPath = installDir + L"\\aether.ico";
    const std::wstring uninstExe = installDir + L"\\" + aether::kUninstallerNameW;

    write_reg_sz(hKey, L"DisplayName", aether::kAppNameW);
    write_reg_sz(hKey, L"DisplayVersion", aether::kAppVersionW);
    write_reg_sz(hKey, L"Publisher", aether::kAppPublisherW);
    write_reg_sz(hKey, L"DisplayIcon", file_exists_w(iconPath) ? iconPath : exePath);
    write_reg_sz(hKey, L"InstallLocation", installDir);
    write_reg_sz(hKey, L"UninstallString", L"\"" + uninstExe + L"\"");
    write_reg_sz(hKey, L"QuietUninstallString", L"\"" + uninstExe + L"\" --silent");
    write_reg_dword(hKey, L"NoModify", 1);
    write_reg_dword(hKey, L"NoRepair", 1);
    RegCloseKey(hKey);
    log_installer("Entrada de desinstalación registrada: DisplayVersion=" + std::string(aether::kAppVersion));
}

bool perform_install(const InstallConfig& cfg, HWND hwnd, std::wstring& outError) {
    if (cfg.install_dir.empty()) {
        outError = L"La ruta de instalación no es válida.";
        return false;
    }

    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    // Ensure install dir & logs dir exist right away so everything stays inside the install folder.
    if (!ensure_directory_recursive(cfg.install_dir)) {
        CoUninitialize();
        outError = L"No se pudo crear la carpeta de instalación seleccionada.";
        return false;
    }
    g_activeLogDir = cfg.install_dir + L"\\logs";
    ensure_directory_recursive(g_activeLogDir);

    log_installer("=== Inicio de instalación " + std::string(aether::kAppName) + " v" + std::string(aether::kAppVersion) +
                  " dir=\"" + wide_to_utf8(cfg.install_dir) + "\"" +
                  " silent=" + (cfg.silent ? "true" : "false") +
                  " appOnly=" + (cfg.app_only ? "true" : "false") + " ===");

    post_progress(hwnd, 10, L"Cerrando instancias previas de forma segura...");
    wait_for_target_aether_exit(cfg.wait_pid, cfg.install_dir);
    visual_pause(cfg.silent, 240);
    if (g_cancelRequested.load()) {
        log_installer("Instalación cancelada por el usuario.");
        CoUninitialize();
        outError = L"Instalación cancelada.";
        return false;
    }

    post_progress(hwnd, 22, L"Preparando carpeta temporal de despliegue...");
    // Keep staging strictly inside the installation folder (no hidden scripts in %TEMP%).
    std::wstring workRoot = cfg.install_dir + L"\\.staging-" + std::to_wstring(GetCurrentProcessId());
    std::wstring zipPath = workRoot + L"\\payload.zip";
    std::wstring stageDir = workRoot + L"\\files";
    delete_directory_recursive(workRoot);
    if (!ensure_directory_recursive(stageDir)) {
        log_installer("ERROR: No se pudo crear staging en " + wide_to_utf8(stageDir));
        CoUninitialize();
        outError = L"No se pudo preparar la extracción dentro de la carpeta de instalación.";
        return false;
    }

    post_progress(hwnd, 36, L"Extrayendo núcleo y recursos integrados...");
    if (!extract_zip_resource(zipPath)) {
        log_installer("ERROR: extract_zip_resource falló.");
        delete_directory_recursive(workRoot);
        CoUninitialize();
        outError = L"No se pudo leer el paquete interno de la aplicación.";
        return false;
    }

    std::wstring tarExe = find_system_tar();
    std::wstring tarCmd = L"\"" + tarExe + L"\" -xf \"" + zipPath + L"\" -C \"" + stageDir + L"\"";
    DWORD tarExit = 1;
    if (!run_hidden_command(tarCmd, &tarExit, 180000)) {
        log_installer("ERROR: tar.exe falló con exit=" + std::to_string(tarExit));
        delete_directory_recursive(workRoot);
        CoUninitialize();
        outError = L"Falló la descompresión del paquete con tar.exe (Windows).";
        return false;
    }
    log_installer("Payload extraído con tar.exe.");

    post_progress(hwnd, 60, cfg.app_only ? L"Actualizando archivos de la aplicación..." : L"Instalando archivos y runtime local...");
    if (!copy_directory_recursive(stageDir, cfg.install_dir, cfg.app_only)) {
        log_installer("ERROR: copy_directory_recursive falló.");
        delete_directory_recursive(workRoot);
        CoUninitialize();
        outError = L"No se pudieron copiar los archivos a la carpeta seleccionada.";
        return false;
    }
    delete_directory_recursive(workRoot);
    log_installer(cfg.app_only ? "Archivos de aplicación actualizados (runtime y bin preservados)." : "Copia completa finalizada.");

    post_progress(hwnd, 76, L"Verificando integridad de la instalación...");
    const std::wstring exePath = cfg.install_dir + L"\\" + aether::kExeNameW;
    const std::wstring loaderPath = cfg.install_dir + L"\\WebView2Loader.dll";
    if (!file_exists_w(exePath) || !file_exists_w(loaderPath)) {
        log_installer("ERROR: Faltan binarios esenciales tras copiar.");
        CoUninitialize();
        outError = L"Faltan archivos esenciales después de copiar.";
        return false;
    }

    const std::wstring embeddedPy = cfg.install_dir + L"\\runtime\\python.exe";
    const std::wstring embeddedYtDlp = cfg.install_dir + L"\\bin\\yt-dlp.exe";
    const bool hasEmbeddedPy = file_exists_w(embeddedPy);
    const bool hasEmbeddedYtDlp = file_exists_w(embeddedYtDlp);
    log_installer(std::string("Estado runtime embebido: python=") + (hasEmbeddedPy ? "OK" : "ausente") +
                  " yt-dlp.exe=" + (hasEmbeddedYtDlp ? "OK" : "ausente"));
    if (!hasEmbeddedPy || !hasEmbeddedYtDlp) {
        post_progress(hwnd, 80, L"Instalación base lista (runtime externo o modo local).");
    }
    visual_pause(cfg.silent, 180);

    post_progress(hwnd, 88, L"Creando accesos directos...");
    const std::wstring iconPath = cfg.install_dir + L"\\aether.ico";
    const std::wstring shortcutIcon = file_exists_w(iconPath) ? iconPath : exePath;
    const std::wstring appName = aether::kAppNameW;
    const std::wstring shortcutDesc = std::wstring(aether::kAppTaglineW);

    if (cfg.create_desktop_shortcut) {
        std::wstring desktop = get_known_folder_path(FOLDERID_Desktop);
        if (!desktop.empty()) {
            create_shortcut(desktop + L"\\" + appName + L".lnk", exePath, cfg.install_dir, shortcutIcon, shortcutDesc);
        }
    }

    std::wstring programs = get_known_folder_path(FOLDERID_Programs);
    if (!programs.empty()) {
        std::wstring menuDir = programs + L"\\" + appName;
        ensure_directory_recursive(menuDir);
        create_shortcut(menuDir + L"\\" + appName + L".lnk", exePath, cfg.install_dir, shortcutIcon, shortcutDesc);
        const std::wstring uninstExe = cfg.install_dir + L"\\" + aether::kUninstallerNameW;
        if (file_exists_w(uninstExe)) {
            create_shortcut(menuDir + L"\\Desinstalar " + appName + L".lnk", uninstExe, cfg.install_dir, shortcutIcon, L"Desinstalar " + appName);
        }
    }
    visual_pause(cfg.silent, 160);

    post_progress(hwnd, 94, L"Registrando aplicación en Windows...");
    register_windows_uninstall_entry(cfg.install_dir);
    SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
    log_installer("Notificación SHChangeNotify(SHCNE_ASSOCCHANGED) enviada para refrescar caché de iconos.");
    visual_pause(cfg.silent, 160);

    post_progress(hwnd, 100, L"¡Instalación completada! Todo está listo.");
    log_installer("=== Instalación finalizada con éxito ===");
    CoUninitialize();
    return true;
}

void browse_folder() {
    wchar_t current[MAX_PATH] = {};
    GetWindowTextW(g_editDir, current, MAX_PATH);

    BROWSEINFOW bi = {};
    bi.hwndOwner = g_hwnd;
    bi.lpszTitle = L"Elige la carpeta donde instalar la aplicación:";
    bi.ulFlags = BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE | BIF_USENEWUI;

    LPITEMIDLIST pidl = SHBrowseForFolderW(&bi);
    if (pidl) {
        wchar_t selected[MAX_PATH] = {};
        if (SHGetPathFromIDListW(pidl, selected)) {
            std::wstring path = selected;
            std::wstring folderName = aether::kInstallFolderNameW;
            if (path.size() < folderName.size() + 1 ||
                _wcsicmp(path.substr(path.size() - folderName.size()).c_str(), folderName.c_str()) != 0) {
                if (!path.empty() && path.back() != L'\\') path += L'\\';
                path += folderName;
            }
            SetWindowTextW(g_editDir, path.c_str());
        }
        CoTaskMemFree(pidl);
    }
}

void launch_installed_aether(const std::wstring& dir) {
    if (dir.empty()) return;
    std::wstring exe = dir + L"\\" + aether::kExeNameW;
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
    cfg.create_desktop_shortcut = g_optDesktop;
    cfg.launch_after = g_optLaunch;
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
        aether_art::paint_split_pane_background(g, kWinW, kWinH, kSplitX, elapsed);

        // Left panel (0..220): Espeon emblem + editorial title + version subtitle
        const Gdiplus::RectF emblemRect(58.0f, 86.0f, 104.0f, 104.0f);
        if (g_espeonImg) {
            Gdiplus::GraphicsState is = g.Save();
            g.SetInterpolationMode(Gdiplus::InterpolationModeHighQualityBicubic);
            g.SetCompositingQuality(Gdiplus::CompositingQualityHighQuality);
            g.DrawImage(g_espeonImg, emblemRect);
            g.Restore(is);
        } else {
            Gdiplus::SolidBrush fbBrush(Gdiplus::Color(110, 167, 139, 250));
            g.FillEllipse(&fbBrush, 72.0f, 100.0f, 76.0f, 76.0f);
        }

        Gdiplus::FontFamily fam(L"Segoe UI");
        Gdiplus::Font brandFont(&fam, 16.0f, Gdiplus::FontStyleBold, Gdiplus::UnitPoint);
        Gdiplus::Font subLeftFont(&fam, 8.4f, Gdiplus::FontStyleRegular, Gdiplus::UnitPoint);
        Gdiplus::Font headerFont(&fam, 10.5f, Gdiplus::FontStyleBold, Gdiplus::UnitPoint);
        Gdiplus::Font labelFont(&fam, 8.9f, Gdiplus::FontStyleBold, Gdiplus::UnitPoint);
        Gdiplus::Font statusFont(&fam, 8.7f, Gdiplus::FontStyleRegular, Gdiplus::UnitPoint);
        Gdiplus::Font pctFont(&fam, 8.8f, Gdiplus::FontStyleBold, Gdiplus::UnitPoint);

        Gdiplus::SolidBrush whiteBrush(Gdiplus::Color(255, 246, 244, 255));
        Gdiplus::SolidBrush headerBrush(Gdiplus::Color(255, 241, 236, 255));
        Gdiplus::SolidBrush subLeftBrush(Gdiplus::Color(200, 196, 188, 232));
        Gdiplus::SolidBrush mutedBrush(Gdiplus::Color(255, 184, 176, 220));
        Gdiplus::SolidBrush accentBrush(Gdiplus::Color(255, 196, 181, 253));
        Gdiplus::SolidBrush pctBrush(Gdiplus::Color(255, 216, 180, 254));

        std::wstring brandUpper = aether::kAppNameW;
        for (wchar_t& ch : brandUpper) {
            ch = static_cast<wchar_t>(std::towupper(ch));
        }
        aether_art::draw_tracked_centered_text(g, brandUpper, brandFont, static_cast<float>(kSplitX) * 0.5f, 212.0f, 5.5f, whiteBrush);

        std::wstring leftSub = std::wstring(L"v") + aether::kAppVersionW + L" · Sin dependencias externas";
        Gdiplus::RectF leftSubRect(12.0f, 248.0f, static_cast<float>(kSplitX - 24), 36.0f);
        Gdiplus::StringFormat cf;
        cf.SetAlignment(Gdiplus::StringAlignmentCenter);
        cf.SetLineAlignment(Gdiplus::StringAlignmentNear);
        g.DrawString(leftSub.c_str(), -1, &subLeftFont, leftSubRect, &cf, &subLeftBrush);

        // Right panel (220..580): clean flat surface with single header divider
        g.DrawString(L"Instalador oficial", -1, &headerFont, Gdiplus::PointF(244.0f, 18.0f), &headerBrush);
        g.DrawString(L"Carpeta de destino", -1, &labelFont, Gdiplus::PointF(244.0f, 74.0f), &accentBrush);

        aether_art::paint_split_input_shell(g, 244.0f, 98.0f, 216.0f, 34.0f, g_installing || g_installSuccess);
        aether_art::paint_split_progress_bar(g, 244, 234, 312, 7, g_progress);

        Gdiplus::RectF statusRect(244.0f, 250.0f, 260.0f, 22.0f);
        Gdiplus::StringFormat sf;
        sf.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
        g.DrawString(g_statusText.c_str(), -1, &statusFont, statusRect, &sf, &mutedBrush);

        std::wstring pctText = std::to_wstring(g_progress) + L"%";
        Gdiplus::RectF pctRect(506.0f, 250.0f, 50.0f, 22.0f);
        Gdiplus::StringFormat rf;
        rf.SetAlignment(Gdiplus::StringAlignmentFar);
        g.DrawString(pctText.c_str(), -1, &pctFont, pctRect, &rf, &pctBrush);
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
            g_fontBody = CreateFontW(-13, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_fontSmall = CreateFontW(-13, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_panelBrush = CreateSolidBrush(RGB(19, 17, 34));
            g_inputBrush = CreateSolidBrush(RGB(14, 13, 27));

            std::wstring initDir = default_install_dir();
            std::wstring launchLabel = std::wstring(L"Abrir ") + aether::kAppNameW + L" al finalizar";
            std::wstring installLabel = std::wstring(L"Instalar ") + aether::kAppNameW;

            g_btnClose = CreateWindowW(L"BUTTON", L"×", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 528, 14, 28, 28, hwnd, reinterpret_cast<HMENU>(IDC_BTN_CLOSE), nullptr, nullptr);
            g_editDir = CreateWindowExW(0, L"EDIT", initDir.c_str(), WS_CHILD | WS_VISIBLE | ES_AUTOHSCROLL, 253, 106, 198, 18, hwnd, reinterpret_cast<HMENU>(IDC_EDIT_DIR), nullptr, nullptr);
            g_btnBrowse = CreateWindowW(L"BUTTON", L"Cambiar...", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 468, 98, 88, 34, hwnd, reinterpret_cast<HMENU>(IDC_BTN_BROWSE), nullptr, nullptr);

            g_chkDesktop = CreateWindowW(L"BUTTON", L"Acceso directo en el Escritorio", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 244, 152, 312, 26, hwnd, reinterpret_cast<HMENU>(IDC_CHK_DESKTOP), nullptr, nullptr);
            g_chkLaunch = CreateWindowW(L"BUTTON", launchLabel.c_str(), WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 244, 184, 312, 26, hwnd, reinterpret_cast<HMENU>(IDC_CHK_LAUNCH), nullptr, nullptr);

            g_btnCancel = CreateWindowW(L"BUTTON", L"Cancelar", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 320, 304, 102, 36, hwnd, reinterpret_cast<HMENU>(IDC_BTN_CANCEL), nullptr, nullptr);
            g_btnAction = CreateWindowW(L"BUTTON", installLabel.c_str(), WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 430, 304, 126, 36, hwnd, reinterpret_cast<HMENU>(IDC_BTN_ACTION), nullptr, nullptr);

            SendMessageW(g_editDir, WM_SETFONT, reinterpret_cast<WPARAM>(g_fontBody), TRUE);

            SetTimer(hwnd, kAnimTimerId, 33, nullptr);
            return 0;
        }
        case WM_NCHITTEST: {
            LRESULT hit = DefWindowProcW(hwnd, msg, wParam, lParam);
            if (hit == HTCLIENT) {
                POINT pt{static_cast<short>(LOWORD(lParam)), static_cast<short>(HIWORD(lParam))};
                ScreenToClient(hwnd, &pt);
                if (pt.x < kSplitX || (pt.y < 56 && pt.x < kWinW - 56)) {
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
            SetTextColor(hdc, RGB(233, 228, 255));
            SetBkColor(hdc, RGB(19, 17, 34));
            return reinterpret_cast<LRESULT>(g_panelBrush);
        }
        case WM_CTLCOLOREDIT: {
            HDC hdc = reinterpret_cast<HDC>(wParam);
            SetTextColor(hdc, RGB(244, 241, 255));
            SetBkColor(hdc, RGB(14, 13, 27));
            return reinterpret_cast<LRESULT>(g_inputBrush);
        }
        case WM_DRAWITEM: {
            auto* dis = reinterpret_cast<DRAWITEMSTRUCT*>(lParam);
            if (dis->CtlID == IDC_BTN_ACTION) {
                aether_art::paint_split_button(dis, aether_art::SplitButtonKind::Primary);
                return TRUE;
            }
            if (dis->CtlID == IDC_BTN_CLOSE) {
                aether_art::paint_split_button(dis, aether_art::SplitButtonKind::CloseCircle);
                return TRUE;
            }
            if (dis->CtlID == IDC_BTN_BROWSE || dis->CtlID == IDC_BTN_CANCEL) {
                aether_art::paint_split_button(dis, aether_art::SplitButtonKind::Secondary);
                return TRUE;
            }
            if (dis->CtlID == IDC_CHK_DESKTOP) {
                aether_art::paint_split_checkbox(dis, g_optDesktop);
                return TRUE;
            }
            if (dis->CtlID == IDC_CHK_LAUNCH) {
                aether_art::paint_split_checkbox(dis, g_optLaunch);
                return TRUE;
            }
            return FALSE;
        }
        case WM_COMMAND: {
            int id = LOWORD(wParam);
            int code = HIWORD(wParam);
            if (id == IDC_CHK_DESKTOP && code == BN_CLICKED && !g_installing && !g_installSuccess) {
                g_optDesktop = !g_optDesktop;
                InvalidateRect(g_chkDesktop, nullptr, FALSE);
            } else if (id == IDC_CHK_LAUNCH && code == BN_CLICKED && !g_installing) {
                g_optLaunch = !g_optLaunch;
                InvalidateRect(g_chkLaunch, nullptr, FALSE);
            } else if (id == IDC_BTN_BROWSE) {
                browse_folder();
            } else if (id == IDC_BTN_ACTION) {
                if (g_installSuccess) {
                    if (g_optLaunch) {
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
                    g_statusText = L"¡Instalación completada! Pulsa Finalizar para empezar.";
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
    bool appOnly = false;
    bool skipDeps = false;
    bool relaunch = false;
    DWORD waitPid = 0;
    std::wstring customDir;
    for (int i = 1; i < argc; ++i) {
        std::wstring arg = argv[i];
        if (arg == L"--silent" || arg == L"/S" || arg == L"/s") {
            silent = true;
        } else if (arg == L"--app-only") {
            appOnly = true;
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
        cfg.app_only = appOnly;
        cfg.skip_deps = skipDeps;
        cfg.wait_pid = waitPid;
        std::wstring err;
        bool ok = perform_install(cfg, nullptr, err);
        if (ok && cfg.launch_after) {
            log_installer("Relanzando aplicación actualizada en: " + wide_to_utf8(cfg.install_dir));
            launch_installed_aether(cfg.install_dir);
        }
        return ok ? 0 : 1;
    }

    Gdiplus::GdiplusStartupInput gdiInput;
    ULONG_PTR gdiToken = 0;
    Gdiplus::GdiplusStartup(&gdiToken, &gdiInput, nullptr);
    load_espeon_png_resource(hInst);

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

    std::wstring title = std::wstring(L"Instalador de ") + aether::kAppNameW;
    g_hwnd = CreateWindowExW(
        WS_EX_APPWINDOW,
        wc.lpszClassName,
        title.c_str(),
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
    if (g_hwnd) {
        enable_win11_rounded_corners(g_hwnd);
    }

    ShowWindow(g_hwnd, nCmdShow);
    UpdateWindow(g_hwnd);

    MSG msg = {};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    release_espeon_png_resource();
    Gdiplus::GdiplusShutdown(gdiToken);
    return static_cast<int>(msg.wParam);
}
