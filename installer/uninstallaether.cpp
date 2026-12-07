#include <windows.h>
#include <gdiplus.h>
#include <objbase.h>
#include <shlobj.h>
#include <shellapi.h>

#include <chrono>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

#include "lily_art.hpp"

namespace {

constexpr int kWinW = 580;
constexpr int kWinH = 360;
constexpr UINT_PTR kAnimTimerId = 1;
constexpr UINT WM_APP_UNINST_PROGRESS = WM_APP + 20;
constexpr UINT WM_APP_UNINST_DONE = WM_APP + 21;
constexpr int kAppIconId = 101;

constexpr int IDC_CHK_PURGE_DATA = 2001;
constexpr int IDC_BTN_ACTION = 2002;
constexpr int IDC_BTN_CANCEL = 2003;
constexpr int IDC_BTN_CLOSE = 2004;

struct ProgressPayload {
    int percent;
    std::wstring message;
};

struct DonePayload {
    bool success;
    std::wstring message;
};

HWND g_hwnd = nullptr;
HWND g_chkPurge = nullptr;
HWND g_btnAction = nullptr;
HWND g_btnCancel = nullptr;
HWND g_btnClose = nullptr;

HFONT g_fontSmall = nullptr;
HBRUSH g_panelBrush = nullptr;

int g_progress = 0;
std::wstring g_statusText = L"Pulsa Desinstalar para eliminar Aether de tu equipo.";
std::wstring g_installDir;
bool g_uninstalling = false;
bool g_uninstallSuccess = false;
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

std::wstring detect_install_dir() {
    wchar_t exePath[MAX_PATH] = {};
    if (GetModuleFileNameW(nullptr, exePath, MAX_PATH) > 0) {
        std::wstring full(exePath);
        size_t slash = full.find_last_of(L"\\/");
        if (slash != std::wstring::npos) {
            return full.substr(0, slash);
        }
    }
    std::wstring localApp = get_known_folder_path(FOLDERID_LocalAppData);
    return localApp.empty() ? L"" : (localApp + L"\\Programs\\Aether");
}

void delete_directory_recursive(const std::wstring& dir) {
    if (dir.empty()) return;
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

void run_hidden_command(const std::wstring& cmdLine) {
    std::vector<wchar_t> buf(cmdLine.begin(), cmdLine.end());
    buf.push_back(L'\0');

    STARTUPINFOW si = {};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;

    PROCESS_INFORMATION pi = {};
    if (CreateProcessW(nullptr, buf.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
        WaitForSingleObject(pi.hProcess, 60000);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
}

void post_progress(HWND hwnd, int percent, const std::wstring& msg) {
    if (!hwnd) return;
    auto* payload = new ProgressPayload{percent, msg};
    PostMessageW(hwnd, WM_APP_UNINST_PROGRESS, 0, reinterpret_cast<LPARAM>(payload));
}

void clean_install_files_except_self(const std::wstring& dir) {
    if (dir.empty()) return;
    wchar_t selfPath[MAX_PATH] = {};
    GetModuleFileNameW(nullptr, selfPath, MAX_PATH);

    WIN32_FIND_DATAW fd = {};
    std::wstring pattern = dir + L"\\*";
    HANDLE hFind = FindFirstFileW(pattern.c_str(), &fd);
    if (hFind == INVALID_HANDLE_VALUE) return;

    do {
        if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) {
            continue;
        }
        std::wstring full = dir + L"\\" + fd.cFileName;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            delete_directory_recursive(full);
        } else if (_wcsicmp(full.c_str(), selfPath) != 0) {
            SetFileAttributesW(full.c_str(), FILE_ATTRIBUTE_NORMAL);
            DeleteFileW(full.c_str());
        }
    } while (FindNextFileW(hFind, &fd));
    FindClose(hFind);
}

void schedule_self_cleanup(const std::wstring& dir) {
    if (dir.empty()) return;
    DWORD attrs = GetFileAttributesW(dir.c_str());
    if (attrs == INVALID_FILE_ATTRIBUTES) return;

    wchar_t tempPath[MAX_PATH] = {};
    GetTempPathW(MAX_PATH, tempPath);

    std::wstring cmd = L"cmd.exe /C ping 127.0.0.1 -n 3 > nul & rmdir /S /Q \"" + dir + L"\"";
    std::vector<wchar_t> buf(cmd.begin(), cmd.end());
    buf.push_back(L'\0');

    STARTUPINFOW si = {};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;

    PROCESS_INFORMATION pi = {};
    if (CreateProcessW(nullptr, buf.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW | DETACHED_PROCESS, nullptr, tempPath, &si, &pi)) {
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
    }
}

bool perform_uninstall(const std::wstring& installDir, bool purgeUserData, bool silent, HWND hwnd) {
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    post_progress(hwnd, 15, L"Cerrando procesos de Aether...");
    run_hidden_command(L"taskkill /F /IM aether.exe /T");
    Sleep(silent ? 150 : 350);

    post_progress(hwnd, 38, L"Eliminando inicio automático y registro de Windows...");
    HKEY hRun = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Run", 0, KEY_SET_VALUE, &hRun) == ERROR_SUCCESS) {
        RegDeleteValueW(hRun, L"Aether");
        RegCloseKey(hRun);
    }
    RegDeleteTreeW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Aether");
    if (!silent) Sleep(260);

    post_progress(hwnd, 62, L"Limpiando accesos directos...");
    std::wstring desktop = get_known_folder_path(FOLDERID_Desktop);
    if (!desktop.empty()) {
        DeleteFileW((desktop + L"\\Aether.lnk").c_str());
    }
    std::wstring pubDesktop = get_known_folder_path(FOLDERID_PublicDesktop);
    if (!pubDesktop.empty()) {
        DeleteFileW((pubDesktop + L"\\Aether.lnk").c_str());
    }
    std::wstring programs = get_known_folder_path(FOLDERID_Programs);
    if (!programs.empty()) {
        delete_directory_recursive(programs + L"\\Aether");
        DeleteFileW((programs + L"\\Aether.lnk").c_str());
    }
    if (!silent) Sleep(240);

    if (purgeUserData) {
        post_progress(hwnd, 80, L"Eliminando playlists, favoritos y ajustes locales...");
        std::wstring localApp = get_known_folder_path(FOLDERID_LocalAppData);
        if (!localApp.empty()) {
            delete_directory_recursive(localApp + L"\\Aether");
        }
    } else {
        post_progress(hwnd, 80, L"Conservando playlists, favoritos y ajustes locales...");
    }
    if (!silent) Sleep(220);

    post_progress(hwnd, 94, L"Eliminando archivos de la aplicación...");
    clean_install_files_except_self(installDir);
    if (!silent) Sleep(200);

    post_progress(hwnd, 100, L"Aether se ha desinstalado correctamente.");
    CoUninitialize();
    return true;
}

void start_uninstallation() {
    if (g_uninstalling || g_uninstallSuccess) return;
    bool purgeData = (SendMessageW(g_chkPurge, BM_GETCHECK, 0, 0) == BST_CHECKED);

    g_uninstalling = true;
    EnableWindow(g_chkPurge, FALSE);
    EnableWindow(g_btnAction, FALSE);
    EnableWindow(g_btnCancel, FALSE);

    HWND targetHwnd = g_hwnd;
    std::wstring dirCopy = g_installDir;
    std::thread([dirCopy, purgeData, targetHwnd]() {
        bool ok = perform_uninstall(dirCopy, purgeData, false, targetHwnd);
        auto* done = new DonePayload{ok, ok ? L"Aether desinstalado correctamente." : L"No se pudo completar la desinstalación."};
        PostMessageW(targetHwnd, WM_APP_UNINST_DONE, 0, reinterpret_cast<LPARAM>(done));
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

        Gdiplus::GraphicsPath card;
        aether_art::draw_rounded_rect_path(card, 24.0f, 88.0f, 532.0f, 204.0f, 16.0f);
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

        g.DrawString(L"Desinstalar Aether", -1, &titleFont, Gdiplus::PointF(26.0f, 20.0f), &whiteBrush);
        g.DrawString(L"Limpieza limpia de archivos, accesos directos y registro", -1, &subFont, Gdiplus::PointF(28.0f, 54.0f), &mutedBrush);
        g.DrawString(L"Carpeta detectada:", -1, &labelFont, Gdiplus::PointF(42.0f, 106.0f), &accentBrush);

        Gdiplus::RectF pathRect(42.0f, 128.0f, 496.0f, 22.0f);
        Gdiplus::StringFormat sf;
        sf.SetTrimming(Gdiplus::StringTrimmingEllipsisPath);
        g.DrawString(g_installDir.c_str(), -1, &statusFont, pathRect, &sf, &whiteBrush);

        g.DrawString(
            L"Se eliminarán el programa, los accesos directos y la entrada de inicio automático.",
            -1,
            &statusFont,
            Gdiplus::PointF(42.0f, 154.0f),
            &mutedBrush);

        aether_art::paint_aether_progress_bar(g, 42, 232, 496, 10, g_progress);

        Gdiplus::RectF statusRect(42.0f, 250.0f, 446.0f, 26.0f);
        Gdiplus::StringFormat sf2;
        sf2.SetTrimming(Gdiplus::StringTrimmingEllipsisCharacter);
        g.DrawString(g_statusText.c_str(), -1, &statusFont, statusRect, &sf2, &mutedBrush);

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
            g_fontSmall = CreateFontW(-14, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
            g_panelBrush = CreateSolidBrush(RGB(19, 18, 34));

            g_btnClose = CreateWindowW(L"BUTTON", L"×", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, kWinW - 44, 16, 28, 28, hwnd, reinterpret_cast<HMENU>(IDC_BTN_CLOSE), nullptr, nullptr);
            g_chkPurge = CreateWindowW(L"BUTTON", L"Eliminar también mis playlists, favoritos y ajustes", WS_CHILD | WS_VISIBLE | BS_AUTOCHECKBOX, 42, 186, 440, 24, hwnd, reinterpret_cast<HMENU>(IDC_CHK_PURGE_DATA), nullptr, nullptr);
            SendMessageW(g_chkPurge, BM_SETCHECK, BST_UNCHECKED, 0);

            g_btnCancel = CreateWindowW(L"BUTTON", L"Cancelar", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 304, 308, 114, 34, hwnd, reinterpret_cast<HMENU>(IDC_BTN_CANCEL), nullptr, nullptr);
            g_btnAction = CreateWindowW(L"BUTTON", L"Desinstalar", WS_CHILD | WS_VISIBLE | BS_OWNERDRAW, 428, 308, 128, 34, hwnd, reinterpret_cast<HMENU>(IDC_BTN_ACTION), nullptr, nullptr);

            SendMessageW(g_chkPurge, WM_SETFONT, reinterpret_cast<WPARAM>(g_fontSmall), TRUE);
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
            if (id == IDC_BTN_ACTION) {
                if (g_uninstallSuccess) {
                    DestroyWindow(hwnd);
                } else {
                    start_uninstallation();
                }
            } else if (id == IDC_BTN_CANCEL || id == IDC_BTN_CLOSE) {
                if (!g_uninstalling) {
                    DestroyWindow(hwnd);
                }
            }
            return 0;
        }
        case WM_APP_UNINST_PROGRESS: {
            auto* p = reinterpret_cast<ProgressPayload*>(lParam);
            if (p) {
                g_progress = p->percent;
                g_statusText = p->message;
                delete p;
                InvalidateRect(hwnd, nullptr, FALSE);
            }
            return 0;
        }
        case WM_APP_UNINST_DONE: {
            auto* d = reinterpret_cast<DonePayload*>(lParam);
            g_uninstalling = false;
            if (d) {
                g_uninstallSuccess = d->success;
                g_progress = 100;
                g_statusText = d->message;
                SetWindowTextW(g_btnAction, L"Finalizar");
                EnableWindow(g_btnAction, TRUE);
                EnableWindow(g_btnCancel, FALSE);
                delete d;
            }
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        }
        case WM_DESTROY:
            KillTimer(hwnd, kAnimTimerId);
            if (g_uninstallSuccess) {
                schedule_self_cleanup(g_installDir);
            }
            if (g_fontSmall) DeleteObject(g_fontSmall);
            if (g_panelBrush) DeleteObject(g_panelBrush);
            PostQuitMessage(0);
            return 0;
        default:
            return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
}

}  // namespace

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE, PWSTR, int nCmdShow) {
    wchar_t tempDir[MAX_PATH] = {};
    if (GetTempPathW(MAX_PATH, tempDir) > 0) {
        SetCurrentDirectoryW(tempDir);
    }

    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    bool silent = false;
    bool purge = false;
    std::wstring customDir;
    for (int i = 1; i < argc; ++i) {
        std::wstring arg = argv[i];
        if (arg == L"--silent" || arg == L"/S" || arg == L"/s") {
            silent = true;
        } else if (arg == L"--purge") {
            purge = true;
        } else if (arg.rfind(L"--dir=", 0) == 0) {
            customDir = arg.substr(6);
        }
    }
    if (argv) LocalFree(argv);

    g_installDir = customDir.empty() ? detect_install_dir() : customDir;
    while (!g_installDir.empty() && g_installDir.back() == L'\\') {
        g_installDir.pop_back();
    }

    if (silent) {
        bool ok = perform_uninstall(g_installDir, purge, true, nullptr);
        if (ok) {
            schedule_self_cleanup(g_installDir);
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
    wc.hIcon = LoadIconW(hInst, MAKEINTRESOURCEW(kAppIconId));
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = nullptr;
    wc.lpszClassName = L"AetherUninstallerClass";
    RegisterClassExW(&wc);

    int sx = (GetSystemMetrics(SM_CXSCREEN) - kWinW) / 2;
    int sy = (GetSystemMetrics(SM_CYSCREEN) - kWinH) / 2;

    g_hwnd = CreateWindowExW(
        WS_EX_APPWINDOW,
        wc.lpszClassName,
        L"Desinstalar Aether",
        WS_POPUP | WS_CLIPCHILDREN | WS_SYSMENU,
        sx,
        sy,
        kWinW,
        kWinH,
        nullptr,
        nullptr,
        hInst,
        nullptr);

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
