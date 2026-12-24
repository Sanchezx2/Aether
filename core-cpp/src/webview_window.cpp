#include "aether/webview2_compat.hpp"
#include "aether/webview_window.hpp"
#include "aether/resource.h"
#include "aether/utf8_util.hpp"

#include <dwmapi.h>
#include <shobjidl.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <thread>
#include <utility>

namespace aether {

namespace {

constexpr UINT WM_AETHER_DISPATCH_EVENT = WM_APP + 101;
constexpr UINT WM_AETHER_PICK_FOLDER = WM_APP + 102;
constexpr UINT WM_AETHER_WINDOW_DRAG = WM_APP + 103;
constexpr UINT_PTR TIMER_SMOKE_CLOSE = 1;
constexpr UINT_PTR TIMER_MINI_ANIM = 2;

#ifndef DWMWA_USE_IMMERSIVE_DARK_MODE
constexpr DWORD kDwmUseImmersiveDarkMode = 20;
#else
constexpr DWORD kDwmUseImmersiveDarkMode = DWMWA_USE_IMMERSIVE_DARK_MODE;
#endif

constexpr DWORD kDwmWindowCornerPreference = 33;
constexpr DWORD kDwmWcpRound = 2;

template <typename Interface, typename Arg1, typename Arg2, typename Fn>
class ComCallback final : public Interface {
public:
    explicit ComCallback(Fn fn) : fn_(std::move(fn)) {}

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown) {
            *ppv = static_cast<Interface*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override {
        return ref_count_.fetch_add(1, std::memory_order_relaxed) + 1;
    }

    ULONG STDMETHODCALLTYPE Release() override {
        ULONG prev = ref_count_.fetch_sub(1, std::memory_order_acq_rel);
        if (prev == 1) {
            delete this;
            return 0;
        }
        return prev - 1;
    }

    HRESULT STDMETHODCALLTYPE Invoke(Arg1 a1, Arg2 a2) override {
        return fn_(a1, a2);
    }

private:
    ~ComCallback() = default;
    std::atomic<ULONG> ref_count_{1};
    Fn fn_;
};

template <typename Interface, typename Arg1, typename Arg2, typename Fn>
Interface* make_com_callback(Fn&& fn) {
    return new ComCallback<Interface, Arg1, Arg2, std::decay_t<Fn>>(std::forward<Fn>(fn));
}

using CreateEnvWithOptionsFn = HRESULT(STDAPICALLTYPE*)(
    PCWSTR browserExecutableFolder,
    PCWSTR userDataFolder,
    ICoreWebView2EnvironmentOptions* environmentOptions,
    ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler* environmentCreatedHandler);

}  // namespace

WebViewWindow::WebViewWindow(AppPaths paths, IpcRouter& router, std::string start_url, bool dev_mode)
    : paths_(std::move(paths)),
      router_(router),
      start_url_(std::move(start_url)),
      dev_mode_(dev_mode) {}

WebViewWindow::~WebViewWindow() {
    if (alive_flag_) {
        alive_flag_->store(false);
    }
    if (webview_) {
        static_cast<ICoreWebView2*>(webview_)->Release();
        webview_ = nullptr;
    }
    if (controller_) {
        static_cast<ICoreWebView2Controller*>(controller_)->Close();
        static_cast<ICoreWebView2Controller*>(controller_)->Release();
        controller_ = nullptr;
    }
    if (environment_) {
        static_cast<ICoreWebView2Environment*>(environment_)->Release();
        environment_ = nullptr;
    }
    if (loader_module_) {
        FreeLibrary(static_cast<HMODULE>(loader_module_));
        loader_module_ = nullptr;
    }
}

bool WebViewWindow::create_and_show(int smoke_close_ms) {
    HINSTANCE hinst = GetModuleHandleW(nullptr);
    HICON icon_big = static_cast<HICON>(LoadImageW(
        hinst, MAKEINTRESOURCEW(IDI_AETHER_ICON), IMAGE_ICON,
        GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), LR_SHARED));
    HICON icon_small = static_cast<HICON>(LoadImageW(
        hinst, MAKEINTRESOURCEW(IDI_AETHER_ICON), IMAGE_ICON,
        GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_SHARED));

