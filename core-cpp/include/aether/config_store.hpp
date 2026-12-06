#pragma once

#include "aether/app_paths.hpp"
#include "aether/json_util.hpp"

#include <mutex>
#include <optional>
#include <string>
#include <vector>

namespace aether {

struct AppConfig {
    std::string music_folder;
    double volume = 0.85;
    bool shuffle = false;
    bool autoplay = true;
    std::string repeat_mode = "off";  // off | all | one
    bool auto_update_ytdlp = true;
    int update_timeout_sec = 6;
    std::vector<std::string> recent_artists;

    JsonValue to_json() const;
    static AppConfig from_json(const JsonValue& json, const AppConfig& defaults);
};

struct Playlist {
    std::string id;
    std::string name;
    std::string description;
    std::vector<std::string> track_ids;
    JsonArray items;
    std::string created_at;
    std::string updated_at;

    JsonValue to_json() const;
    static std::optional<Playlist> from_json(const JsonValue& json);
};

class ConfigStore {
public:
    explicit ConfigStore(AppPaths paths);

    void load();
    AppConfig get_config() const;
    AppConfig update_config(const JsonObject& patch);

    std::vector<Playlist> list_playlists() const;
    Playlist create_playlist(const std::string& name,
                             const std::string& description,
                             const std::vector<std::string>& track_ids,
                             const JsonArray& items = {});
    std::optional<Playlist> update_playlist(const std::string& id, const JsonObject& patch);
    bool delete_playlist(const std::string& id);

private:
    AppPaths paths_;
    mutable std::mutex mutex_;
    AppConfig config_;
    std::vector<Playlist> playlists_;

    bool save_config_locked() const;
    bool save_playlists_locked() const;
};

}  // namespace aether
