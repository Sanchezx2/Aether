#include <windows.h>
#include <dwmapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <shellapi.h>
#include <tlhelp32.h>

#include "resource.h"

#include <algorithm>
#include <atomic>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr UINT WM_INSTALL_PROGRESS = WM_APP + 1;
constexpr UINT WM_INSTALL_DONE = WM_APP + 2;

constexpr int ID_BTN_PRIMARY = 1001;
constexpr int ID_BTN_SECONDARY = 1002;

#ifndef DWMWA_USE_IMMERSIVE_DARK_MODE
constexpr DWORD kDwmUseImmersiveDarkMode = 20;
#else
constexpr DWORD kDwmUseImmersiveDarkMode = DWMWA_USE_IMMERSIVE_DARK_MODE;
#endif
constexpr DWORD kDwmWindowCornerPreference = 33;
constexpr DWORD kDwmWcpRound = 2;

constexpr COLORREF kBgColor = RGB(16, 17, 26);
constexpr COLORREF kTrackColor = RGB(36, 38, 56);
constexpr COLORREF kAccentColor = RGB(167, 139, 250);
constexpr COLORREF kAccentHoverColor = RGB(196, 181, 253);
constexpr COLORREF kSecBtnColor = RGB(40, 42, 60);
constexpr COLORREF kTextPrimary = RGB(255, 255, 255);
constexpr COLORREF kTextSecondary = RGB(184, 188, 210);
constexpr COLORREF kTextMuted = RGB(132, 136, 160);
constexpr COLORREF kDarkBtnText = RGB(10, 12, 20);

enum class InstallPhase {
    Ready,
    Installing,
    Finished,
    Failed,
};

struct UiState {
    std::mutex mutex;
    int progress = 0;
    std::wstring status = L"Listo para instalar Aether en tu perfil de usuario.";
    std::wstring error;
    InstallPhase phase = InstallPhase::Ready;
};

UiState g_state;
HWND g_hwnd = nullptr;
HWND g_btn_primary = nullptr;
HWND g_btn_secondary = nullptr;
HFONT g_font_title = nullptr;
HFONT g_font_body = nullptr;
HFONT g_font_small = nullptr;
HFONT g_font_btn = nullptr;
std::filesystem::path g_install_dir;
std::thread g_worker;

std::wstring get_known_folder_path(REFKNOWNFOLDERID fid, const wchar_t* env_fallback) {
    PWSTR raw = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(fid, KF_FLAG_CREATE, nullptr, &raw)) && raw) {
        std::wstring result(raw);
        CoTaskMemFree(raw);
        return result;
    }
    if (env_fallback) {
        wchar_t buf[32768]{};
        DWORD len = GetEnvironmentVariableW(env_fallback, buf, static_cast<DWORD>(std::size(buf)));
        if (len > 0 && len < std::size(buf)) {
            return std::wstring(buf, len);
        }
    }
    return {};
}

std::filesystem::path resolve_install_dir() {
    std::wstring local = get_known_folder_path(FOLDERID_LocalAppData, L"LOCALAPPDATA");
    if (local.empty()) {
        local = get_known_folder_path(FOLDERID_Profile, L"USERPROFILE");
    }
    return std::filesystem::path(local) / L"Programs" / L"Aether";
}

void update_progress(int pct, const std::wstring& status) {
    {
        std::lock_guard lock(g_state.mutex);
        g_state.progress = std::clamp(pct, 0, 100);
        g_state.status = status;
    }
    if (g_hwnd) {
        PostMessageW(g_hwnd, WM_INSTALL_PROGRESS, 0, 0);
    }
}