    activate_msg_ = RegisterWindowMessageW(kActivateWindowMessageName);

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = reinterpret_cast<WNDPROC>(&WebViewWindow::window_proc_static);
    wc.hInstance = hinst;
    wc.hIcon = icon_big;
    wc.hIconSm = icon_small;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(11, 13, 18));
    wc.lpszClassName = kMainWindowClassName;
    RegisterClassExW(&wc);

    HWND hwnd = CreateWindowExW(
        0,
        wc.lpszClassName,
        L"Aether",
        WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT,
        CW_USEDEFAULT,
        1280,
        820,
        nullptr,
        nullptr,
        wc.hInstance,
        this);

    if (!hwnd) {
        return false;
    }

    hwnd_ = hwnd;

    if (icon_big) {
        SendMessageW(hwnd, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(icon_big));
    }
    if (icon_small) {
        SendMessageW(hwnd, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(icon_small));
    }

    BOOL dark_mode = TRUE;
    DwmSetWindowAttribute(hwnd, kDwmUseImmersiveDarkMode, &dark_mode, sizeof(dark_mode));

    DWORD corner_pref = kDwmWcpRound;
    DwmSetWindowAttribute(hwnd, kDwmWindowCornerPreference, &corner_pref, sizeof(corner_pref));

    MARGINS shadow_margins{0, 0, 1, 0};
    DwmExtendFrameIntoClientArea(hwnd, &shadow_margins);

    SetWindowPos(
        hwnd,
        nullptr,
        0,
        0,
        0,
        0,
        SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);

    ShowWindow(hwnd, SW_SHOWMAXIMIZED);
    UpdateWindow(hwnd);
    last_maximized_ = (IsZoomed(hwnd) != FALSE);

    if (smoke_close_ms > 0) {
        SetTimer(hwnd, TIMER_SMOKE_CLOSE, static_cast<UINT>(smoke_close_ms), nullptr);
    }

    return init_webview2();
}

bool WebViewWindow::init_webview2() {
    std::filesystem::path local_loader = paths_.exe_dir / L"WebView2Loader.dll";
    HMODULE mod = LoadLibraryW(local_loader.wstring().c_str());
    if (!mod) {
        mod = LoadLibraryW(L"WebView2Loader.dll");
    }
    if (!mod) {
        MessageBoxW(
            static_cast<HWND>(hwnd_),
            L"No se pudo cargar WebView2Loader.dll. Ejecuta scripts/build.ps1.",
            L"Aether",
            MB_ICONERROR);
        return false;
    }
    loader_module_ = mod;

    auto create_env = reinterpret_cast<CreateEnvWithOptionsFn>(
        reinterpret_cast<void*>(GetProcAddress(mod, "CreateCoreWebView2EnvironmentWithOptions")));
    if (!create_env) {
        return false;
    }

    paths_.ensure_user_dirs();
    auto* env_handler = make_com_callback<
        ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler,
        HRESULT,
        ICoreWebView2Environment*>(
        [this](HRESULT result, ICoreWebView2Environment* env) -> HRESULT {
            if (FAILED(result) || !env || !hwnd_) {
                return S_OK;
            }
            environment_ = env;
            env->AddRef();

            auto* ctrl_handler = make_com_callback<
                ICoreWebView2CreateCoreWebView2ControllerCompletedHandler,
                HRESULT,
                ICoreWebView2Controller*>(
                [this](HRESULT ctrl_res, ICoreWebView2Controller* controller) -> HRESULT {
                    if (FAILED(ctrl_res) || !controller || !hwnd_) {
                        return S_OK;
                    }
                    controller_ = controller;
                    controller->AddRef();

                    ICoreWebView2* wv = nullptr;
                    if (SUCCEEDED(controller->get_CoreWebView2(&wv)) && wv) {
                        webview_ = wv;

                        ICoreWebView2Settings* settings = nullptr;
                        if (SUCCEEDED(wv->get_Settings(&settings)) && settings) {
                            settings->put_AreDefaultContextMenusEnabled(dev_mode_ ? TRUE : FALSE);
                            settings->put_AreDevToolsEnabled(dev_mode_ ? TRUE : FALSE);
                            settings->put_IsStatusBarEnabled(FALSE);
                            settings->Release();
                        }

                        EventRegistrationToken token{};
                        auto* msg_handler = make_com_callback<
                            ICoreWebView2WebMessageReceivedEventHandler,
                            ICoreWebView2*,
                            ICoreWebView2WebMessageReceivedEventArgs*>(
                            [this](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                                LPWSTR raw_msg = nullptr;
                                if (SUCCEEDED(args->get_WebMessageAsJson(&raw_msg)) && raw_msg) {
                                    std::string utf8 = wide_to_utf8(raw_msg);
                                    CoTaskMemFree(raw_msg);
                                    handle_web_message(utf8);
                                }
                                return S_OK;
                            });
                        wv->add_WebMessageReceived(msg_handler, &token);
                        msg_handler->Release();

                        resize_webview();
                        webview_ready_.store(true);
                        flush_pending_messages();

                        std::wstring wide_url = utf8_to_wide(start_url_);
                        wv->Navigate(wide_url.c_str());

                        HWND main_hwnd = static_cast<HWND>(hwnd_);
                        if (!mini_mode_ && !IsIconic(main_hwnd) && GetForegroundWindow() == main_hwnd) {
                            controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                        }
                    }
                    return S_OK;
                });

            env->CreateCoreWebView2Controller(static_cast<HWND>(hwnd_), ctrl_handler);
            ctrl_handler->Release();
            return S_OK;
        });

    HRESULT hr = create_env(
        nullptr,
        paths_.webview_user_data_dir.wstring().c_str(),
        nullptr,
        env_handler);
    env_handler->Release();
    return SUCCEEDED(hr);
}

