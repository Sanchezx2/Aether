#pragma once

#include "aether/json_util.hpp"

#include <cstdint>
#include <filesystem>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace aether {

struct TrackMetadata {
    std::string id;
    std::string title;
    std::string artist;
    std::string album;
    std::string format;
    double duration_sec = 0.0;
    uint64_t size_bytes = 0;
    std::filesystem::path file_path;

    JsonValue to_json() const;
};

class LibraryScanner {
public:
    std::vector<TrackMetadata> scan_folder(const std::string& folder_utf8);
    std::vector<TrackMetadata> get_tracks() const;
    std::optional<TrackMetadata> find_track(const std::string& track_id) const;
    std::string last_scanned_folder() const;

private:
    mutable std::mutex mutex_;
    std::string last_folder_;
    std::vector<TrackMetadata> tracks_;
    std::unordered_map<std::string, size_t> index_by_id_;
};

}  // namespace aether
