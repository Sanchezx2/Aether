#include "aether/library_scanner.hpp"
#include "aether/utf8_util.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cstring>
#include <fstream>

namespace aether {

namespace {

std::string trim_copy(std::string_view sv) {
    size_t start = 0;
    while (start < sv.size() && (sv[start] == ' ' || sv[start] == '\t' || sv[start] == '\r' ||
                                  sv[start] == '\n' || sv[start] == '\0')) {
        ++start;
    }
    size_t end = sv.size();
    while (end > start && (sv[end - 1] == ' ' || sv[end - 1] == '\t' || sv[end - 1] == '\r' ||
                           sv[end - 1] == '\n' || sv[end - 1] == '\0')) {
        --end;
    }
    return std::string(sv.substr(start, end - start));
}

uint64_t fnv1a_64(std::string_view data) {
    uint64_t hash = 14695981039346656037ULL;
    for (unsigned char c : data) {
        hash ^= c;
        hash *= 1099511628211ULL;
    }
    return hash;
}

std::string to_hex64(uint64_t value) {
    static constexpr std::array<char, 16> kHex{
        '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f'};
    std::string out(16, '0');
    for (int i = 15; i >= 0; --i) {
        out[static_cast<size_t>(i)] = kHex[value & 0x0F];
        value >>= 4;
    }
    return out;
}

std::string compute_track_id(const std::filesystem::path& p) {
    std::string normalized = ascii_lower(path_to_utf8(p));
    std::replace(normalized.begin(), normalized.end(), '\\', '/');
    return "trk-" + to_hex64(fnv1a_64(normalized));
}

bool is_supported_audio_ext(const std::string& ext_lower) {
    return ext_lower == ".mp3" || ext_lower == ".m4a" || ext_lower == ".flac" || ext_lower == ".ogg";
}

uint32_t read_be32(const uint8_t* p) {
    return (static_cast<uint32_t>(p[0]) << 24) |
           (static_cast<uint32_t>(p[1]) << 16) |
           (static_cast<uint32_t>(p[2]) << 8) |
           static_cast<uint32_t>(p[3]);
}

uint32_t read_le32(const uint8_t* p) {
    return static_cast<uint32_t>(p[0]) |
           (static_cast<uint32_t>(p[1]) << 8) |
           (static_cast<uint32_t>(p[2]) << 16) |
           (static_cast<uint32_t>(p[3]) << 24);
}

uint32_t read_be24(const uint8_t* p) {
    return (static_cast<uint32_t>(p[0]) << 16) |
           (static_cast<uint32_t>(p[1]) << 8) |
           static_cast<uint32_t>(p[2]);
}

uint32_t read_syncsafe32(const uint8_t* p) {
    return ((static_cast<uint32_t>(p[0]) & 0x7F) << 21) |
           ((static_cast<uint32_t>(p[1]) & 0x7F) << 14) |
           ((static_cast<uint32_t>(p[2]) & 0x7F) << 7) |
           (static_cast<uint32_t>(p[3]) & 0x7F);
}

std::string latin1_to_utf8(const uint8_t* data, size_t len) {
    std::string out;
    out.reserve(len);
    for (size_t i = 0; i < len; ++i) {
        uint8_t c = data[i];
        if (c == 0) break;
        if (c < 0x80) {
            out.push_back(static_cast<char>(c));
        } else {
            out.push_back(static_cast<char>(0xC0 | (c >> 6)));
            out.push_back(static_cast<char>(0x80 | (c & 0x3F)));
        }
    }
    return trim_copy(out);
}

std::string utf16_to_utf8(const uint8_t* data, size_t len, bool big_endian_default) {
    if (len < 2) {
        return {};
    }
    size_t offset = 0;
    bool big_endian = big_endian_default;
    if (data[0] == 0xFF && data[1] == 0xFE) {
        big_endian = false;
        offset = 2;
    } else if (data[0] == 0xFE && data[1] == 0xFF) {
        big_endian = true;
        offset = 2;
    }

    std::wstring wide;
    wide.reserve((len - offset) / 2);
    for (size_t i = offset; i + 1 < len; i += 2) {
        uint16_t ch = big_endian
                          ? static_cast<uint16_t>((data[i] << 8) | data[i + 1])
                          : static_cast<uint16_t>(data[i] | (data[i + 1] << 8));
        if (ch == 0) {
            break;
        }
        wide.push_back(static_cast<wchar_t>(ch));
    }
    return trim_copy(wide_to_utf8(wide));
}

std::string decode_id3_text(const uint8_t* data, size_t len) {
    if (len <= 1) {
        return {};
    }
    const uint8_t encoding = data[0];
    const uint8_t* payload = data + 1;
    const size_t plen = len - 1;
    switch (encoding) {
        case 0:
            return latin1_to_utf8(payload, plen);
        case 1:
            return utf16_to_utf8(payload, plen, false);
        case 2:
            return utf16_to_utf8(payload, plen, true);
        case 3:
            return trim_copy(std::string_view(reinterpret_cast<const char*>(payload), plen));
        default:
            return latin1_to_utf8(payload, plen);
    }
}

void parse_mp3_tags(std::ifstream& in, uint64_t file_size, TrackMetadata& meta) {
    std::array<uint8_t, 10> hdr{};
    in.seekg(0, std::ios::beg);
    if (in.read(reinterpret_cast<char*>(hdr.data()), 10) &&
        hdr[0] == 'I' && hdr[1] == 'D' && hdr[2] == '3') {
        const uint8_t major = hdr[3];
        const uint32_t tag_size = read_syncsafe32(hdr.data() + 6);
        const size_t read_limit = std::min<size_t>(tag_size, 512 * 1024);
        std::vector<uint8_t> buf(read_limit);
        if (in.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(read_limit))) {
            size_t pos = 0;
            if ((hdr[5] & 0x40) != 0 && major >= 3 && read_limit >= 4) {
                uint32_t ext_size = (major == 4) ? read_syncsafe32(buf.data()) : read_be32(buf.data());
                pos = (major == 4) ? ext_size : (4 + ext_size);
            }
            while (pos + 10 <= read_limit) {
                if (buf[pos] == 0) {
                    break;
                }
                std::string frame_id(reinterpret_cast<const char*>(buf.data() + pos), 4);
                uint32_t frame_size = (major == 4) ? read_syncsafe32(buf.data() + pos + 4)
                                                   : read_be32(buf.data() + pos + 4);
                pos += 10;
                if (frame_size == 0 || pos + frame_size > read_limit) {
                    break;
                }
                if (frame_id == "TIT2" && meta.title.empty()) {
                    meta.title = decode_id3_text(buf.data() + pos, frame_size);
                } else if (frame_id == "TPE1" && meta.artist.empty()) {
                    meta.artist = decode_id3_text(buf.data() + pos, frame_size);
                } else if (frame_id == "TALB" && meta.album.empty()) {
                    meta.album = decode_id3_text(buf.data() + pos, frame_size);
                }
                pos += frame_size;
            }
        }
    }