int WebViewWindow::run_message_loop() {
    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    return static_cast<int>(msg.wParam);
}

void WebViewWindow::resize_webview() {
    if (!controller_ || !hwnd_) return;
    RECT bounds{};
    GetClientRect(static_cast<HWND>(hwnd_), &bounds);
    static_cast<ICoreWebView2Controller*>(controller_)->put_Bounds(bounds);
}

void WebViewWindow::enqueue_raw_message(std::string raw_json) {
    {
        std::lock_guard lock(event_mutex_);
        pending_messages_.push(std::move(raw_json));
    }
    if (hwnd_) {
        PostMessageW(static_cast<HWND>(hwnd_), WM_AETHER_DISPATCH_EVENT, 0, 0);
    }
}

void WebViewWindow::flush_pending_messages() {
    if (!webview_ready_.load() || !webview_) {
        return;
    }
    auto* wv = static_cast<ICoreWebView2*>(webview_);
    for (;;) {
        std::string msg;
        {
            std::lock_guard lock(event_mutex_);
            if (pending_messages_.empty()) break;
            msg = std::move(pending_messages_.front());
            pending_messages_.pop();
        }
        std::wstring wide = utf8_to_wide(msg);
        wv->PostWebMessageAsJson(wide.c_str());
    }
}

void WebViewWindow::post_event(const std::string& event_name, const JsonValue& payload) {
    JsonObject envelope;
    envelope["type"] = "event";
    envelope["event"] = event_name;
    envelope["payload"] = payload;
    enqueue_raw_message(JsonValue(std::move(envelope)).dump());
}

void WebViewWindow::handle_web_message(std::string_view raw_json) {
    auto parsed = JsonValue::parse(raw_json);
    if (parsed && parsed->is_object()) {
        if (const auto* m = parsed->get("method"); m && m->is_string()) {
            const std::string& method = m->as_string();
            if (method == "library.pickFolder" || method == "data.export" || method == "data.import") {
                auto* heap_copy = new std::string(raw_json);
                PostMessageW(static_cast<HWND>(hwnd_), WM_AETHER_PICK_FOLDER, 0, reinterpret_cast<LPARAM>(heap_copy));
                return;
            }
            const bool async_method =
                (method.rfind("remote.", 0) == 0) ||
                (method == "engine.checkUpdate") ||
                (method == "appUpdate.check") ||
                (method == "appUpdate.apply") ||
                (method == "library.scan") ||
                (method == "system.checkConnectivity") ||
                (method == "system.checkStartupReadiness");
            if (async_method) {
                std::string payload(raw_json);
                auto alive = alive_flag_;
                std::thread([this, alive, payload = std::move(payload)]() {
                    std::string response = router_.handle_raw_envelope(payload);
                    if (alive && alive->load()) {
                        enqueue_raw_message(std::move(response));
                    }
                }).detach();
                return;
            }
        }
    }
    std::string response = router_.handle_raw_envelope(raw_json);
    enqueue_raw_message(std::move(response));
}

