#include "aether/webview2_compat.hpp"
#include "aether/webview_window.hpp"
#include "aether/resource.h"
#include "aether/utf8_util.hpp"

#include <dwmapi.h>
#include <shobjidl.h>

#include <algorithm>
#include <atomic>
#include <thread>
#include <utility>

namespace aether {

namespace {

constexpr UINT WM_AETHER_DISPATCH_EVENT = WM_APP + 101;
constexpr UINT WM_AETHER_PICK_FOLDER = WM_APP + 102;
constexpr UINT WM_AETHER_WINDOW_DRAG = WM_APP + 103;
constexpr UINT_PTR TIMER_SMOKE_CLOSE = 1;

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

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = reinterpret_cast<WNDPROC>(&WebViewWindow::window_proc_static);
    wc.hInstance = hinst;
    wc.hIcon = icon_big;
    wc.hIconSm = icon_small;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(11, 13, 18));
    wc.lpszClassName = L"AetherMainWindowClass";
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
            if (method == "library.pickFolder") {
                auto* heap_copy = new std::string(raw_json);
                PostMessageW(static_cast<HWND>(hwnd_), WM_AETHER_PICK_FOLDER, 0, reinterpret_cast<LPARAM>(heap_copy));
                return;
            }
            const bool async_method =
                (method.rfind("remote.", 0) == 0) ||
                (method == "engine.checkUpdate") ||
                (method == "library.scan");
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

bool WebViewWindow::set_mini_mode(bool enabled) {
    if (!hwnd_) return false;
    HWND hwnd = static_cast<HWND>(hwnd_);
    if (mini_mode_ == enabled) {
        return mini_mode_;
    }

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
        MONITORINFO mi{};
        mi.cbSize = sizeof(mi);
        HMONITOR mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        const int w = 288;
        const int h = 46;
        int x = 500;
        int y = 12;
        if (GetMonitorInfoW(mon, &mi)) {
            int work_w = static_cast<int>(mi.rcWork.right - mi.rcWork.left);
            x = static_cast<int>(mi.rcWork.left) + std::max(0, (work_w - w) / 2);
            y = static_cast<int>(mi.rcWork.top) + 10;
        }
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            x,
            y,
            w,
            h,
            SWP_SHOWWINDOW | SWP_FRAMECHANGED);
    } else {
        mini_expanded_ = false;
        mini_mode_ = false;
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
        if (pre_mini_maximized_) {
            ShowWindow(hwnd, SW_MAXIMIZE);
        }
    }

    resize_webview();
    last_maximized_ = (IsZoomed(hwnd) != FALSE);
    JsonObject st;
    st["maximized"] = last_maximized_;
    st["miniMode"] = mini_mode_;
    st["miniExpanded"] = mini_expanded_;
    post_event("window.state", JsonValue(std::move(st)));
    return mini_mode_;
}

bool WebViewWindow::set_mini_expanded(bool expanded) {
    if (!hwnd_ || !mini_mode_) return false;
    if (mini_expanded_ == expanded) return mini_expanded_;

    HWND hwnd = static_cast<HWND>(hwnd_);
    mini_expanded_ = expanded;

    RECT cur{};
    GetWindowRect(hwnd, &cur);
    int cx = (static_cast<int>(cur.left) + static_cast<int>(cur.right)) / 2;
    int y = static_cast<int>(cur.top);
    const int w = expanded ? 428 : 288;
    const int h = expanded ? 118 : 46;

    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    HMONITOR mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
    int x = cx - w / 2;
    if (GetMonitorInfoW(mon, &mi)) {
        int wl = static_cast<int>(mi.rcWork.left);
        int wr = static_cast<int>(mi.rcWork.right);
        int wt = static_cast<int>(mi.rcWork.top);
        int wb = static_cast<int>(mi.rcWork.bottom);
        x = std::clamp(x, wl + 8, std::max(wl + 8, wr - w - 8));
        y = std::clamp(y, wt + 4, std::max(wt + 4, wb - h - 4));
    }

    SetWindowPos(
        hwnd,
        HWND_TOPMOST,
        x,
        y,
        w,
        h,
        SWP_NOACTIVATE | SWP_SHOWWINDOW);
    resize_webview();
    return mini_expanded_;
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
            ReleaseCapture();
            SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0);
            return 0;
        case WM_GETMINMAXINFO: {
            auto* mmi = reinterpret_cast<MINMAXINFO*>(lparam);
            if (mini_mode_) {
                mmi->ptMinTrackSize.x = 240;
                mmi->ptMinTrackSize.y = 40;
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
            break;
        case WM_DESTROY:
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