void stop_running_aether_in_dir(const std::filesystem::path& target_dir) {
    std::error_code ec;
    auto can_target = std::filesystem::weakly_canonical(target_dir, ec);
    std::wstring prefix = can_target.wstring();
    for (auto& ch : prefix) ch = towlower(ch);
    if (!prefix.empty() && prefix.back() != L'\\') prefix.push_back(L'\\');

    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snap == INVALID_HANDLE_VALUE) return;

    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    if (Process32FirstW(snap, &pe)) {
        do {
            if (_wcsicmp(pe.szExeFile, L"aether.exe") != 0 &&
                _wcsicmp(pe.szExeFile, L"python.exe") != 0) {
                continue;
            }
            HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | SYNCHRONIZE, FALSE, pe.th32ProcessID);
            if (!proc) continue;

            wchar_t path_buf[32768]{};
            DWORD size = static_cast<DWORD>(std::size(path_buf));
            if (QueryFullProcessImageNameW(proc, 0, path_buf, &size)) {
                std::wstring p(path_buf, size);
                for (auto& ch : p) ch = towlower(ch);
                if (p.rfind(prefix, 0) == 0) {
                    TerminateProcess(proc, 0);
                    WaitForSingleObject(proc, 2000);
                }
            }
            CloseHandle(proc);
        } while (Process32NextW(snap, &pe));
    }
    CloseHandle(snap);
}