void WebViewWindow::handle_deferred_pick_folder(std::string raw_request_json) {
    std::string response = router_.handle_raw_envelope(raw_request_json);
    enqueue_raw_message(std::move(response));
}

std::optional<std::string> WebViewWindow::pick_folder_dialog() {
    IFileOpenDialog* dialog = nullptr;
    HRESULT hr = CoCreateInstance(
        CLSID_FileOpenDialog,
        nullptr,
        CLSCTX_ALL,
        IID_IFileOpenDialog,
        reinterpret_cast<void**>(&dialog));
    if (FAILED(hr) || !dialog) {
        return std::nullopt;
    }

    DWORD opts = 0;
    if (SUCCEEDED(dialog->GetOptions(&opts))) {
        dialog->SetOptions(opts | FOS_PICKFOLDERS | FOS_PATHMUSTEXIST | FOS_FORCEFILESYSTEM);
    }
    dialog->SetTitle(L"Seleccionar carpeta de música para Aether");

    std::optional<std::string> result;
    if (SUCCEEDED(dialog->Show(static_cast<HWND>(hwnd_)))) {
        IShellItem* item = nullptr;
        if (SUCCEEDED(dialog->GetResult(&item)) && item) {
            PWSTR path_w = nullptr;
            if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path_w)) && path_w) {
                result = wide_to_utf8(path_w);
                CoTaskMemFree(path_w);
            }
            item->Release();
        }
    }
    dialog->Release();
    return result;
}

std::optional<std::string> WebViewWindow::save_backup_dialog(const std::string& default_name) {
    IFileSaveDialog* dialog = nullptr;
    HRESULT hr = CoCreateInstance(
        CLSID_FileSaveDialog,
        nullptr,
        CLSCTX_ALL,
        IID_IFileSaveDialog,
        reinterpret_cast<void**>(&dialog));
    if (FAILED(hr) || !dialog) {
        return std::nullopt;
    }

    COMDLG_FILTERSPEC filters[] = {
        {L"Copia de seguridad de Aether (*.json)", L"*.json"},
        {L"Todos los archivos (*.*)", L"*.*"},
    };
    dialog->SetFileTypes(2, filters);
    dialog->SetDefaultExtension(L"json");
    dialog->SetTitle(L"Exportar datos y copia de seguridad de Aether");
    std::wstring def_w = utf8_to_wide(default_name.empty() ? "aether-backup.json" : default_name);
    dialog->SetFileName(def_w.c_str());

    DWORD opts = 0;
    if (SUCCEEDED(dialog->GetOptions(&opts))) {
        dialog->SetOptions(opts | FOS_OVERWRITEPROMPT | FOS_FORCEFILESYSTEM);
    }

    std::optional<std::string> result;
    if (SUCCEEDED(dialog->Show(static_cast<HWND>(hwnd_)))) {
        IShellItem* item = nullptr;
        if (SUCCEEDED(dialog->GetResult(&item)) && item) {
            PWSTR path_w = nullptr;
            if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path_w)) && path_w) {
                result = wide_to_utf8(path_w);
                CoTaskMemFree(path_w);
            }
            item->Release();
        }
    }
    dialog->Release();
    return result;
}

std::optional<std::string> WebViewWindow::open_backup_dialog() {
    IFileOpenDialog* dialog = nullptr;
    HRESULT hr = CoCreateInstance(
        CLSID_FileOpenDialog,
        nullptr,
        CLSCTX_ALL,
        IID_IFileOpenDialog,
        reinterpret_cast<void**>(&dialog));
    if (FAILED(hr) || !dialog) {
        return std::nullopt;
    }

    COMDLG_FILTERSPEC filters[] = {
        {L"Copia de seguridad de Aether (*.json)", L"*.json"},
        {L"Todos los archivos (*.*)", L"*.*"},
    };
    dialog->SetFileTypes(2, filters);
    dialog->SetTitle(L"Importar copia de seguridad de Aether");

    DWORD opts = 0;
    if (SUCCEEDED(dialog->GetOptions(&opts))) {
        dialog->SetOptions(opts | FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST | FOS_FORCEFILESYSTEM);
    }

    std::optional<std::string> result;
    if (SUCCEEDED(dialog->Show(static_cast<HWND>(hwnd_)))) {
        IShellItem* item = nullptr;
        if (SUCCEEDED(dialog->GetResult(&item)) && item) {
            PWSTR path_w = nullptr;
            if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path_w)) && path_w) {
                result = wide_to_utf8(path_w);
                CoTaskMemFree(path_w);
            }
            item->Release();
        }
    }
    dialog->Release();
    return result;
}