    // Fallback to ID3v1 trailer (last 128 bytes)
    if ((meta.title.empty() || meta.artist.empty() || meta.album.empty()) && file_size >= 128) {
        in.clear();
        in.seekg(static_cast<std::streamoff>(file_size - 128), std::ios::beg);
        std::array<uint8_t, 128> tail{};
        if (in.read(reinterpret_cast<char*>(tail.data()), 128) &&
            tail[0] == 'T' && tail[1] == 'A' && tail[2] == 'G') {
            if (meta.title.empty()) meta.title = latin1_to_utf8(tail.data() + 3, 30);
            if (meta.artist.empty()) meta.artist = latin1_to_utf8(tail.data() + 33, 30);
            if (meta.album.empty()) meta.album = latin1_to_utf8(tail.data() + 63, 30);
        }
    }
}

void parse_vorbis_comment_block(const uint8_t* data, size_t len, TrackMetadata& meta) {
    if (len < 8) return;
    size_t pos = 0;
    uint32_t vendor_len = read_le32(data + pos);
    pos += 4;
    if (pos + vendor_len + 4 > len) return;
    pos += vendor_len;
    uint32_t count = read_le32(data + pos);
    pos += 4;
    for (uint32_t i = 0; i < count && i < 128; ++i) {
        if (pos + 4 > len) break;
        uint32_t item_len = read_le32(data + pos);
        pos += 4;
        if (pos + item_len > len) break;
        std::string_view comment(reinterpret_cast<const char*>(data + pos), item_len);
        pos += item_len;
        auto eq = comment.find('=');
        if (eq == std::string_view::npos) continue;
        std::string key = ascii_lower(comment.substr(0, eq));
        std::string val = trim_copy(comment.substr(eq + 1));
        if (val.empty()) continue;
        if (key == "title" && meta.title.empty()) meta.title = std::move(val);
        else if (key == "artist" && meta.artist.empty()) meta.artist = std::move(val);
        else if (key == "album" && meta.album.empty()) meta.album = std::move(val);
    }
}

void parse_flac_tags(std::ifstream& in, TrackMetadata& meta) {
    in.seekg(0, std::ios::beg);
    std::array<uint8_t, 4> magic{};
    if (!in.read(reinterpret_cast<char*>(magic.data()), 4) ||
        magic[0] != 'f' || magic[1] != 'L' || magic[2] != 'a' || magic[3] != 'C') {
        return;
    }

    for (int block_idx = 0; block_idx < 32; ++block_idx) {
        std::array<uint8_t, 4> bh{};
        if (!in.read(reinterpret_cast<char*>(bh.data()), 4)) break;
        bool is_last = (bh[0] & 0x80) != 0;
        uint8_t block_type = bh[0] & 0x7F;
        uint32_t block_len = read_be24(bh.data() + 1);

        if (block_len <= 256 * 1024 && (block_type == 0 || block_type == 4)) {
            std::vector<uint8_t> data(block_len);
            if (!in.read(reinterpret_cast<char*>(data.data()), static_cast<std::streamsize>(block_len))) break;
            if (block_type == 0 && data.size() >= 18) {
                uint32_t sample_rate = (static_cast<uint32_t>(data[10]) << 12) |
                                       (static_cast<uint32_t>(data[11]) << 4) |
                                       (static_cast<uint32_t>(data[12]) >> 4);
                uint64_t total_samples = (static_cast<uint64_t>(data[13] & 0x0F) << 32) |
                                         (static_cast<uint64_t>(data[14]) << 24) |
                                         (static_cast<uint64_t>(data[15]) << 16) |
                                         (static_cast<uint64_t>(data[16]) << 8) |
                                         static_cast<uint64_t>(data[17]);
                if (sample_rate > 0 && total_samples > 0) {
                    meta.duration_sec = static_cast<double>(total_samples) / static_cast<double>(sample_rate);
                }
            } else if (block_type == 4) {
                parse_vorbis_comment_block(data.data(), data.size(), meta);
            }
        } else {
            in.seekg(static_cast<std::streamoff>(block_len), std::ios::cur);
        }

        if (is_last) break;
    }
}

void parse_ogg_tags(std::ifstream& in, TrackMetadata& meta) {
    in.seekg(0, std::ios::beg);
    std::vector<uint8_t> buf(64 * 1024);
    in.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(buf.size()));
    const size_t read_bytes = static_cast<size_t>(in.gcount());
    if (read_bytes < 16) return;