bool run_hidden_command(std::wstring cmd_line) {
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    std::vector<wchar_t> buf(cmd_line.begin(), cmd_line.end());
    buf.push_back(L'\0');

    BOOL ok = CreateProcessW(
        nullptr,
        buf.data(),
        nullptr,
        nullptr,
        FALSE,
        CREATE_NO_WINDOW,
        nullptr,
        nullptr,
        &si,
        &pi);
    if (!ok) return false;

    WaitForSingleObject(pi.hProcess, 120000);
    DWORD exit_code = 1;
    GetExitCodeProcess(pi.hProcess, &exit_code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return exit_code == 0;
}

bool create_shortcut(const std::filesystem::path& lnk_path,
                     const std::filesystem::path& target_exe,
                     const std::filesystem::path& working_dir,
                     const std::filesystem::path& icon_path) {
    IShellLinkW* psl = nullptr;
    HRESULT hr = CoCreateInstance(
        CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER,
        IID_IShellLinkW, reinterpret_cast<void**>(&psl));
    if (FAILED(hr) || !psl) return false;

    psl->SetPath(target_exe.c_str());
    psl->SetWorkingDirectory(working_dir.c_str());
    psl->SetDescription(L"Aether — Reproductor de música híbrido");
    if (std::filesystem::exists(icon_path)) {
        psl->SetIconLocation(icon_path.c_str(), 0);
    } else {
        psl->SetIconLocation(target_exe.c_str(), 0);
    }

    IPersistFile* ppf = nullptr;
    hr = psl->QueryInterface(IID_IPersistFile, reinterpret_cast<void**>(&ppf));
    bool saved = false;
    if (SUCCEEDED(hr) && ppf) {
        std::error_code ec;
        std::filesystem::create_directories(lnk_path.parent_path(), ec);
        saved = SUCCEEDED(ppf->Save(lnk_path.c_str(), TRUE));
        ppf->Release();
    }
    psl->Release();
    return saved;
}

bool perform_install(std::wstring& err_out) {
    HRESULT com_hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    auto cleanup_com = [&]() {
        if (SUCCEEDED(com_hr)) {
            CoUninitialize();
        }
    };

    const auto target_dir = resolve_install_dir();
    if (target_dir.empty()) {
        err_out = L"No se pudo determinar la carpeta de instalación local.";
        cleanup_com();
        return false;
    }

    update_progress(10, L"Preparando carpeta de destino...");
    stop_running_aether_in_dir(target_dir);

    std::error_code ec;
    std::filesystem::create_directories(target_dir, ec);
    if (ec) {
        err_out = L"No se pudo crear la carpeta de instalación.";
        cleanup_com();
        return false;
    }

    update_progress(22, L"Limpiando instalación previa si existe...");
    std::filesystem::remove_all(target_dir / L"ui", ec);
    std::filesystem::remove_all(target_dir / L"engine-python", ec);

    update_progress(35, L"Extrayendo archivos de Aether...");
    HINSTANCE hinst = GetModuleHandleW(nullptr);
    HRSRC res = FindResourceW(hinst, MAKEINTRESOURCEW(IDR_AETHER_PAYLOAD), RT_RCDATA);
    if (!res) {
        err_out = L"Falta el paquete embebido de Aether en el instalador.";
        cleanup_com();
        return false;
    }
    HGLOBAL loaded = LoadResource(hinst, res);
    DWORD res_size = SizeofResource(hinst, res);
    const void* res_data = loaded ? LockResource(loaded) : nullptr;
    if (!res_data || res_size == 0) {
        err_out = L"No se pudo leer el paquete embebido del instalador.";
        cleanup_com();
        return false;
    }

    wchar_t temp_dir_buf[MAX_PATH]{};
    GetTempPathW(MAX_PATH, temp_dir_buf);
    const auto zip_path = std::filesystem::path(temp_dir_buf) /
                          (L"aether-payload-" + std::to_wstring(GetCurrentProcessId()) + L".zip");

    {
        std::ofstream out(zip_path, std::ios::binary | std::ios::trunc);
        if (!out.is_open()) {
            err_out = L"No se pudo escribir el archivo temporal de instalación.";
            cleanup_com();
            return false;
        }
        out.write(static_cast<const char*>(res_data), static_cast<std::streamsize>(res_size));
        if (!out.good()) {
            err_out = L"Error escribiendo el archivo temporal de instalación.";
            cleanup_com();
            return false;
        }
    }

    update_progress(60, L"Instalando en %LocalAppData%\\Programs\\Aether...");
    std::wstring tar_cmd = L"tar.exe -xf \"" + zip_path.wstring() + L"\" -C \"" + target_dir.wstring() + L"\"";
    bool extracted = run_hidden_command(tar_cmd);
    if (!extracted) {
        std::wstring ps_cmd =
            L"powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "
            L"\"Expand-Archive -LiteralPath '" + zip_path.wstring() +
            L"' -DestinationPath '" + target_dir.wstring() + L"' -Force\"";
        extracted = run_hidden_command(ps_cmd);
    }

    std::filesystem::remove(zip_path, ec);

    const auto exe_path = target_dir / L"aether.exe";
    if (!extracted || !std::filesystem::exists(exe_path, ec)) {
        err_out = L"No se pudieron descomprimir los archivos en la carpeta de destino.";
        cleanup_com();
        return false;
    }

    update_progress(88, L"Creando accesos directos...");
    const auto icon_path = target_dir / L"aether.ico";
    std::wstring desktop = get_known_folder_path(FOLDERID_Desktop, nullptr);
    if (!desktop.empty()) {
        create_shortcut(std::filesystem::path(desktop) / L"Aether.lnk", exe_path, target_dir, icon_path);
    }
    std::wstring programs = get_known_folder_path(FOLDERID_Programs, nullptr);
    if (!programs.empty()) {
        create_shortcut(std::filesystem::path(programs) / L"Aether.lnk", exe_path, target_dir, icon_path);
    }

    update_progress(100, L"Aether instalado correctamente.");
    cleanup_com();
    return true;
}

void sync_buttons() {
    InstallPhase phase;
    {
        std::lock_guard lock(g_state.mutex);
        phase = g_state.phase;
    }
    if (!g_btn_primary || !g_btn_secondary) return;

    if (phase == InstallPhase::Ready) {
        SetWindowTextW(g_btn_primary, L"Instalar");
        EnableWindow(g_btn_primary, TRUE);
        SetWindowTextW(g_btn_secondary, L"Cancelar");
        EnableWindow(g_btn_secondary, TRUE);
    } else if (phase == InstallPhase::Installing) {
        SetWindowTextW(g_btn_primary, L"Instalando...");
        EnableWindow(g_btn_primary, FALSE);
        SetWindowTextW(g_btn_secondary, L"Cancelar");
        EnableWindow(g_btn_secondary, FALSE);
    } else if (phase == InstallPhase::Finished) {
        SetWindowTextW(g_btn_primary, L"Abrir Aether");
        EnableWindow(g_btn_primary, TRUE);
        SetWindowTextW(g_btn_secondary, L"Cerrar");
        EnableWindow(g_btn_secondary, TRUE);
    } else {
        SetWindowTextW(g_btn_primary, L"Reintentar");
        EnableWindow(g_btn_primary, TRUE);
        SetWindowTextW(g_btn_secondary, L"Cerrar");
        EnableWindow(g_btn_secondary, TRUE);
    }
}

void start_install_worker() {
    {
        std::lock_guard lock(g_state.mutex);
        if (g_state.phase == InstallPhase::Installing) return;
        g_state.phase = InstallPhase::Installing;
        g_state.progress = 4;
        g_state.error.clear();
        g_state.status = L"Iniciando instalación...";
    }
    sync_buttons();
    InvalidateRect(g_hwnd, nullptr, FALSE);

    if (g_worker.joinable()) {
        g_worker.join();
    }
    g_worker = std::thread([]() {
        std::wstring err;
        bool ok = perform_install(err);
        {
            std::lock_guard lock(g_state.mutex);
            if (ok) {
                g_state.phase = InstallPhase::Finished;
                g_state.progress = 100;
                g_state.status = L"Aether instalado y listo en tu Escritorio.";
            } else {
                g_state.phase = InstallPhase::Failed;
                g_state.error = err;
                g_state.status = err;
            }
        }
        if (g_hwnd) {
            PostMessageW(g_hwnd, WM_INSTALL_DONE, ok ? 1 : 0, 0);
        }
    });
}

void draw_owner_button(const DRAWITEMSTRUCT* dis, bool primary) {
    HDC hdc = dis->hDC;
    RECT rc = dis->rcItem;
    bool disabled = (dis->itemState & ODS_DISABLED) != 0;
    bool pressed = (dis->itemState & ODS_SELECTED) != 0;

    COLORREF bg = primary
                      ? (disabled ? RGB(105, 92, 148) : (pressed ? kAccentHoverColor : kAccentColor))
                      : kSecBtnColor;
    COLORREF fg = primary ? kDarkBtnText : kTextPrimary;

    HBRUSH fill = CreateSolidBrush(bg);
    HPEN pen = CreatePen(PS_SOLID, 1, bg);
    HGDIOBJ old_brush = SelectObject(hdc, fill);
    HGDIOBJ old_pen = SelectObject(hdc, pen);
    RoundRect(hdc, rc.left, rc.top, rc.right, rc.bottom, 16, 16);
    SelectObject(hdc, old_brush);
    SelectObject(hdc, old_pen);
    DeleteObject(fill);
    DeleteObject(pen);

    wchar_t text[128]{};
    GetWindowTextW(dis->hwndItem, text, 128);
    SetBkMode(hdc, TRANSPARENT);
    SetTextColor(hdc, disabled && !primary ? kTextMuted : fg);
    HGDIOBJ old_font = SelectObject(hdc, g_font_btn);
    DrawTextW(hdc, text, -1, &rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    SelectObject(hdc, old_font);
}

void paint_window(HWND hwnd) {
    PAINTSTRUCT ps{};
    HDC hdc = BeginPaint(hwnd, &ps);
    RECT rc{};
    GetClientRect(hwnd, &rc);

    HDC mem = CreateCompatibleDC(hdc);
    HBITMAP bmp = CreateCompatibleBitmap(hdc, rc.right, rc.bottom);
    HGDIOBJ old_bmp = SelectObject(mem, bmp);

    HBRUSH bg_brush = CreateSolidBrush(kBgColor);
    FillRect(mem, &rc, bg_brush);
    DeleteObject(bg_brush);

    int progress = 0;
    std::wstring status;
    {
        std::lock_guard lock(g_state.mutex);
        progress = g_state.progress;
        status = g_state.status;
    }

    SetBkMode(mem, TRANSPARENT);

    // Title
    RECT r_title{28, 22, rc.right - 28, 60};
    SelectObject(mem, g_font_title);
    SetTextColor(mem, kTextPrimary);
    DrawTextW(mem, L"Aether", -1, &r_title, DT_LEFT | DT_SINGLELINE);

    // Subtitle
    RECT r_sub{28, 60, rc.right - 28, 84};
    SelectObject(mem, g_font_body);
    SetTextColor(mem, kTextSecondary);
    DrawTextW(mem, L"Instalador de escritorio · Reproductor híbrido local y en streaming", -1, &r_sub, DT_LEFT | DT_SINGLELINE);

    // Destination path
    RECT r_dest{28, 92, rc.right - 28, 114};
    SelectObject(mem, g_font_small);
    SetTextColor(mem, kTextMuted);
    std::wstring dest_label = L"Destino: " + g_install_dir.wstring();
    DrawTextW(mem, dest_label.c_str(), -1, &r_dest, DT_LEFT | DT_SINGLELINE | DT_PATH_ELLIPSIS);

    // Status text + %
    RECT r_status{28, 134, rc.right - 90, 158};
    SelectObject(mem, g_font_body);
    SetTextColor(mem, kTextPrimary);
    DrawTextW(mem, status.c_str(), -1, &r_status, DT_LEFT | DT_SINGLELINE | DT_END_ELLIPSIS);

    RECT r_pct{rc.right - 84, 134, rc.right - 28, 158};
    std::wstring pct_str = std::to_wstring(progress) + L"%";
    SetTextColor(mem, kAccentColor);
    DrawTextW(mem, pct_str.c_str(), -1, &r_pct, DT_RIGHT | DT_SINGLELINE);

    // Smooth dark progress track & fill
    RECT track{28, 166, rc.right - 28, 176};
    HBRUSH tr_brush = CreateSolidBrush(kTrackColor);
    HPEN tr_pen = CreatePen(PS_SOLID, 1, kTrackColor);
    SelectObject(mem, tr_brush);
    SelectObject(mem, tr_pen);
    RoundRect(mem, track.left, track.top, track.right, track.bottom, 8, 8);
    DeleteObject(tr_brush);
    DeleteObject(tr_pen);

    if (progress > 0) {
        int fill_w = ((track.right - track.left) * progress) / 100;
        if (fill_w < 8) fill_w = 8;
        RECT fill_rc{track.left, track.top, std::min<LONG>(track.right, track.left + fill_w), track.bottom};
        HBRUSH fl_brush = CreateSolidBrush(kAccentColor);
        HPEN fl_pen = CreatePen(PS_SOLID, 1, kAccentColor);
        SelectObject(mem, fl_brush);
        SelectObject(mem, fl_pen);
        RoundRect(mem, fill_rc.left, fill_rc.top, fill_rc.right, fill_rc.bottom, 8, 8);
        DeleteObject(fl_brush);
        DeleteObject(fl_pen);
    }

    BitBlt(hdc, 0, 0, rc.right, rc.bottom, mem, 0, 0, SRCCOPY);
    SelectObject(mem, old_bmp);
    DeleteObject(bmp);
    DeleteDC(mem);
    EndPaint(hwnd, &ps);
}

LRESULT CALLBACK wnd_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
    switch (msg) {
        case WM_CREATE: {
            RECT rc{};
            GetClientRect(hwnd, &rc);
            g_btn_secondary = CreateWindowExW(
                0, L"BUTTON", L"Cancelar",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                rc.right - 252, rc.bottom - 54, 102, 34,
                hwnd, reinterpret_cast<HMENU>(ID_BTN_SECONDARY), GetModuleHandleW(nullptr), nullptr);
            g_btn_primary = CreateWindowExW(
                0, L"BUTTON", L"Instalar",
                WS_CHILD | WS_VISIBLE | BS_OWNERDRAW,
                rc.right - 140, rc.bottom - 54, 112, 34,
                hwnd, reinterpret_cast<HMENU>(ID_BTN_PRIMARY), GetModuleHandleW(nullptr), nullptr);
            sync_buttons();
            return 0;
        }
        case WM_DRAWITEM: {
            const auto* dis = reinterpret_cast<const DRAWITEMSTRUCT*>(lparam);
            if (dis && dis->CtlID == ID_BTN_PRIMARY) {
                draw_owner_button(dis, true);
                return TRUE;
            }
            if (dis && dis->CtlID == ID_BTN_SECONDARY) {
                draw_owner_button(dis, false);
                return TRUE;
            }
            break;
        }
        case WM_COMMAND: {
            int cid = LOWORD(wparam);
            if (cid == ID_BTN_PRIMARY) {
                InstallPhase phase;
                {
                    std::lock_guard lock(g_state.mutex);
                    phase = g_state.phase;
                }
                if (phase == InstallPhase::Ready || phase == InstallPhase::Failed) {
                    start_install_worker();
                } else if (phase == InstallPhase::Finished) {
                    const auto exe = g_install_dir / L"aether.exe";
                    ShellExecuteW(nullptr, L"open", exe.c_str(), nullptr, g_install_dir.c_str(), SW_SHOWMAXIMIZED);
                    DestroyWindow(hwnd);
                }
                return 0;
            }
            if (cid == ID_BTN_SECONDARY) {
                DestroyWindow(hwnd);
                return 0;
            }
            break;
        }
        case WM_INSTALL_PROGRESS:
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        case WM_INSTALL_DONE:
            sync_buttons();
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        case WM_PAINT:
            paint_window(hwnd);
            return 0;
        case WM_CLOSE: {
            InstallPhase phase;
            {
                std::lock_guard lock(g_state.mutex);
                phase = g_state.phase;
            }
            if (phase == InstallPhase::Installing) {
                return 0;
            }
            DestroyWindow(hwnd);
            return 0;
        }
        case WM_DESTROY:
            if (g_worker.joinable()) {
                g_worker.join();
            }
            PostQuitMessage(0);
            return 0;
        default:
            break;
    }
    return DefWindowProcW(hwnd, msg, wparam, lparam);
}

bool has_silent_flag() {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    bool silent = false;
    if (argv) {
        for (int i = 1; i < argc; ++i) {
            if (_wcsicmp(argv[i], L"--silent") == 0 || _wcsicmp(argv[i], L"/S") == 0) {
                silent = true;
                break;
            }
        }
        LocalFree(argv);
    }
    return silent;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE hinst, HINSTANCE, PWSTR, int) {
    g_install_dir = resolve_install_dir();

    if (has_silent_flag()) {
        std::wstring err;
        return perform_install(err) ? 0 : 1;
    }

    g_font_title = CreateFontW(30, 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                               OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                               DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
    g_font_body = CreateFontW(15, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                              OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                              DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
    g_font_small = CreateFontW(13, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                               OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                               DEFAULT_PITCH | FF_SWISS, L"Segoe UI");
    g_font_btn = CreateFontW(15, 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                             OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                             DEFAULT_PITCH | FF_SWISS, L"Segoe UI");

    HICON icon_big = static_cast<HICON>(LoadImageW(
        hinst, MAKEINTRESOURCEW(IDI_AETHER_ICON), IMAGE_ICON,
        GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), LR_SHARED));
    HICON icon_small = static_cast<HICON>(LoadImageW(
        hinst, MAKEINTRESOURCEW(IDI_AETHER_ICON), IMAGE_ICON,
        GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED));

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = wnd_proc;
    wc.hInstance = hinst;
    wc.hIcon = icon_big;
    wc.hIconSm = icon_small;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(kBgColor);
    wc.lpszClassName = L"AetherInstallerClass";
    RegisterClassExW(&wc);

    RECT work{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &work, 0);
    const int win_w = 520;
    const int win_h = 286;
    const int pos_x = work.left + ((work.right - work.left) - win_w) / 2;
    const int pos_y = work.top + ((work.bottom - work.top) - win_h) / 2;

    g_hwnd = CreateWindowExW(
        0,
        wc.lpszClassName,
        L"Instalar Aether",
        WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX,
        pos_x, pos_y, win_w, win_h,
        nullptr, nullptr, hinst, nullptr);

    if (!g_hwnd) return 1;

    BOOL dark_mode = TRUE;
    DwmSetWindowAttribute(g_hwnd, kDwmUseImmersiveDarkMode, &dark_mode, sizeof(dark_mode));
    DWORD corner = kDwmWcpRound;
    DwmSetWindowAttribute(g_hwnd, kDwmWindowCornerPreference, &corner, sizeof(corner));

    ShowWindow(g_hwnd, SW_SHOW);
    UpdateWindow(g_hwnd);

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    DeleteObject(g_font_title);
    DeleteObject(g_font_body);
    DeleteObject(g_font_small);
    DeleteObject(g_font_btn);
    return 0;
}
