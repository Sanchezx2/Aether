#pragma once

#include "aether/app_paths.hpp"
#include "aether/json_util.hpp"

#include <mutex>
#include <optional>
#include <string>
#include <vector>

namespace aether {

inline constexpr int kCurrentDataSchemaVersion = 1;

struct AppConfig {
    int schema_version = kCurrentDataSchemaVersion;
    std::string music_folder;
    double volume = 0.85;
    bool shuffle = false;
    bool autoplay = true;
    std::string repeat_mode = "off";  // off | all | one
    bool auto_update_ytdlp = true;
    int update_timeout_sec = 6;
    std::string theme = "aether-violet";
    std::string startup_mode = "full";  // full | fast
    int download_pause_sec = 5;
    std::string mini_position = "top";
    std::string last_seen_changelog_version;
    std::string onboarding_completed_version;
    bool skip_intro = false;
    bool umbra_1_6_default_applied = false;
    std::vector<std::string> recent_artists;
    std::vector<std::string> search_history;
    JsonArray followed_artists;
    std::vector<std::string> dismissed_artists;
    std::vector<std::string> dismissed_cards;

    JsonValue to_json() const;
    static AppConfig from_json(const JsonValue& json, const AppConfig& defaults);
};

struct Playlist {
    std::string id;
    std::string name;
    std::string description;
    std::string cover_image;
    std::vector<std::string> track_ids;
    JsonArray items;
    std::string created_at;
    std::string updated_at;
    std::string last_played_at;

    JsonValue to_json() const;
    static std::optional<Playlist> from_json(const JsonValue& json);
};

struct DataImportResult {
    bool ok = false;
    std::string error;
    std::string backup_path;
    int playlists_imported = 0;
    int favorites_imported = 0;
    int artists_imported = 0;
    JsonValue ui_prefs{JsonObject{}};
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
    std::optional<Playlist> mark_playlist_played(const std::string& id);
    bool delete_playlist(const std::string& id);

    JsonArray list_favorites() const;
    JsonArray toggle_favorite(const JsonValue& item, bool& liked_out);
    JsonArray remove_favorite(const std::string& key);

    JsonValue get_pulse() const;
    bool save_pulse(const JsonValue& payload);

    JsonValue export_bundle(const JsonValue& ui_prefs = JsonValue(JsonObject{})) const;
    bool export_bundle_to_file(const std::filesystem::path& target_path,
                               const JsonValue& ui_prefs,
                               std::string& error_out) const;
    DataImportResult import_bundle_from_file(const std::filesystem::path& source_path, bool merge_mode);

private:
    AppPaths paths_;
    mutable std::mutex mutex_;
    AppConfig config_;
    std::vector<Playlist> playlists_;
    JsonArray favorites_;
    JsonValue pulse_data_{JsonObject{}};

    bool save_config_locked() const;
    bool save_playlists_locked() const;
    bool save_favorites_locked() const;
    bool save_pulse_locked() const;
};

}  // namespace aether
