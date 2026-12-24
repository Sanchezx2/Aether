#pragma once

#include "aether/app_paths.hpp"
#include "aether/json_util.hpp"

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <mutex>
#include <string>
#include <thread>

namespace aether {

using EventEmitter = std::function<void(const std::string& event_name, const JsonValue& payload)>;

class EngineManager {
public:
    EngineManager(AppPaths paths, bool auto_update, int timeout_sec);
    ~EngineManager();

    EngineManager(const EngineManager&) = delete;
    EngineManager& operator=(const EngineManager&) = delete;

    void set_event_emitter(EventEmitter emitter);
    bool start_async();
    bool restart_async();
    void stop();
    void append_log(const std::string& message) const;

    bool wait_until_ready(int timeout_ms = 5000);
    JsonValue get_status() const;
    JsonValue trigger_update_check();

    uint16_t engine_port() const;
    const std::string& engine_token() const { return token_; }
    bool proxy_json(const std::string& method,
                    const std::string& path,
                    const std::string& body,
                    int& status_out,
                    std::string& resp_body_out,
                    int timeout_ms = 25000) const;

private:
    AppPaths paths_;
    bool auto_update_;
    int timeout_sec_;
    std::string token_;

    mutable std::mutex mutex_;
    std::condition_variable wake_cv_;
    bool poll_updater_requested_{true};
    EventEmitter emitter_;
    std::string engine_state_{"starting"};
    std::string engine_error_;
    std::string python_exe_;
    std::string python_source_;
    uint16_t port_{0};
    JsonValue updater_state_;

    void* job_handle_{nullptr};
    void* process_handle_{nullptr};
    void* stderr_log_handle_{nullptr};
    std::filesystem::path port_file_;

    std::atomic<bool> stop_requested_{false};
    std::atomic<bool> ready_{false};
    std::thread monitor_thread_;

    bool spawn_process();
    void monitor_loop();
    void poll_updater_until_done();
    bool http_call(const std::string& method,
                   const std::string& path,
                   const std::string& body,
                   int& status_out,
                   std::string& resp_body_out,
                   int timeout_ms = 2000) const;
    void emit(const std::string& event_name, const JsonValue& payload);
};

}  // namespace aether