    const std::string_view view(reinterpret_cast<const char*>(buf.data()), read_bytes);
    size_t start = std::string::npos;
    size_t vorbis_pos = view.find("\x03vorbis");
    if (vorbis_pos != std::string::npos) {
        start = vorbis_pos + 7;
    } else {
        size_t opus_pos = view.find("OpusTags");
        if (opus_pos != std::string::npos) {
            start = opus_pos + 8;
        }
    }
    if (start != std::string::npos && start < read_bytes) {
        parse_vorbis_comment_block(buf.data() + start, read_bytes - start, meta);
    }
}

void parse_m4a_tags(std::ifstream& in, TrackMetadata& meta) {
    in.seekg(0, std::ios::beg);
    std::vector<uint8_t> buf(128 * 1024);
    in.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(buf.size()));
    const size_t read_bytes = static_cast<size_t>(in.gcount());
    if (read_bytes < 32) return;

    auto extract_atom_text = [&](const char tag[4]) -> std::string {
        for (size_t i = 0; i + 24 < read_bytes; ++i) {
            if (std::memcmp(buf.data() + i, tag, 4) == 0 && i >= 4) {
                uint32_t atom_size = read_be32(buf.data() + i - 4);
                if (atom_size >= 24 && i - 4 + atom_size <= read_bytes) {
                    const size_t data_pos = i + 4;
                    if (data_pos + 16 <= read_bytes && std::memcmp(buf.data() + data_pos + 4, "data", 4) == 0) {
                        uint32_t data_size = read_be32(buf.data() + data_pos);
                        if (data_size > 16 && data_pos + data_size <= read_bytes) {
                            return trim_copy(std::string_view(
                                reinterpret_cast<const char*>(buf.data() + data_pos + 16),
                                data_size - 16));
                        }
                    }
                }
            }
        }
        return {};
    };

    const char nam_tag[4] = {'\xA9', 'n', 'a', 'm'};
    const char art_tag[4] = {'\xA9', 'A', 'R', 'T'};
    const char alb_tag[4] = {'\xA9', 'a', 'l', 'b'};

    if (meta.title.empty()) meta.title = extract_atom_text(nam_tag);
    if (meta.artist.empty()) meta.artist = extract_atom_text(art_tag);
    if (meta.album.empty()) meta.album = extract_atom_text(alb_tag);
}

