#pragma once

#include "aether/app_paths.hpp"
#include "aether/engine_manager.hpp"
#include "aether/json_util.hpp"

#include <atomic>
#include <cstdint>
#include <functional>
#include <mutex>
#include <string>
#include <string_view>
#include <thread>

namespace aether {

class AppUpdater {
public:
    explicit AppUpdater(AppPaths paths);
    ~AppUpdater();

    AppUpdater(const AppUpdater&) = delete;
    AppUpdater& operator=(const AppUpdater&) = delete;

    void set_event_emitter(EventEmitter emitter);
    void set_close_callback(std::function<void()> close_cb);
    void stop();

    JsonValue get_state() const;
    bool check_async(bool manual, bool auto_apply = true);
    bool download_and_apply_async(std::function<void()> request_close);

    static int compare_versions(std::string_view a, std::string_view b);

private:
    struct AntiLoopState {
        std::string last_attempted_version;
        std::string last_attempt_from_version;
        int attempts_for_target = 0;
        std::string failed_version;
        int failure_count = 0;
        int64_t last_attempt_epoch = 0;
        std::string last_error;
    };

    AppPaths paths_;

    mutable std::mutex mutex_;
    EventEmitter emitter_;
    std::function<void()> close_cb_;
    std::string status_{"idle"};
    std::string latest_version_;
    std::string tag_name_;
    std::string release_notes_;
    std::string release_url_;
    std::string asset_name_;
    std::string asset_url_;
    std::string update_mode_;  // "app-zip" | "installer-exe"
    int64_t asset_size_{0};
    int progress_{0};
    int attempt_{0};
    int max_attempts_{3};
    int64_t downloaded_bytes_{0};
    int64_t total_bytes_{0};
    std::string message_{"Listo para comprobar actualizaciones."};
    std::string checked_at_;
    bool manual_{false};
    bool is_dev_build_{false};
    bool auto_apply_blocked_{false};
    AntiLoopState anti_loop_;

    std::atomic<bool> busy_{false};
    std::atomic<bool> cancel_requested_{false};
    std::atomic<bool> auto_apply_attempted_{false};
    std::atomic<int> session_manual_attempts_{0};
    std::thread worker_;

    void join_worker_if_done();
    JsonValue build_state_locked() const;
    void emit_state();
    void log_event(const std::string& message) const;
    void load_anti_loop_state();
    void save_anti_loop_state() const;
    bool is_auto_apply_blocked_locked(const std::string& target_version, int64_t now_epoch, std::string& reason_out) const;
    void record_update_attempt(const std::string& target_version);
    void record_update_failure(const std::string& target_version, const std::string& error_msg);
    void set_terminal_state(const std::string& status, const std::string& message, bool manual, bool is_dev_build = false);
    void run_check_worker(bool manual, bool auto_apply);
    void run_download_worker(std::function<void()> request_close);
};

}  // namespace aether