void WebViewWindow::minimize_window() {
    if (hwnd_) {
        ShowWindow(static_cast<HWND>(hwnd_), SW_MINIMIZE);
    }
}

bool WebViewWindow::toggle_maximize_window() {
    if (!hwnd_) return false;
    HWND hwnd = static_cast<HWND>(hwnd_);
    if (IsZoomed(hwnd)) {
        ShowWindow(hwnd, SW_RESTORE);
        return false;
    }
    ShowWindow(hwnd, SW_MAXIMIZE);
    return true;
}

void WebViewWindow::close_window() {
    if (hwnd_) {
        PostMessageW(static_cast<HWND>(hwnd_), WM_CLOSE, 0, 0);
    }
}

void WebViewWindow::begin_drag() {
    if (hwnd_) {
        PostMessageW(static_cast<HWND>(hwnd_), WM_AETHER_WINDOW_DRAG, 0, 0);
    }
}

bool WebViewWindow::is_maximized() const {
    if (!hwnd_) return false;
    return IsZoomed(static_cast<HWND>(hwnd_)) != FALSE;
}

void WebViewWindow::stop_mini_animation() {
    mini_anim_active_ = false;
    if (hwnd_) {
        KillTimer(static_cast<HWND>(hwnd_), TIMER_MINI_ANIM);
    }
}

void WebViewWindow::compute_mini_target_rect(bool recenter, int& x, int& y, int& w, int& h) const {
    HWND hwnd = static_cast<HWND>(hwnd_);
    RECT cur{};
    GetWindowRect(hwnd, &cur);

    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    HMONITOR mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);

    int wl = 0;
    int wt = 0;
    int wr = 1280;
    int wb = 720;
    if (GetMonitorInfoW(mon, &mi)) {
        wl = static_cast<int>(mi.rcWork.left);
        wt = static_cast<int>(mi.rcWork.top);
        wr = static_cast<int>(mi.rcWork.right);
        wb = static_cast<int>(mi.rcWork.bottom);
    }
    const int work_w = std::max(320, wr - wl);
    const int work_h = std::max(320, wb - wt);

    if (mini_position_ == "left" || mini_position_ == "right") {
        const int lateral_h = std::min(340, std::max(260, work_h - 24));
        w = mini_expanded_ ? 244 : 72;
        h = lateral_h;
        if (recenter) {
            x = (mini_position_ == "right") ? std::max(wl, wr - w) : wl;
            y = wt + std::max(8, (work_h - h) / 2);
        } else {
            y = std::clamp(static_cast<int>(cur.top), wt + 4, std::max(wt + 4, wb - h - 4));
            if (mini_position_ == "right") {
                const int anchor_right = std::clamp(static_cast<int>(cur.right), wl + w, wr);
                x = std::clamp(anchor_right - w, wl, std::max(wl, wr - w));
            } else {
                x = std::clamp(static_cast<int>(cur.left), wl, std::max(wl, wr - w));
            }
        }
    } else {
        w = mini_expanded_ ? 428 : 288;
        h = mini_expanded_ ? 118 : 46;
        if (recenter) {
            x = wl + std::max(0, (work_w - w) / 2);
            y = wt + 10;
        } else {
            const int cx = (static_cast<int>(cur.left) + static_cast<int>(cur.right)) / 2;
            x = std::clamp(cx - w / 2, wl + 8, std::max(wl + 8, wr - w - 8));
            y = std::clamp(static_cast<int>(cur.top), wt + 4, std::max(wt + 4, wb - h - 4));
        }
    }
}

