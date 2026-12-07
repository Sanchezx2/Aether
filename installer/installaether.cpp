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
            if (!CopyFileW(s.c_str(), d.c_str(), FALSE)) {
                ok = false;
                break;
            }
        }
    } while (FindNextFileW(hFind, &fd));
    FindClose(hFind);
    return ok;
}

bool run_hidden_command(const std::wstring& cmdLine, DWORD* outExitCode = nullptr) {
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
    WaitForSingleObject(pi.hProcess, 120000);
    DWORD exitCode = 1;
    GetExitCodeProcess(pi.hProcess, &exitCode);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    if (outExitCode) *outExitCode = exitCode;
    return exitCode == 0;
}

void stop_running_aether() {
    run_hidden_command(L"taskkill /F /IM aether.exe /T");
    Sleep(250);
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
    write_reg_sz(hKey, L"DisplayVersion", L"1.1.0");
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
    stop_running_aether();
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

    post_progress(hwnd, 68, L"Eliminando datos del sistema... (mentira, preparando interfaz morada)");
    const std::wstring exePath = cfg.install_dir + L"\\aether.exe";
    const std::wstring loaderPath = cfg.install_dir + L"\\WebView2Loader.dll";
    if (GetFileAttributesW(exePath.c_str()) == INVALID_FILE_ATTRIBUTES ||
        GetFileAttributesW(loaderPath.c_str()) == INVALID_FILE_ATTRIBUTES) {
        CoUninitialize();
        outError = L"Faltan archivos esenciales después de copiar.";
        return false;
    }
    visual_pause(cfg.silent, 440);

    post_progress(hwnd, 82, L"Creando accesos directos...");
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
    std::wstring customDir;
    for (int i = 1; i < argc; ++i) {
        std::wstring arg = argv[i];
        if (arg == L"--silent" || arg == L"/S" || arg == L"/s") {
            silent = true;
        } else if (arg.rfind(L"--dir=", 0) == 0) {
            customDir = arg.substr(6);
        }
    }
    if (argv) LocalFree(argv);

    if (silent) {
        InstallConfig cfg;
        cfg.install_dir = customDir.empty() ? default_install_dir() : customDir;
        cfg.create_desktop_shortcut = false;
        cfg.launch_after = false;
        cfg.silent = true;
        std::wstring err;
        return perform_install(cfg, nullptr, err) ? 0 : 1;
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
