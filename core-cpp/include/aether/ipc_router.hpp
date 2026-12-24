#pragma once

#include "aether/app_paths.hpp"
#include "aether/app_updater.hpp"
#include "aether/config_store.hpp"
#include "aether/engine_manager.hpp"
#include "aether/json_util.hpp"
#include "aether/library_scanner.hpp"

#include <functional>
#include <string>

namespace aether {

class IpcRouter {
public:
    using PickFolderCallback = std::function<std::optional<std::string>()>;
    using SaveBackupCallback = std::function<std::optional<std::string>(const std::string&)>;
    using OpenBackupCallback = std::function<std::optional<std::string>()>;
    struct WindowCallbacks {
        std::function<void()> minimize;
        std::function<bool()> toggle_maximize;
        std::function<void()> close;
        std::function<void()> begin_drag;
        std::function<bool()> is_maximized;
        std::function<bool(bool)> set_mini_mode;
        std::function<bool()> is_mini_mode;
        std::function<bool(bool)> set_mini_expanded;
        std::function<std::string(const std::string&)> set_mini_position;
        std::function<std::string()> get_mini_position;
    };

    IpcRouter(AppPaths paths,
              ConfigStore& config,
              LibraryScanner& library,
              EngineManager& engine,
              AppUpdater& app_updater,
              std::string session_token);

    void set_media_base_url(std::string url) { media_base_url_ = std::move(url); }
    void set_pick_folder_callback(PickFolderCallback cb) { pick_folder_cb_ = std::move(cb); }
    void set_save_backup_callback(SaveBackupCallback cb) { save_backup_cb_ = std::move(cb); }
    void set_open_backup_callback(OpenBackupCallback cb) { open_backup_cb_ = std::move(cb); }
    void set_window_callbacks(WindowCallbacks cbs) { window_cbs_ = std::move(cbs); }

    JsonValue handle_rpc(const std::string& method, const JsonObject& params);
    std::string handle_raw_envelope(std::string_view raw_json);

private:
    AppPaths paths_;
    ConfigStore& config_;
    LibraryScanner& library_;
    EngineManager& engine_;
    AppUpdater& app_updater_;
    std::string session_token_;
    std::string media_base_url_;
    PickFolderCallback pick_folder_cb_;
    SaveBackupCallback save_backup_cb_;
    OpenBackupCallback open_backup_cb_;
    WindowCallbacks window_cbs_;

    static JsonValue make_ok(JsonValue result);
    static JsonValue make_error(const std::string& code, const std::string& message);
};

}  // namespace aether
