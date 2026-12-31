#include "aether/config_store.hpp"
#include "aether/utf8_util.hpp"
#include "aether/version.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <ctime>
#include <fstream>
#include <sstream>

namespace aether {

namespace {

std::string utc_now_iso() {
    auto now = std::chrono::system_clock::now();
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    std::tm tm_utc{};
    gmtime_s(&tm_utc, &t);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &tm_utc);
    return std::string(buf);
}

std::string utc_now_compact() {
    auto now = std::chrono::system_clock::now();
    std::time_t t = std::chrono::system_clock::to_time_t(now);
    std::tm tm_utc{};
    gmtime_s(&tm_utc, &t);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y%m%d-%H%M%S", &tm_utc);
    return std::string(buf);
}

std::optional<std::string> read_text_file(const std::filesystem::path& path) {
    std::ifstream in(path, std::ios::binary);
    if (!in.is_open()) {
        return std::nullopt;
    }
    std::ostringstream ss;
    ss << in.rdbuf();
    return ss.str();
}

bool write_text_file_atomic(const std::filesystem::path& path, const std::string& content) {
    std::error_code ec;
    std::filesystem::create_directories(path.parent_path(), ec);
    auto tmp = path;
    tmp += L".tmp";
    {
        std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
        if (!out.is_open()) {
            return false;
        }
        out.write(content.data(), static_cast<std::streamsize>(content.size()));
        if (!out.good()) {
            return false;
        }
    }
    std::filesystem::rename(tmp, path, ec);
    if (ec) {
        std::filesystem::remove(path, ec);
        ec.clear();
        std::filesystem::rename(tmp, path, ec);
    }
    return !ec;
}

std::string trim_ascii(std::string_view input) {
    size_t start = 0;
    while (start < input.size() && std::isspace(static_cast<unsigned char>(input[start]))) {
        ++start;
    }
    size_t end = input.size();
    while (end > start && std::isspace(static_cast<unsigned char>(input[end - 1]))) {
        --end;
    }
    return std::string(input.substr(start, end - start));
}

std::string ascii_lower(std::string_view input) {
    std::string out(input);
    for (char& ch : out) {
        ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return out;
}

std::vector<std::string> normalize_recent_artists(const JsonArray& raw) {
    std::vector<std::string> out;
    std::vector<std::string> seen_lower;
    out.reserve(12);
    seen_lower.reserve(12);
    for (const auto& entry : raw) {
        if (!entry.is_string()) {
            continue;
        }
        std::string cleaned = trim_ascii(entry.as_string());
        if (cleaned.empty() || cleaned.size() > 80) {
            continue;
        }
        std::string lower = ascii_lower(cleaned);
        if (std::find(seen_lower.begin(), seen_lower.end(), lower) != seen_lower.end()) {
            continue;
        }
        seen_lower.push_back(std::move(lower));
        out.push_back(std::move(cleaned));
        if (out.size() >= 12) {
            break;
        }
    }
    return out;
}

std::vector<std::string> normalize_search_history(const JsonArray& raw) {
    std::vector<std::string> out;
    std::vector<std::string> seen_lower;
    out.reserve(10);
    seen_lower.reserve(10);
    for (const auto& entry : raw) {
        if (!entry.is_string()) {
            continue;
        }
        std::string cleaned = trim_ascii(entry.as_string());
        if (cleaned.size() < 2 || cleaned.size() > 120) {
            continue;
        }
        std::string lower = ascii_lower(cleaned);
        if (std::find(seen_lower.begin(), seen_lower.end(), lower) != seen_lower.end()) {
            continue;
        }
        seen_lower.push_back(std::move(lower));
        out.push_back(std::move(cleaned));
        if (out.size() >= 10) {
            break;
        }
    }
    return out;
}

JsonArray normalize_followed_artists(const JsonArray& raw) {
    JsonArray out;
    std::vector<std::string> seen_keys;
    out.reserve(16);
    seen_keys.reserve(16);
    for (const auto& entry : raw) {
        if (!entry.is_object()) {
            continue;
        }
        const auto* name_v = entry.get("name");
        if (!name_v || !name_v->is_string()) {
            continue;
        }
        std::string name = trim_ascii(name_v->as_string());
        if (name.empty() || name.size() > 80) {
            continue;
        }
        std::string browse_id;
        if (const auto* bid_v = entry.get("browseId"); bid_v && bid_v->is_string()) {
            browse_id = trim_ascii(bid_v->as_string());
        }
        std::string thumb_url;
        if (const auto* th_v = entry.get("thumbnailUrl"); th_v && th_v->is_string()) {
            thumb_url = trim_ascii(th_v->as_string());
        }
        std::string dedup_key = !browse_id.empty()
                                    ? ("id:" + ascii_lower(browse_id))
                                    : ("name:" + ascii_lower(name));
        if (std::find(seen_keys.begin(), seen_keys.end(), dedup_key) != seen_keys.end()) {
            continue;
        }
        seen_keys.push_back(std::move(dedup_key));

        JsonObject item;
        item["name"] = name;
        if (!browse_id.empty()) {
            item["browseId"] = browse_id;
        }
        if (!thumb_url.empty()) {
            item["thumbnailUrl"] = thumb_url;
        }
        out.emplace_back(std::move(item));
        if (out.size() >= 32) {
            break;
        }
    }
    return out;
}

std::vector<std::string> normalize_string_set(const JsonArray& raw, size_t max_items = 128) {
    std::vector<std::string> out;
    out.reserve(std::min<size_t>(raw.size(), max_items));
    for (const auto& entry : raw) {
        if (!entry.is_string()) {
            continue;
        }
        std::string cleaned = ascii_lower(trim_ascii(entry.as_string()));
        if (cleaned.empty() || cleaned.size() > 80) {
            continue;
        }
        if (std::find(out.begin(), out.end(), cleaned) != out.end()) {
            continue;
        }
        out.push_back(std::move(cleaned));
        if (out.size() >= max_items) {
            break;
        }
    }
    return out;
}

std::string favorite_item_key(const JsonValue& item) {
    if (!item.is_object()) {
        return {};
    }
    bool is_remote = false;
    if (const auto* r = item.get("isRemote"); r && r->is_bool()) {
        is_remote = r->as_bool(false);
    }
    if (is_remote) {
        if (const auto* vid = item.get("videoId"); vid && vid->is_string() && !vid->as_string().empty()) {
            return "yt:" + vid->as_string();
        }
    }
    if (const auto* id = item.get("id"); id && id->is_string() && !id->as_string().empty()) {
        return (is_remote ? "yt:" : "loc:") + id->as_string();
    }
    return {};
}

}  // namespace

JsonValue AppConfig::to_json() const {
    JsonObject obj;
    obj["schema_version"] = schema_version > 0 ? schema_version : kCurrentDataSchemaVersion;
    obj["musicFolder"] = music_folder;
    obj["volume"] = volume;
    obj["shuffle"] = shuffle;
    obj["autoplay"] = autoplay;
    obj["repeatMode"] = repeat_mode;
    obj["autoUpdateYtDlp"] = auto_update_ytdlp;
    obj["updateTimeoutSec"] = update_timeout_sec;
    obj["theme"] = theme;
    obj["startupMode"] = startup_mode;
    obj["downloadPauseSec"] = download_pause_sec;
    obj["miniPosition"] = mini_position;
    obj["lastSeenChangelogVersion"] = last_seen_changelog_version;
    obj["onboardingCompletedVersion"] = onboarding_completed_version;
    obj["skipIntro"] = skip_intro;
    obj["umbra16DefaultApplied"] = umbra_1_6_default_applied;
    JsonArray recent;
    recent.reserve(recent_artists.size());
    for (const auto& artist : recent_artists) {
        recent.emplace_back(artist);
    }
    obj["recentArtists"] = JsonValue(std::move(recent));
    JsonArray history;
    history.reserve(search_history.size());
    for (const auto& q : search_history) {
        history.emplace_back(q);
    }
    obj["searchHistory"] = JsonValue(std::move(history));
    obj["followedArtists"] = JsonValue(followed_artists);

    JsonArray d_artists;
    d_artists.reserve(dismissed_artists.size());
    for (const auto& a : dismissed_artists) {
        d_artists.emplace_back(a);
    }
    obj["dismissedArtists"] = JsonValue(std::move(d_artists));

    JsonArray d_cards;
    d_cards.reserve(dismissed_cards.size());
    for (const auto& c : dismissed_cards) {
        d_cards.emplace_back(c);
    }
    obj["dismissedCards"] = JsonValue(std::move(d_cards));

    return JsonValue(std::move(obj));
}

AppConfig AppConfig::from_json(const JsonValue& json, const AppConfig& defaults) {
    AppConfig cfg = defaults;
    if (const auto* v = json.get("schema_version"); v && v->is_number()) {
        cfg.schema_version = static_cast<int>(v->as_int(kCurrentDataSchemaVersion));
    }
    if (const auto* v = json.get("musicFolder"); v && v->is_string()) {
        cfg.music_folder = v->as_string();
    }
    if (const auto* v = json.get("volume"); v && v->is_number()) {
        cfg.volume = std::clamp(v->as_number(defaults.volume), 0.0, 1.0);
    }
    if (const auto* v = json.get("shuffle"); v && v->is_bool()) {
        cfg.shuffle = v->as_bool(defaults.shuffle);
    }
    if (const auto* v = json.get("autoplay"); v && v->is_bool()) {
        cfg.autoplay = v->as_bool(defaults.autoplay);
    }
    if (const auto* v = json.get("repeatMode"); v && v->is_string()) {
        auto mode = v->as_string();
        if (mode == "off" || mode == "all" || mode == "one") {
            cfg.repeat_mode = mode;
        }
    }
    if (const auto* v = json.get("autoUpdateYtDlp"); v && v->is_bool()) {
        cfg.auto_update_ytdlp = v->as_bool(defaults.auto_update_ytdlp);
    }
    if (const auto* v = json.get("updateTimeoutSec"); v && v->is_number()) {
        cfg.update_timeout_sec = static_cast<int>(std::clamp(v->as_int(defaults.update_timeout_sec), int64_t{1}, int64_t{30}));
    }
    if (const auto* v = json.get("theme"); v && v->is_string()) {
        auto t = aether::ascii_lower(trim_ascii(v->as_string()));
        const bool valid_slug = !t.empty() && t.size() <= 32 &&
            std::all_of(t.begin(), t.end(), [](unsigned char ch) {
                return (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-';
            });
        if (valid_slug) {
            cfg.theme = std::move(t);
        }
    }
    if (const auto* v = json.get("startupMode"); v && v->is_string()) {
        auto mode = aether::ascii_lower(trim_ascii(v->as_string()));
        if (mode == "fast" || mode == "full") {
            cfg.startup_mode = std::move(mode);
        }
    }
    if (const auto* v = json.get("downloadPauseSec"); v && v->is_number()) {
        cfg.download_pause_sec = static_cast<int>(std::clamp(v->as_int(defaults.download_pause_sec), int64_t{0}, int64_t{30}));
    }
    if (const auto* v = json.get("miniPosition"); v && v->is_string()) {
        auto pos = aether::ascii_lower(trim_ascii(v->as_string()));
        if (pos == "top" || pos == "left" || pos == "right") {
            cfg.mini_position = std::move(pos);
        }
    }
    if (const auto* v = json.get("lastSeenChangelogVersion"); v && v->is_string()) {
        auto ver = trim_ascii(v->as_string());
        if (ver.size() <= 32) {
            cfg.last_seen_changelog_version = std::move(ver);
        }
    }
    if (const auto* v = json.get("onboardingCompletedVersion"); v && v->is_string()) {
        auto ver = trim_ascii(v->as_string());
        if (ver.size() <= 32) {
            cfg.onboarding_completed_version = std::move(ver);
        }
    }
    if (const auto* v = json.get("skipIntro"); v && v->is_bool()) {
        cfg.skip_intro = v->as_bool(defaults.skip_intro);
    }
    if (const auto* v = json.get("umbra16DefaultApplied"); v && v->is_bool()) {
        cfg.umbra_1_6_default_applied = v->as_bool(defaults.umbra_1_6_default_applied);
    }
    if (const auto* v = json.get("recentArtists"); v && v->is_array()) {
        cfg.recent_artists = normalize_recent_artists(*v->as_array());
    }
    if (const auto* v = json.get("searchHistory"); v && v->is_array()) {
        cfg.search_history = normalize_search_history(*v->as_array());
    }
    if (const auto* v = json.get("followedArtists"); v && v->is_array()) {
        cfg.followed_artists = normalize_followed_artists(*v->as_array());
    }
    if (const auto* v = json.get("dismissedArtists"); v && v->is_array()) {
        cfg.dismissed_artists = normalize_string_set(*v->as_array(), 128);
    }
    if (const auto* v = json.get("dismissedCards"); v && v->is_array()) {
        cfg.dismissed_cards = normalize_string_set(*v->as_array(), 128);
    }
    return cfg;
}

JsonValue Playlist::to_json() const {
    JsonObject obj;
    obj["id"] = id;
    obj["name"] = name;
    obj["description"] = description;
    obj["coverImage"] = cover_image;
    JsonArray ids;
    ids.reserve(track_ids.size());
    for (const auto& tid : track_ids) {
        ids.emplace_back(tid);
    }
    obj["trackIds"] = JsonValue(std::move(ids));
    obj["items"] = JsonValue(items);
    obj["createdAt"] = created_at;
    obj["updatedAt"] = updated_at;
    if (!last_played_at.empty()) {
        obj["lastPlayedAt"] = last_played_at;
    }
    return JsonValue(std::move(obj));
}

std::optional<Playlist> Playlist::from_json(const JsonValue& json) {
    if (!json.is_object()) {
        return std::nullopt;
    }
    const auto* id_v = json.get("id");
    const auto* name_v = json.get("name");
    if (!id_v || !id_v->is_string() || !name_v || !name_v->is_string()) {
        return std::nullopt;
    }
    Playlist pl;
    pl.id = id_v->as_string();
    pl.name = name_v->as_string();
    if (const auto* desc_v = json.get("description"); desc_v && desc_v->is_string()) {
        pl.description = desc_v->as_string();
    }
    if (const auto* cov_v = json.get("coverImage"); cov_v && cov_v->is_string()) {
        const auto& cov = cov_v->as_string();
        if (cov.size() <= 262144) {
            pl.cover_image = cov;
        }
    }
    if (const auto* tids_v = json.get("trackIds"); tids_v && tids_v->as_array()) {
        for (const auto& item : *tids_v->as_array()) {
            if (item.is_string()) {
                pl.track_ids.push_back(item.as_string());
            }
        }
    }
    if (const auto* items_v = json.get("items"); items_v && items_v->is_array()) {
        for (const auto& item : *items_v->as_array()) {
            if (item.is_object()) {
                pl.items.push_back(item);
            }
        }
    }
    if (const auto* c_v = json.get("createdAt"); c_v && c_v->is_string()) {
        pl.created_at = c_v->as_string();
    }
    if (const auto* u_v = json.get("updatedAt"); u_v && u_v->is_string()) {
        pl.updated_at = u_v->as_string();
    }
    if (const auto* lp_v = json.get("lastPlayedAt"); lp_v && lp_v->is_string()) {
        pl.last_played_at = lp_v->as_string();
    }
    return pl;
}

ConfigStore::ConfigStore(AppPaths paths) : paths_(std::move(paths)) {
    config_.music_folder = path_to_utf8(paths_.default_music_dir);
}

void ConfigStore::load() {
    std::lock_guard lock(mutex_);
    paths_.ensure_user_dirs();

    AppConfig defaults;
    defaults.music_folder = path_to_utf8(paths_.default_music_dir);

    if (auto raw = read_text_file(paths_.config_file)) {
        if (auto parsed = JsonValue::parse(*raw)) {
            config_ = AppConfig::from_json(*parsed, defaults);
            bool needs_save = false;
            const auto* sv = parsed->get("schema_version");
            if (!sv || !sv->is_number() || sv->as_int(0) < kCurrentDataSchemaVersion) {
                config_.schema_version = kCurrentDataSchemaVersion;
                needs_save = true;
            }
            std::error_code ec;
            if (config_.music_folder.empty() ||
                !std::filesystem::exists(path_from_utf8(config_.music_folder), ec) ||
                !std::filesystem::is_directory(path_from_utf8(config_.music_folder), ec)) {
                config_.music_folder = defaults.music_folder;
                needs_save = true;
            }
            if (needs_save) {
                save_config_locked();
            }
        } else {
            config_ = defaults;
            save_config_locked();
        }
    } else {
        config_ = defaults;
        save_config_locked();
    }

    playlists_.clear();
    if (auto raw_pl = read_text_file(paths_.playlists_file)) {
        if (auto parsed_pl = JsonValue::parse(*raw_pl)) {
            const JsonArray* arr = nullptr;
            if (parsed_pl->is_array()) {
                arr = parsed_pl->as_array();
            } else if (const auto* p_field = parsed_pl->get("playlists"); p_field && p_field->is_array()) {
                arr = p_field->as_array();
            }
            if (arr) {
                for (const auto& entry : *arr) {
                    if (auto pl = Playlist::from_json(entry)) {
                        playlists_.push_back(std::move(*pl));
                    }
                }
            }
        }
    } else {
        save_playlists_locked();
    }

    favorites_.clear();
    if (auto raw_fav = read_text_file(paths_.favorites_file)) {
        if (auto parsed_fav = JsonValue::parse(*raw_fav)) {
            const JsonArray* arr = nullptr;
            if (parsed_fav->is_array()) {
                arr = parsed_fav->as_array();
            } else if (const auto* f_field = parsed_fav->get("favorites"); f_field && f_field->is_array()) {
                arr = f_field->as_array();
            }
            if (arr) {
                for (const auto& entry : *arr) {
                    if (entry.is_object() && !favorite_item_key(entry).empty()) {
                        favorites_.push_back(entry);
                    }
                }
            }
        }
    } else {
        save_favorites_locked();
    }

    pulse_data_ = JsonValue(JsonObject{});
    if (auto raw_pulse = read_text_file(paths_.pulse_file)) {
        if (auto parsed_pulse = JsonValue::parse(*raw_pulse); parsed_pulse && parsed_pulse->is_object()) {
            pulse_data_ = std::move(*parsed_pulse);
        }
    }
}

AppConfig ConfigStore::get_config() const {
    std::lock_guard lock(mutex_);
    return config_;
}

AppConfig ConfigStore::update_config(const JsonObject& patch) {
    std::lock_guard lock(mutex_);
    config_ = AppConfig::from_json(JsonValue(patch), config_);
    save_config_locked();
    return config_;
}

std::vector<Playlist> ConfigStore::list_playlists() const {
    std::lock_guard lock(mutex_);
    return playlists_;
}

Playlist ConfigStore::create_playlist(const std::string& name,
                                      const std::string& description,
                                      const std::vector<std::string>& track_ids,
                                      const JsonArray& items) {
    std::lock_guard lock(mutex_);
    Playlist pl;
    pl.id = "pl-" + generate_random_hex(6);
    pl.name = name.empty() ? "Nueva playlist" : name;
    pl.description = description;
    pl.track_ids = track_ids;
    for (const auto& item : items) {
        if (item.is_object()) {
            pl.items.push_back(item);
        }
    }
    pl.created_at = utc_now_iso();
    pl.updated_at = pl.created_at;
    playlists_.push_back(pl);
    save_playlists_locked();
    return pl;
}

std::optional<Playlist> ConfigStore::update_playlist(const std::string& id, const JsonObject& patch) {
    std::lock_guard lock(mutex_);
    for (auto& pl : playlists_) {
        if (pl.id != id) {
            continue;
        }
        if (auto it = patch.find("name"); it != patch.end() && it->second.is_string()) {
            auto new_name = it->second.as_string();
            if (!new_name.empty()) {
                pl.name = std::move(new_name);
            }
        }
        if (auto it = patch.find("description"); it != patch.end() && it->second.is_string()) {
            pl.description = it->second.as_string();
        }
        if (auto it = patch.find("coverImage"); it != patch.end() && it->second.is_string()) {
            const auto& cov = it->second.as_string();
            if (cov.size() <= 262144) {
                pl.cover_image = cov;
            }
        }
        if (auto it = patch.find("trackIds"); it != patch.end() && it->second.is_array()) {
            pl.track_ids.clear();
            for (const auto& item : *it->second.as_array()) {
                if (item.is_string()) {
                    pl.track_ids.push_back(item.as_string());
                }
            }
        }
        if (auto it = patch.find("items"); it != patch.end() && it->second.is_array()) {
            pl.items.clear();
            for (const auto& item : *it->second.as_array()) {
                if (item.is_object()) {
                    pl.items.push_back(item);
                }
            }
        }
        pl.updated_at = utc_now_iso();
        save_playlists_locked();
        return pl;
    }
    return std::nullopt;
}

std::optional<Playlist> ConfigStore::mark_playlist_played(const std::string& id) {
    std::lock_guard lock(mutex_);
    auto it = std::find_if(playlists_.begin(), playlists_.end(), [&](const Playlist& p) {
        return p.id == id;
    });
    if (it == playlists_.end()) {
        return std::nullopt;
    }
    it->last_played_at = utc_now_iso();
    if (it != playlists_.begin()) {
        std::rotate(playlists_.begin(), it, it + 1);
    }
    save_playlists_locked();
    return playlists_.front();
}

bool ConfigStore::delete_playlist(const std::string& id) {
    std::lock_guard lock(mutex_);
    auto it = std::remove_if(playlists_.begin(), playlists_.end(), [&](const Playlist& p) {
        return p.id == id;
    });
    if (it == playlists_.end()) {
        return false;
    }
    playlists_.erase(it, playlists_.end());
    save_playlists_locked();
    return true;
}

JsonArray ConfigStore::list_favorites() const {
    std::lock_guard lock(mutex_);
    return favorites_;
}

JsonArray ConfigStore::toggle_favorite(const JsonValue& item, bool& liked_out) {
    std::lock_guard lock(mutex_);
    const std::string key = favorite_item_key(item);
    if (key.empty()) {
        liked_out = false;
        return favorites_;
    }
    auto it = std::find_if(favorites_.begin(), favorites_.end(), [&](const JsonValue& existing) {
        return favorite_item_key(existing) == key;
    });
    if (it != favorites_.end()) {
        favorites_.erase(it);
        liked_out = false;
    } else {
        favorites_.insert(favorites_.begin(), item);
        liked_out = true;
    }
    save_favorites_locked();
    return favorites_;
}

JsonArray ConfigStore::remove_favorite(const std::string& key) {
    std::lock_guard lock(mutex_);
    if (key.empty()) {
        return favorites_;
    }
    auto it = std::remove_if(favorites_.begin(), favorites_.end(), [&](const JsonValue& existing) {
        return favorite_item_key(existing) == key;
    });
    if (it != favorites_.end()) {
        favorites_.erase(it, favorites_.end());
        save_favorites_locked();
    }
    return favorites_;
}

bool ConfigStore::save_config_locked() const {
    return write_text_file_atomic(paths_.config_file, config_.to_json().dump(true));
}

bool ConfigStore::save_playlists_locked() const {
    JsonArray arr;
    arr.reserve(playlists_.size());
    for (const auto& pl : playlists_) {
        arr.push_back(pl.to_json());
    }
    JsonObject root;
    root["schema_version"] = kCurrentDataSchemaVersion;
    root["version"] = 1;
    root["playlists"] = JsonValue(std::move(arr));
    return write_text_file_atomic(paths_.playlists_file, JsonValue(std::move(root)).dump(true));
}

JsonValue ConfigStore::get_pulse() const {
    std::lock_guard lock(mutex_);
    return pulse_data_;
}

bool ConfigStore::save_pulse(const JsonValue& payload) {
    if (!payload.is_object()) {
        return false;
    }
    std::lock_guard lock(mutex_);
    pulse_data_ = payload;
    return save_pulse_locked();
}

bool ConfigStore::save_favorites_locked() const {
    JsonObject root;
    root["schema_version"] = kCurrentDataSchemaVersion;
    root["version"] = 1;
    root["favorites"] = JsonValue(favorites_);
    return write_text_file_atomic(paths_.favorites_file, JsonValue(std::move(root)).dump(true));
}

bool ConfigStore::save_pulse_locked() const {
    return write_text_file_atomic(paths_.pulse_file, pulse_data_.dump(false));
}

JsonValue ConfigStore::export_bundle(const JsonValue& ui_prefs) const {
    std::lock_guard lock(mutex_);
    JsonObject root;
    root["format"] = "aether-backup";
    root["schema_version"] = kCurrentDataSchemaVersion;
    root["app_version"] = std::string(kAppVersion);
    root["exported_at"] = utc_now_iso();
    root["config"] = config_.to_json();

    JsonArray pl_arr;
    pl_arr.reserve(playlists_.size());
    for (const auto& pl : playlists_) {
        pl_arr.push_back(pl.to_json());
    }
    root["playlists"] = JsonValue(std::move(pl_arr));
    root["favorites"] = JsonValue(favorites_);
    root["uiPrefs"] = ui_prefs.is_object() ? ui_prefs : JsonValue(JsonObject{});
    return JsonValue(std::move(root));
}

bool ConfigStore::export_bundle_to_file(const std::filesystem::path& target_path,
                                        const JsonValue& ui_prefs,
                                        std::string& error_out) const {
    JsonValue bundle = export_bundle(ui_prefs);
    if (!write_text_file_atomic(target_path, bundle.dump(true))) {
        error_out = "No se pudo escribir el archivo de copia de seguridad.";
        return false;
    }
    return true;
}

DataImportResult ConfigStore::import_bundle_from_file(const std::filesystem::path& source_path, bool merge_mode) {
    DataImportResult result;

    auto raw = read_text_file(source_path);
    if (!raw || raw->empty()) {
        result.error = "No se pudo leer el archivo seleccionado.";
        return result;
    }

    auto parsed = JsonValue::parse(*raw);
    if (!parsed || !parsed->is_object()) {
        result.error = "El archivo no contiene un JSON válido de Aether.";
        return result;
    }

    const auto* fmt = parsed->get("format");
    const bool has_format_tag = fmt && fmt->is_string() && fmt->as_string() == "aether-backup";
    const auto* cfg_v = parsed->get("config");
    const auto* pls_v = parsed->get("playlists");
    const auto* favs_v = parsed->get("favorites");
    if (!has_format_tag && !cfg_v && !pls_v && !favs_v) {
        result.error = "El archivo no corresponde a una copia de seguridad de Aether.";
        return result;
    }

    int incoming_schema = kCurrentDataSchemaVersion;
    if (const auto* sv = parsed->get("schema_version"); sv && sv->is_number()) {
        incoming_schema = static_cast<int>(sv->as_int(0));
        if (incoming_schema < 1 || incoming_schema > kCurrentDataSchemaVersion) {
            result.error = "Versión de esquema no compatible (" + std::to_string(incoming_schema) + ").";
            return result;
        }
    }

    std::lock_guard lock(mutex_);
    paths_.ensure_user_dirs();

    // Create automatic safety backup before modifying any persisted data
    const std::filesystem::path backups_dir = paths_.appdata_dir / L"backups";
    std::error_code ec;
    std::filesystem::create_directories(backups_dir, ec);
    const std::filesystem::path backup_file = backups_dir / utf8_to_wide("pre-import-" + utc_now_compact() + ".json");

    JsonObject pre_backup;
    pre_backup["format"] = "aether-backup";
    pre_backup["schema_version"] = kCurrentDataSchemaVersion;
    pre_backup["app_version"] = std::string(kAppVersion);
    pre_backup["exported_at"] = utc_now_iso();
    pre_backup["config"] = config_.to_json();
    JsonArray pre_pls;
    for (const auto& pl : playlists_) {
        pre_pls.push_back(pl.to_json());
    }
    pre_backup["playlists"] = JsonValue(std::move(pre_pls));
    pre_backup["favorites"] = JsonValue(favorites_);
    if (!write_text_file_atomic(backup_file, JsonValue(std::move(pre_backup)).dump(true))) {
        result.error = "No se pudo crear el respaldo automático previo a la importación.";
        return result;
    }
    result.backup_path = path_to_utf8(backup_file);

    // Snapshot current state for rollback if saving fails
    const AppConfig prev_config = config_;
    const std::vector<Playlist> prev_playlists = playlists_;
    const JsonArray prev_favorites = favorites_;

    // Apply config
    if (cfg_v && cfg_v->is_object()) {
        AppConfig incoming_cfg = AppConfig::from_json(*cfg_v, prev_config);
        incoming_cfg.schema_version = kCurrentDataSchemaVersion;

        // Protect local musicFolder if imported folder does not exist on this PC
        std::error_code folder_ec;
        if (incoming_cfg.music_folder.empty() ||
            !std::filesystem::exists(path_from_utf8(incoming_cfg.music_folder), folder_ec) ||
            !std::filesystem::is_directory(path_from_utf8(incoming_cfg.music_folder), folder_ec)) {
            incoming_cfg.music_folder = prev_config.music_folder;
        }

        if (merge_mode) {
            // Merge followed artists (preserve existing order, append new unique ones)
            JsonArray merged_followed = prev_config.followed_artists;
            for (const auto& item : incoming_cfg.followed_artists) {
                merged_followed.push_back(item);
            }
            incoming_cfg.followed_artists = normalize_followed_artists(merged_followed);

            // Merge recent artists
            JsonArray merged_recent;
            for (const auto& a : prev_config.recent_artists) merged_recent.emplace_back(a);
            for (const auto& a : incoming_cfg.recent_artists) merged_recent.emplace_back(a);
            incoming_cfg.recent_artists = normalize_recent_artists(merged_recent);

            // Merge dismissed lists
            JsonArray merged_da;
            for (const auto& a : prev_config.dismissed_artists) merged_da.emplace_back(a);
            for (const auto& a : incoming_cfg.dismissed_artists) merged_da.emplace_back(a);
            incoming_cfg.dismissed_artists = normalize_string_set(merged_da, 128);

            JsonArray merged_dc;
            for (const auto& c : prev_config.dismissed_cards) merged_dc.emplace_back(c);
            for (const auto& c : incoming_cfg.dismissed_cards) merged_dc.emplace_back(c);
            incoming_cfg.dismissed_cards = normalize_string_set(merged_dc, 128);
        }

        result.artists_imported = static_cast<int>(incoming_cfg.followed_artists.size());
        config_ = std::move(incoming_cfg);
    }

    // Apply playlists
    if (pls_v && pls_v->is_array()) {
        std::vector<Playlist> incoming_pls;
        for (const auto& entry : *pls_v->as_array()) {
            if (auto pl = Playlist::from_json(entry)) {
                incoming_pls.push_back(std::move(*pl));
            }
        }
        if (merge_mode) {
            for (auto& pl : incoming_pls) {
                auto it = std::find_if(playlists_.begin(), playlists_.end(), [&](const Playlist& existing) {
                    return existing.id == pl.id;
                });
                if (it != playlists_.end()) {
                    *it = pl;
                } else {
                    playlists_.push_back(pl);
                }
                result.playlists_imported += 1;
            }
        } else {
            playlists_ = std::move(incoming_pls);
            result.playlists_imported = static_cast<int>(playlists_.size());
        }
    }

    // Apply favorites
    if (favs_v && favs_v->is_array()) {
        JsonArray incoming_favs;
        for (const auto& entry : *favs_v->as_array()) {
            if (entry.is_object() && !favorite_item_key(entry).empty()) {
                incoming_favs.push_back(entry);
            }
        }
        if (merge_mode) {
            for (const auto& entry : incoming_favs) {
                const std::string key = favorite_item_key(entry);
                auto it = std::find_if(favorites_.begin(), favorites_.end(), [&](const JsonValue& ex) {
                    return favorite_item_key(ex) == key;
                });
                if (it == favorites_.end()) {
                    favorites_.push_back(entry);
                    result.favorites_imported += 1;
                }
            }
        } else {
            favorites_ = std::move(incoming_favs);
            result.favorites_imported = static_cast<int>(favorites_.size());
        }
    }

    if (const auto* up = parsed->get("uiPrefs"); up && up->is_object()) {
        result.ui_prefs = *up;
    }

    if (!save_config_locked() || !save_playlists_locked() || !save_favorites_locked()) {
        config_ = prev_config;
        playlists_ = prev_playlists;
        favorites_ = prev_favorites;
        save_config_locked();
        save_playlists_locked();
        save_favorites_locked();
        result.error = "Error al guardar los datos importados; se restauró el estado anterior.";
        return result;
    }

    result.ok = true;
    return result;
}

}  // namespace aether