void apply_filename_fallback(TrackMetadata& meta) {
    if (!meta.title.empty() && !meta.artist.empty()) {
        return;
    }
    std::string stem = path_to_utf8(meta.file_path.stem());
    auto sep = stem.find(" - ");
    if (sep != std::string::npos) {
        if (meta.artist.empty()) {
            meta.artist = trim_copy(std::string_view(stem).substr(0, sep));
        }
        if (meta.title.empty()) {
            meta.title = trim_copy(std::string_view(stem).substr(sep + 3));
        }
    } else if (meta.title.empty()) {
        meta.title = trim_copy(stem);
    }
    if (meta.artist.empty()) {
        meta.artist = "Artista desconocido";
    }
    if (meta.album.empty()) {
        meta.album = "Biblioteca local";
    }
}

TrackMetadata read_track_metadata(const std::filesystem::path& file_path, uint64_t size_bytes) {
    TrackMetadata meta;
    meta.file_path = file_path;
    meta.id = compute_track_id(file_path);
    meta.size_bytes = size_bytes;

    std::string ext = ascii_lower(path_to_utf8(file_path.extension()));
    meta.format = ext.size() > 1 ? ext.substr(1) : ext;

    std::ifstream in(file_path, std::ios::binary);
    if (in.is_open()) {
        if (ext == ".mp3") {
            parse_mp3_tags(in, size_bytes, meta);
        } else if (ext == ".flac") {
            parse_flac_tags(in, meta);
        } else if (ext == ".ogg") {
            parse_ogg_tags(in, meta);
        } else if (ext == ".m4a") {
            parse_m4a_tags(in, meta);
        }
    }

    apply_filename_fallback(meta);
    return meta;
}

}  // namespace

JsonValue TrackMetadata::to_json() const {
    JsonObject obj;
    obj["id"] = id;
    obj["title"] = title;
    obj["artist"] = artist;
    obj["album"] = album;
    obj["format"] = format;
    obj["durationSec"] = duration_sec;
    obj["sizeBytes"] = size_bytes;
    obj["fileName"] = path_to_utf8(file_path.filename());
    return JsonValue(std::move(obj));
}

std::vector<TrackMetadata> LibraryScanner::scan_folder(const std::string& folder_utf8) {
    std::vector<TrackMetadata> found;
    if (!folder_utf8.empty()) {
        const auto root = path_from_utf8(folder_utf8);
        std::error_code ec;
        if (std::filesystem::exists(root, ec) && std::filesystem::is_directory(root, ec)) {
            auto opts = std::filesystem::directory_options::skip_permission_denied;
            for (std::filesystem::recursive_directory_iterator it(root, opts, ec), end;
                 it != end && !ec;
                 it.increment(ec)) {
                if (!it->is_regular_file(ec)) {
                    continue;
                }
                const auto ext = ascii_lower(path_to_utf8(it->path().extension()));
                if (!is_supported_audio_ext(ext)) {
                    continue;
                }
                const uint64_t sz = it->file_size(ec);
                found.push_back(read_track_metadata(it->path(), ec ? 0 : sz));
            }
        }
    }

    std::sort(found.begin(), found.end(), [](const TrackMetadata& a, const TrackMetadata& b) {
        const std::string ka = ascii_lower(a.artist) + "|" + ascii_lower(a.title);
        const std::string kb = ascii_lower(b.artist) + "|" + ascii_lower(b.title);
        return ka < kb;
    });

    std::lock_guard lock(mutex_);
    last_folder_ = folder_utf8;
    tracks_ = found;
    index_by_id_.clear();
    for (size_t i = 0; i < tracks_.size(); ++i) {
        index_by_id_[tracks_[i].id] = i;
    }
    return tracks_;
}

std::vector<TrackMetadata> LibraryScanner::get_tracks() const {
    std::lock_guard lock(mutex_);
    return tracks_;
}

std::optional<TrackMetadata> LibraryScanner::find_track(const std::string& track_id) const {
    std::lock_guard lock(mutex_);
    auto it = index_by_id_.find(track_id);
    if (it == index_by_id_.end()) {
        return std::nullopt;
    }
    return tracks_[it->second];
}

std::string LibraryScanner::last_scanned_folder() const {
    std::lock_guard lock(mutex_);
    return last_folder_;
}

}  // namespace aether
