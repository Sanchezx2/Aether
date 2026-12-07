#pragma once

#include "aether/app_paths.hpp"
#include "aether/ipc_router.hpp"
#include "aether/json_util.hpp"

#include <atomic>
#include <filesystem>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <queue>
#include <string>

namespace aether {

class WebViewWindow {
public:
    WebViewWindow(AppPaths paths, IpcRouter& router, std::string start_url, bool dev_mode);
    ~WebViewWindow();

    WebViewWindow(const WebViewWindow&) = delete;
    WebViewWindow& operator=(const WebViewWindow&) = delete;

    bool create_and_show(int smoke_close_ms = 0);
    int run_message_loop();

    void post_event(const std::string& event_name, const JsonValue& payload);
    std::optional<std::string> pick_folder_dialog();

    void minimize_window();
    bool toggle_maximize_window();
    void close_window();
    void begin_drag();
    bool is_maximized() const;
    bool set_mini_mode(bool enabled);
    bool is_mini_mode() const { return mini_mode_; }
    bool set_mini_expanded(bool expanded);
    bool is_mini_expanded() const { return mini_expanded_; }

private:
    AppPaths paths_;
    IpcRouter& router_;
    std::string start_url_;
    bool dev_mode_;

    void* hwnd_{nullptr};
    void* loader_module_{nullptr};
    void* environment_{nullptr};
    void* controller_{nullptr};
    void* webview_{nullptr};

    std::mutex event_mutex_;
    std::queue<std::string> pending_messages_;
    std::atomic<bool> webview_ready_{false};
    std::shared_ptr<std::atomic<bool>> alive_flag_{std::make_shared<std::atomic<bool>>(true)};
    bool last_maximized_{false};
    bool mini_mode_{false};
    bool mini_expanded_{false};
    bool pre_mini_maximized_{false};
    int pre_mini_rect_[4]{100, 100, 1380, 920};

    bool init_webview2();
    void resize_webview();
    void flush_pending_messages();
    void enqueue_raw_message(std::string raw_json);
    void handle_web_message(std::string_view raw_json);
    void handle_deferred_pick_folder(std::string raw_request_json);

    static long long __stdcall window_proc_static(void* hwnd, unsigned int msg, unsigned long long wparam, long long lparam);
    long long window_proc(void* hwnd, unsigned int msg, unsigned long long wparam, long long lparam);
};

}  // namespace aether