void WebViewWindow::step_mini_animation() {
    if (!mini_anim_active_ || !hwnd_ || !mini_mode_) {
        stop_mini_animation();
        return;
    }

    HWND hwnd = static_cast<HWND>(hwnd_);
    const unsigned long long now = GetTickCount64();
    const unsigned long long elapsed = now >= mini_anim_start_ms_ ? (now - mini_anim_start_ms_) : 0;
    const double raw_t = mini_anim_duration_ms_ > 0
                             ? std::min(1.0, static_cast<double>(elapsed) / static_cast<double>(mini_anim_duration_ms_))
                             : 1.0;
    const double inv = 1.0 - raw_t;
    const double ease = 1.0 - inv * inv * inv;

    const int ix = static_cast<int>(std::lround(mini_anim_from_[0] + (mini_anim_to_[0] - mini_anim_from_[0]) * ease));
    const int iy = static_cast<int>(std::lround(mini_anim_from_[1] + (mini_anim_to_[1] - mini_anim_from_[1]) * ease));
    const int iw = static_cast<int>(std::lround(mini_anim_from_[2] + (mini_anim_to_[2] - mini_anim_from_[2]) * ease));
    const int ih = static_cast<int>(std::lround(mini_anim_from_[3] + (mini_anim_to_[3] - mini_anim_from_[3]) * ease));

    SetWindowPos(hwnd, HWND_TOPMOST, ix, iy, iw, ih, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    resize_webview();

    if (raw_t >= 1.0) {
        stop_mini_animation();
    }
}

void WebViewWindow::apply_mini_geometry(bool recenter, bool activate, bool animate) {
    if (!hwnd_ || !mini_mode_) return;
    HWND hwnd = static_cast<HWND>(hwnd_);

    int tx = 0;
    int ty = 0;
    int tw = 288;
    int th = 46;
    compute_mini_target_rect(recenter, tx, ty, tw, th);

    if (animate && !activate) {
        RECT cur{};
        GetWindowRect(hwnd, &cur);
        mini_anim_from_[0] = static_cast<int>(cur.left);
        mini_anim_from_[1] = static_cast<int>(cur.top);
        mini_anim_from_[2] = std::max(1, static_cast<int>(cur.right - cur.left));
        mini_anim_from_[3] = std::max(1, static_cast<int>(cur.bottom - cur.top));
        mini_anim_to_[0] = tx;
        mini_anim_to_[1] = ty;
        mini_anim_to_[2] = tw;
        mini_anim_to_[3] = th;
        mini_anim_start_ms_ = GetTickCount64();
        mini_anim_duration_ms_ = 200;
        mini_anim_active_ = true;
        SetTimer(hwnd, TIMER_MINI_ANIM, 12, nullptr);
        step_mini_animation();
        return;
    }

    stop_mini_animation();
    const UINT flags = activate
                           ? (SWP_SHOWWINDOW | SWP_FRAMECHANGED)
                           : (SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED);
    SetWindowPos(hwnd, HWND_TOPMOST, tx, ty, tw, th, flags);
    resize_webview();
}

bool WebViewWindow::set_mini_mode(bool enabled) {
    if (!hwnd_) return false;
    HWND hwnd = static_cast<HWND>(hwnd_);
    if (mini_mode_ == enabled) {
        return mini_mode_;
    }

    stop_mini_animation();

    if (enabled) {
        pre_mini_maximized_ = (IsZoomed(hwnd) != FALSE);
        WINDOWPLACEMENT wp{};
        wp.length = sizeof(wp);
        if (GetWindowPlacement(hwnd, &wp)) {
            pre_mini_rect_[0] = wp.rcNormalPosition.left;
            pre_mini_rect_[1] = wp.rcNormalPosition.top;
            pre_mini_rect_[2] = wp.rcNormalPosition.right;
            pre_mini_rect_[3] = wp.rcNormalPosition.bottom;
        }
        mini_mode_ = true;
        mini_expanded_ = false;
        if (pre_mini_maximized_) {
            ShowWindow(hwnd, SW_RESTORE);
        }
        LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        style &= ~static_cast<LONG_PTR>(WS_OVERLAPPEDWINDOW);
        style |= static_cast<LONG_PTR>(WS_POPUP | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS);
        SetWindowLongPtrW(hwnd, GWL_STYLE, style);
        DWORD corner_pref = kDwmWcpRound;
        DwmSetWindowAttribute(hwnd, kDwmWindowCornerPreference, &corner_pref, sizeof(corner_pref));
        apply_mini_geometry(true, true, false);
    } else {
        mini_expanded_ = false;
        mini_mode_ = false;
        LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
        style &= ~static_cast<LONG_PTR>(WS_POPUP);
        style |= static_cast<LONG_PTR>(WS_OVERLAPPEDWINDOW | WS_VISIBLE);
        SetWindowLongPtrW(hwnd, GWL_STYLE, style);
        int rw = std::max(920, pre_mini_rect_[2] - pre_mini_rect_[0]);
        int rh = std::max(620, pre_mini_rect_[3] - pre_mini_rect_[1]);
        SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            pre_mini_rect_[0],
            pre_mini_rect_[1],
            rw,
            rh,
            SWP_SHOWWINDOW | SWP_FRAMECHANGED);
        MARGINS shadow_margins{0, 0, 1, 0};
        DwmExtendFrameIntoClientArea(hwnd, &shadow_margins);
        DWORD corner_pref = kDwmWcpRound;
        DwmSetWindowAttribute(hwnd, kDwmWindowCornerPreference, &corner_pref, sizeof(corner_pref));
        if (pre_mini_maximized_) {
            ShowWindow(hwnd, SW_MAXIMIZE);
        }
    }

    resize_webview();
    last_maximized_ = (IsZoomed(hwnd) != FALSE);
    const bool fg_main = (!mini_mode_ && !IsIconic(hwnd) && GetForegroundWindow() == hwnd);
    if (fg_main && controller_) {
        static_cast<ICoreWebView2Controller*>(controller_)->MoveFocus(
            COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }
    JsonObject st;
    st["maximized"] = last_maximized_;
    st["miniMode"] = mini_mode_;
    st["miniExpanded"] = mini_expanded_;
    st["miniPosition"] = mini_position_;
    post_event("window.state", JsonValue(std::move(st)));

    JsonObject foc;
    foc["active"] = fg_main;
    foc["miniMode"] = mini_mode_;
    post_event("window.focus", JsonValue(std::move(foc)));
    return mini_mode_;
}

bool WebViewWindow::set_mini_expanded(bool expanded) {
    if (!hwnd_ || !mini_mode_) return false;
    if (mini_expanded_ == expanded) return mini_expanded_;

    mini_expanded_ = expanded;
    apply_mini_geometry(false, false, true);
    return mini_expanded_;
}

std::string WebViewWindow::set_mini_position(const std::string& position) {
    mini_position_ = (position == "left" || position == "right") ? position : "top";
    if (mini_mode_ && hwnd_) {
        apply_mini_geometry(true, false, true);
        HWND hwnd = static_cast<HWND>(hwnd_);
        JsonObject st;
        st["maximized"] = (IsZoomed(hwnd) != FALSE);
        st["miniMode"] = mini_mode_;
        st["miniExpanded"] = mini_expanded_;
        st["miniPosition"] = mini_position_;
        post_event("window.state", JsonValue(std::move(st)));
    }
    return mini_position_;
}

LRESULT CALLBACK WebViewWindow::window_proc_static(void* hwnd_raw, unsigned int msg, unsigned long long wparam, long long lparam) {
    HWND hwnd = static_cast<HWND>(hwnd_raw);
    WebViewWindow* self = nullptr;
    if (msg == WM_NCCREATE) {
        auto* cs = reinterpret_cast<CREATESTRUCTW*>(lparam);
        self = static_cast<WebViewWindow*>(cs->lpCreateParams);
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
    } else {
        self = reinterpret_cast<WebViewWindow*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    }
    if (self) {
        return self->window_proc(hwnd, msg, wparam, lparam);
    }
    return DefWindowProcW(hwnd, msg, wparam, lparam);
}

LRESULT WebViewWindow::window_proc(void* hwnd_raw, unsigned int msg, unsigned long long wparam, long long lparam) {
    HWND hwnd = static_cast<HWND>(hwnd_raw);
    if (activate_msg_ != 0 && msg == activate_msg_) {
        ShowWindow(hwnd, IsIconic(hwnd) ? SW_RESTORE : SW_SHOW);
        SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
        BringWindowToTop(hwnd);
        SetForegroundWindow(hwnd);
        if (controller_ && !mini_mode_) {
            static_cast<ICoreWebView2Controller*>(controller_)->MoveFocus(
                COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        }
        return 1;
    }
    switch (msg) {
        case WM_NCCALCSIZE: {
            if (wparam == TRUE) {
                if (mini_mode_) {
                    return 0;
                }
                auto* params = reinterpret_cast<NCCALCSIZE_PARAMS*>(lparam);
                const int frame_x = GetSystemMetrics(SM_CXFRAME) + GetSystemMetrics(SM_CXPADDEDBORDER);
                const int frame_y = GetSystemMetrics(SM_CYFRAME) + GetSystemMetrics(SM_CXPADDEDBORDER);
                params->rgrc[0].left += frame_x;
                params->rgrc[0].right -= frame_x;
                params->rgrc[0].bottom -= frame_y;
                if (IsZoomed(hwnd)) {
                    params->rgrc[0].top += frame_y;
                }
                return 0;
            }
            break;
        }
        case WM_NCACTIVATE:
            return TRUE;
        case WM_ACTIVATE: {
            const bool active = (LOWORD(wparam) != WA_INACTIVE) && (HIWORD(wparam) == 0);
            JsonObject st;
            st["active"] = active && !mini_mode_;
            st["miniMode"] = mini_mode_;
            post_event("window.focus", JsonValue(std::move(st)));
            LRESULT res = DefWindowProcW(hwnd, msg, wparam, lparam);
            if (active && !mini_mode_ && controller_) {
                static_cast<ICoreWebView2Controller*>(controller_)->MoveFocus(
                    COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            }
            return res;
        }
        case WM_SETFOCUS: {
            if (controller_ && !mini_mode_ && !IsIconic(hwnd) && GetForegroundWindow() == hwnd) {
                static_cast<ICoreWebView2Controller*>(controller_)->MoveFocus(
                    COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            }
            return 0;
        }
        case WM_SIZE: {
            resize_webview();
            bool max_now = (IsZoomed(hwnd) != FALSE);
            if (max_now != last_maximized_) {
                last_maximized_ = max_now;
                JsonObject st;
                st["maximized"] = max_now;
                st["miniMode"] = mini_mode_;
                post_event("window.state", JsonValue(std::move(st)));
            }
            return 0;
        }
        case WM_AETHER_WINDOW_DRAG:
            stop_mini_animation();
            ReleaseCapture();
            SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0);
            return 0;
        case WM_GETMINMAXINFO: {
            auto* mmi = reinterpret_cast<MINMAXINFO*>(lparam);
            if (mini_mode_) {
                if (mini_position_ == "left" || mini_position_ == "right") {
                    mmi->ptMinTrackSize.x = 60;
                    mmi->ptMinTrackSize.y = 240;
                } else {
                    mmi->ptMinTrackSize.x = 240;
                    mmi->ptMinTrackSize.y = 40;
                }
            } else {
                mmi->ptMinTrackSize.x = 920;
                mmi->ptMinTrackSize.y = 620;
            }
            return 0;
        }
        case WM_AETHER_DISPATCH_EVENT:
            flush_pending_messages();
            return 0;
        case WM_AETHER_PICK_FOLDER: {
            auto* raw_ptr = reinterpret_cast<std::string*>(lparam);
            if (raw_ptr) {
                std::string copy = std::move(*raw_ptr);
                delete raw_ptr;
                handle_deferred_pick_folder(std::move(copy));
            }
            return 0;
        }
        case WM_TIMER:
            if (wparam == TIMER_SMOKE_CLOSE) {
                KillTimer(hwnd, TIMER_SMOKE_CLOSE);
                DestroyWindow(hwnd);
                return 0;
            }
            if (wparam == TIMER_MINI_ANIM) {
                step_mini_animation();
                return 0;
            }
            break;
        case WM_DESTROY:
            stop_mini_animation();
            if (alive_flag_) {
                alive_flag_->store(false);
            }
            PostQuitMessage(0);
            return 0;
        default:
            break;
    }
    return DefWindowProcW(hwnd, msg, wparam, lparam);
}

}  // namespace aether
