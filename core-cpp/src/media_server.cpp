#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <bcrypt.h>

#include "aether/media_server.hpp"
#include "aether/utf8_util.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cstdio>
#include <fstream>
#include <sstream>
#include <unordered_map>

namespace aether {

namespace {

bool send_all(SOCKET sock, const char* data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        int chunk = static_cast<int>(std::min<size_t>(len - sent, 64 * 1024));
        int rc = send(sock, data + sent, chunk, 0);
        if (rc <= 0) {
            return false;
        }
        sent += static_cast<size_t>(rc);
    }
    return true;
}

void send_simple_response(SOCKET sock,
                          int status_code,
                          std::string_view reason,
                          std::string_view content_type,
                          std::string_view body,
                          bool head_only = false) {
    std::ostringstream hdr;
    hdr << "HTTP/1.1 " << status_code << " " << reason << "\r\n"
        << "Content-Type: " << content_type << "\r\n"
        << "Content-Length: " << body.size() << "\r\n"
        << "Cache-Control: no-store\r\n"
        << "Connection: close\r\n\r\n";
    const std::string header_str = hdr.str();
    if (!send_all(sock, header_str.data(), header_str.size())) {
        return;
    }
    if (!head_only && !body.empty()) {
        send_all(sock, body.data(), body.size());
    }
}

std::string mime_for_extension(const std::string& ext_lower) {
    if (ext_lower == ".html" || ext_lower == ".htm") return "text/html; charset=utf-8";
    if (ext_lower == ".css") return "text/css; charset=utf-8";
    if (ext_lower == ".js" || ext_lower == ".mjs") return "application/javascript; charset=utf-8";
    if (ext_lower == ".json") return "application/json; charset=utf-8";
    if (ext_lower == ".svg") return "image/svg+xml";
    if (ext_lower == ".png") return "image/png";
    if (ext_lower == ".gif") return "image/gif";
    if (ext_lower == ".webp") return "image/webp";
    if (ext_lower == ".jpg" || ext_lower == ".jpeg") return "image/jpeg";
    if (ext_lower == ".ico") return "image/x-icon";
    if (ext_lower == ".mp4") return "video/mp4";
    if (ext_lower == ".webm") return "video/webm";
    if (ext_lower == ".mp3") return "audio/mpeg";
    if (ext_lower == ".m4a") return "audio/mp4";
    if (ext_lower == ".flac") return "audio/flac";
    if (ext_lower == ".ogg") return "audio/ogg";
    return "application/octet-stream";
}

std::string query_param(std::string_view query, std::string_view key) {
    size_t pos = 0;
    while (pos < query.size()) {
        size_t amp = query.find('&', pos);
        std::string_view pair = (amp == std::string_view::npos)
                                    ? query.substr(pos)
                                    : query.substr(pos, amp - pos);
        size_t eq = pair.find('=');
        if (eq != std::string_view::npos && pair.substr(0, eq) == key) {
            return std::string(pair.substr(eq + 1));
        }
        if (amp == std::string_view::npos) break;
        pos = amp + 1;
    }
    return {};
}

int hex_digit_val(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
    if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
    return -1;
}

std::string url_decode(std::string_view encoded) {
    std::string out;
    out.reserve(encoded.size());
    for (size_t i = 0; i < encoded.size(); ++i) {
        if (encoded[i] == '%' && i + 2 < encoded.size()) {
            int hi = hex_digit_val(encoded[i + 1]);
            int lo = hex_digit_val(encoded[i + 2]);
            if (hi >= 0 && lo >= 0) {
                out.push_back(static_cast<char>((hi << 4) | lo));
                i += 2;
                continue;
            }
        } else if (encoded[i] == '+') {
            out.push_back(' ');
            continue;
        }
        out.push_back(encoded[i]);
    }
    return out;
}

std::string sha256_hex(std::string_view input) {
    BCRYPT_ALG_HANDLE alg = nullptr;
    if (BCryptOpenAlgorithmProvider(&alg, BCRYPT_SHA256_ALGORITHM, nullptr, 0) != 0) {
        return {};
    }
    DWORD obj_len = 0;
    DWORD cb_data = 0;
    if (BCryptGetProperty(alg, BCRYPT_OBJECT_LENGTH, reinterpret_cast<PUCHAR>(&obj_len), sizeof(obj_len), &cb_data, 0) != 0) {
        BCryptCloseAlgorithmProvider(alg, 0);
        return {};
    }
    std::vector<UCHAR> obj_buf(obj_len);
    BCRYPT_HASH_HANDLE hash = nullptr;
    if (BCryptCreateHash(alg, &hash, obj_buf.data(), obj_len, nullptr, 0, 0) != 0) {
        BCryptCloseAlgorithmProvider(alg, 0);
        return {};
    }
    std::array<UCHAR, 32> digest{};
    bool ok = (BCryptHashData(hash, reinterpret_cast<PUCHAR>(const_cast<char*>(input.data())), static_cast<ULONG>(input.size()), 0) == 0) &&
              (BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) == 0);
    BCryptDestroyHash(hash);
    BCryptCloseAlgorithmProvider(alg, 0);
    if (!ok) {
        return {};
    }
    static constexpr char kHex[] = "0123456789abcdef";
    std::string out;
    out.reserve(64);
    for (UCHAR b : digest) {
        out.push_back(kHex[(b >> 4) & 0x0F]);
        out.push_back(kHex[b & 0x0F]);
    }
    return out;
}

bool try_serve_disk_thumb(SOCKET client,
                          const std::filesystem::path& cache_dir,
                          const std::string& decoded_url) {
    if (cache_dir.empty() || decoded_url.empty()) {
        return false;
    }
    const std::string digest = sha256_hex(decoded_url);
    if (digest.size() != 64) {
        return false;
    }
    const std::filesystem::path bin_path = cache_dir / (digest + ".bin");
    const std::filesystem::path ct_path = cache_dir / (digest + ".ct");

    std::error_code ec;
    if (!std::filesystem::exists(bin_path, ec) || !std::filesystem::is_regular_file(bin_path, ec)) {
        return false;
    }
    const uint64_t fsize = std::filesystem::file_size(bin_path, ec);
    if (ec || fsize == 0 || fsize > 5 * 1024 * 1024) {
        return false;
    }

    std::ifstream bin(bin_path, std::ios::binary);
    if (!bin.is_open()) {
        return false;
    }
    std::string data(static_cast<size_t>(fsize), '\0');
    bin.read(data.data(), static_cast<std::streamsize>(fsize));
    if (static_cast<uint64_t>(bin.gcount()) != fsize) {
        return false;
    }

    std::string ctype = "image/jpeg";
    if (std::ifstream ct(ct_path, std::ios::binary); ct.is_open()) {
        std::string line;
        if (std::getline(ct, line)) {
            while (!line.empty() && (line.back() == '\r' || line.back() == '\n' || line.back() == ' ')) {
                line.pop_back();
            }
            if (!line.empty()) {
                ctype = std::move(line);
            }
        }
    }

    std::ostringstream hdr;
    hdr << "HTTP/1.1 200 OK\r\n"
        << "Content-Type: " << ctype << "\r\n"
        << "Content-Length: " << data.size() << "\r\n"
        << "Cache-Control: public, max-age=86400\r\n"
        << "X-Aether-Cache: disk\r\n"
        << "Connection: close\r\n\r\n";
    const std::string hdr_str = hdr.str();
    if (send_all(client, hdr_str.data(), hdr_str.size())) {
        send_all(client, data.data(), data.size());
    }
    return true;
}

bool constant_time_equal(std::string_view a, std::string_view b) {
    if (a.size() != b.size()) return false;
    unsigned char diff = 0;
    for (size_t i = 0; i < a.size(); ++i) {
        diff |= static_cast<unsigned char>(a[i] ^ b[i]);
    }
    return diff == 0;
}

bool parse_byte_range(std::string_view range_header, uint64_t total_size, uint64_t& start, uint64_t& end) {
    std::string lower = ascii_lower(range_header);
    auto pos = lower.find("bytes=");
    if (pos == std::string::npos || total_size == 0) {
        return false;
    }
    std::string_view spec = std::string_view(lower).substr(pos + 6);
    auto comma = spec.find(',');
    if (comma != std::string_view::npos) {
        spec = spec.substr(0, comma);
    }
    auto dash = spec.find('-');
    if (dash == std::string::npos) {
        return false;
    }
    std::string_view left = spec.substr(0, dash);
    std::string_view right = spec.substr(dash + 1);

    auto parse_u64 = [](std::string_view s, uint64_t& out) -> bool {
        if (s.empty()) return false;
        uint64_t v = 0;
        for (char c : s) {
            if (c < '0' || c > '9') return false;
            v = v * 10 + static_cast<uint64_t>(c - '0');
        }
        out = v;
        return true;
    };

    if (left.empty()) {
        uint64_t suffix = 0;
        if (!parse_u64(right, suffix) || suffix == 0) return false;
        start = (suffix >= total_size) ? 0 : (total_size - suffix);
        end = total_size - 1;
        return true;
    }

    if (!parse_u64(left, start) || start >= total_size) {
        return false;
    }
    if (right.empty()) {
        end = total_size - 1;
        return true;
    }
    if (!parse_u64(right, end) || end < start) {
        return false;
    }
    if (end >= total_size) {
        end = total_size - 1;
    }
    return true;
}

bool is_path_inside_dir(const std::filesystem::path& candidate, const std::filesystem::path& base_dir) {
    std::error_code ec;
    auto can_base = std::filesystem::weakly_canonical(base_dir, ec);
    if (ec) return false;
    auto can_cand = std::filesystem::weakly_canonical(candidate, ec);
    if (ec) return false;

    std::string base_str = ascii_lower(path_to_utf8(can_base));
    std::string cand_str = ascii_lower(path_to_utf8(can_cand));
    if (!base_str.empty() && base_str.back() != '\\' && base_str.back() != '/') {
        base_str.push_back('\\');
    }
    std::replace(base_str.begin(), base_str.end(), '/', '\\');
    std::replace(cand_str.begin(), cand_str.end(), '/', '\\');
    return cand_str.rfind(base_str, 0) == 0;
}

bool is_valid_video_id(std::string_view id) {
    if (id.size() < 6 || id.size() > 20) return false;
    for (char c : id) {
        bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                  (c >= '0' && c <= '9') || c == '_' || c == '-';
        if (!ok) return false;
    }
    return true;
}

void relay_from_engine(SOCKET client,
                       uint16_t engine_port,
                       const std::string& engine_token,
                       const std::string& method,
                       const std::string& engine_path,
                       const std::string& range_header) {
    if (engine_port == 0) {
        send_simple_response(client, 503, "Service Unavailable", "text/plain", "Python engine unavailable");
        return;
    }

    SOCKET upstream = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (upstream == INVALID_SOCKET) {
        send_simple_response(client, 502, "Bad Gateway", "text/plain", "Upstream socket error");
        return;
    }

    DWORD tv = 25000;
    setsockopt(upstream, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));
    setsockopt(upstream, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&tv), sizeof(tv));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(engine_port);

    if (connect(upstream, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
        closesocket(upstream);
        send_simple_response(client, 502, "Bad Gateway", "text/plain", "Cannot connect to Python engine");
        return;
    }

    std::ostringstream req;
    req << method << " " << engine_path << " HTTP/1.1\r\n"
        << "Host: 127.0.0.1:" << engine_port << "\r\n"
        << "X-Aether-Token: " << engine_token << "\r\n";
    if (!range_header.empty()) {
        req << "Range: " << range_header << "\r\n";
    }
    req << "Connection: close\r\n\r\n";

    const std::string req_str = req.str();
    if (!send_all(upstream, req_str.data(), req_str.size())) {
        closesocket(upstream);
        send_simple_response(client, 502, "Bad Gateway", "text/plain", "Upstream write failed");
        return;
    }

    std::vector<char> io_buf(64 * 1024);
    int n = 0;
    while ((n = recv(upstream, io_buf.data(), static_cast<int>(io_buf.size()), 0)) > 0) {
        if (!send_all(client, io_buf.data(), static_cast<size_t>(n))) {
            break;
        }
    }
    closesocket(upstream);
}

}  // namespace

LocalMediaServer::LocalMediaServer(std::filesystem::path ui_dir,
                                   std::filesystem::path thumb_cache_dir,
                                   LibraryScanner& library,
                                   EngineManager& engine,
                                   std::string session_token,
                                   RpcHandler rpc_handler)
    : ui_dir_(std::move(ui_dir)),
      thumb_cache_dir_(std::move(thumb_cache_dir)),
      library_(library),
      engine_(engine),
      session_token_(std::move(session_token)),
      rpc_handler_(std::move(rpc_handler)) {}

LocalMediaServer::~LocalMediaServer() {
    stop();
}

std::string LocalMediaServer::base_url() const {
    return "http://127.0.0.1:" + std::to_string(port_.load());
}

bool LocalMediaServer::start() {
    if (running_.load()) {
        return true;
    }
    WSADATA wsa{};
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        return false;
    }

    SOCKET sock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (sock == INVALID_SOCKET) {
        WSACleanup();
        return false;
    }

    int opt = 1;
    setsockopt(sock, SOL_SOCKET, SO_REUSEADDR, reinterpret_cast<const char*>(&opt), sizeof(opt));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = 0;

    if (bind(sock, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) == SOCKET_ERROR) {
        closesocket(sock);
        WSACleanup();
        return false;
    }

    sockaddr_in bound{};
    int bound_len = sizeof(bound);
    if (getsockname(sock, reinterpret_cast<sockaddr*>(&bound), &bound_len) == SOCKET_ERROR) {
        closesocket(sock);
        WSACleanup();
        return false;
    }

    if (listen(sock, SOMAXCONN) == SOCKET_ERROR) {
        closesocket(sock);
        WSACleanup();
        return false;
    }

    listen_socket_ = static_cast<uintptr_t>(sock);
    port_.store(ntohs(bound.sin_port));
    running_.store(true);
    accept_thread_ = std::thread(&LocalMediaServer::accept_loop, this);
    return true;
}

void LocalMediaServer::stop() {
    bool expected = true;
    if (!running_.compare_exchange_strong(expected, false)) {
        return;
    }

    if (listen_socket_ != ~uintptr_t{0}) {
        closesocket(static_cast<SOCKET>(listen_socket_));
        listen_socket_ = ~uintptr_t{0};
    }

    if (accept_thread_.joinable()) {
        accept_thread_.join();
    }
    WSACleanup();
}

void LocalMediaServer::accept_loop() {
    while (running_.load()) {
        SOCKET listener = static_cast<SOCKET>(listen_socket_);
        if (listener == INVALID_SOCKET) {
            break;
        }
        SOCKET client = accept(listener, nullptr, nullptr);
        if (client == INVALID_SOCKET) {
            if (!running_.load()) break;
            continue;
        }
        std::thread(&LocalMediaServer::handle_client, this, static_cast<uintptr_t>(client)).detach();
    }
}

void LocalMediaServer::handle_client(uintptr_t client_socket_raw) {
    SOCKET client = static_cast<SOCKET>(client_socket_raw);
    DWORD timeout_ms = 15000;
    setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeout_ms), sizeof(timeout_ms));

    std::string request_buf;
    request_buf.reserve(4096);
    std::array<char, 4096> chunk{};
    size_t header_end = std::string::npos;

    while (request_buf.size() < 64 * 1024) {
        int n = recv(client, chunk.data(), static_cast<int>(chunk.size()), 0);
        if (n <= 0) {
            closesocket(client);
            return;
        }
        request_buf.append(chunk.data(), static_cast<size_t>(n));
        header_end = request_buf.find("\r\n\r\n");
        if (header_end != std::string::npos) {
            break;
        }
    }

    if (header_end == std::string::npos) {
        send_simple_response(client, 400, "Bad Request", "text/plain", "Malformed HTTP request");
        closesocket(client);
        return;
    }

    std::string_view headers_part(request_buf.data(), header_end);
    size_t first_crlf = headers_part.find("\r\n");
    std::string_view request_line = (first_crlf == std::string_view::npos)
                                        ? headers_part
                                        : headers_part.substr(0, first_crlf);

    size_t sp1 = request_line.find(' ');
    size_t sp2 = (sp1 == std::string_view::npos) ? std::string_view::npos : request_line.find(' ', sp1 + 1);
    if (sp1 == std::string_view::npos || sp2 == std::string_view::npos) {
        send_simple_response(client, 400, "Bad Request", "text/plain", "Invalid request line");
        closesocket(client);
        return;
    }

    std::string method(request_line.substr(0, sp1));
    std::string raw_target(request_line.substr(sp1 + 1, sp2 - sp1 - 1));
    bool head_only = (method == "HEAD");

    std::unordered_map<std::string, std::string> headers;
    size_t line_pos = (first_crlf == std::string_view::npos) ? headers_part.size() : first_crlf + 2;
    while (line_pos < headers_part.size()) {
        size_t next_crlf = headers_part.find("\r\n", line_pos);
        std::string_view line = (next_crlf == std::string_view::npos)
                                    ? headers_part.substr(line_pos)
                                    : headers_part.substr(line_pos, next_crlf - line_pos);
        size_t colon = line.find(':');
        if (colon != std::string_view::npos) {
            std::string key = ascii_lower(line.substr(0, colon));
            std::string_view val = line.substr(colon + 1);
            while (!val.empty() && (val.front() == ' ' || val.front() == '\t')) val.remove_prefix(1);
            headers[std::move(key)] = std::string(val);
        }
        if (next_crlf == std::string_view::npos) break;
        line_pos = next_crlf + 2;
    }

    // Read body if Content-Length is present
    std::string body = request_buf.substr(header_end + 4);
    size_t content_length = 0;
    if (auto it = headers.find("content-length"); it != headers.end()) {
        content_length = static_cast<size_t>(std::strtoull(it->second.c_str(), nullptr, 10));
        content_length = std::min<size_t>(content_length, 1024 * 1024);
    }
    while (body.size() < content_length) {
        int n = recv(client, chunk.data(), static_cast<int>(chunk.size()), 0);
        if (n <= 0) break;
        body.append(chunk.data(), static_cast<size_t>(n));
    }
    if (body.size() > content_length) {
        body.resize(content_length);
    }

    size_t qmark = raw_target.find('?');
    std::string req_path = (qmark == std::string::npos) ? raw_target : raw_target.substr(0, qmark);
    std::string req_query = (qmark == std::string::npos) ? "" : raw_target.substr(qmark + 1);

    // 1. Health endpoint
    if (method == "GET" && req_path == "/api/health") {
        JsonObject payload;
        payload["ok"] = true;
        payload["service"] = "aether-core";
        payload["port"] = static_cast<int>(port_.load());
        send_simple_response(client, 200, "OK", "application/json; charset=utf-8",
                             JsonValue(std::move(payload)).dump());
        closesocket(client);
        return;
    }

    // 2. JSON RPC HTTP fallback (authenticated by X-Aether-Token or ?token=)
    if (method == "POST" && req_path == "/api/rpc") {
        std::string provided = headers.count("x-aether-token") ? headers["x-aether-token"]
                                                               : query_param(req_query, "token");
        if (!constant_time_equal(provided, session_token_)) {
            send_simple_response(client, 401, "Unauthorized", "application/json; charset=utf-8",
                                 R"({"ok":false,"error":{"code":"unauthorized","message":"Invalid token"}})");
            closesocket(client);
            return;
        }
        auto parsed = JsonValue::parse(body);
        if (!parsed || !parsed->is_object()) {
            send_simple_response(client, 400, "Bad Request", "application/json; charset=utf-8",
                                 R"({"ok":false,"error":{"code":"bad_json","message":"Invalid JSON"}})");
            closesocket(client);
            return;
        }
        std::string rpc_method;
        if (const auto* m = parsed->get("method"); m && m->is_string()) {
            rpc_method = m->as_string();
        }
        JsonObject params;
        if (const auto* p = parsed->get("params"); p && p->is_object()) {
            params = *p->as_object();
        }
        JsonValue resp = rpc_handler_ ? rpc_handler_(rpc_method, params)
                                      : JsonValue(JsonObject{{"ok", false}});
        send_simple_response(client, 200, "OK", "application/json; charset=utf-8", resp.dump());
        closesocket(client);
        return;
    }

    // 2.5 Remote audio stream & thumbnail proxies (authenticated by session token)
    constexpr std::string_view kRemoteStreamPrefix = "/media/remote/stream/";
    if ((method == "GET" || method == "HEAD") && req_path.rfind(kRemoteStreamPrefix, 0) == 0) {
        std::string provided = headers.count("x-aether-token") ? headers["x-aether-token"]
                                                               : query_param(req_query, "token");
        if (!constant_time_equal(provided, session_token_)) {
            send_simple_response(client, 401, "Unauthorized", "text/plain", "Invalid session token", head_only);
            closesocket(client);
            return;
        }
        std::string video_id = req_path.substr(kRemoteStreamPrefix.size());
        if (!is_valid_video_id(video_id)) {
            send_simple_response(client, 400, "Bad Request", "text/plain", "Invalid videoId", head_only);
            closesocket(client);
            return;
        }
        std::string range_hdr = headers.count("range") ? headers["range"] : "";
        relay_from_engine(
            client,
            engine_.engine_port(),
            engine_.engine_token(),
            method,
            "/remote/stream/proxy/" + video_id,
            range_hdr);
        closesocket(client);
        return;
    }

    if (method == "GET" && req_path == "/media/remote/thumb") {
        std::string provided = headers.count("x-aether-token") ? headers["x-aether-token"]
                                                               : query_param(req_query, "token");
        if (!constant_time_equal(provided, session_token_)) {
            send_simple_response(client, 401, "Unauthorized", "text/plain", "Invalid session token");
            closesocket(client);
            return;
        }
        std::string encoded_url = query_param(req_query, "url");
        if (encoded_url.empty()) {
            send_simple_response(client, 400, "Bad Request", "text/plain", "Missing url parameter");
            closesocket(client);
            return;
        }
        const std::string decoded_url = url_decode(encoded_url);
        if (try_serve_disk_thumb(client, thumb_cache_dir_, decoded_url)) {
            closesocket(client);
            return;
        }
        if (engine_.engine_port() == 0) {
            engine_.wait_until_ready(1500);
        }
        relay_from_engine(
            client,
            engine_.engine_port(),
            engine_.engine_token(),
            "GET",
            "/remote/thumbnail?url=" + encoded_url,
            "");
        closesocket(client);
        return;
    }

    // 3. Track streaming with 206 Partial Content byte-range support
    constexpr std::string_view kTrackPrefix = "/media/track/";
    if ((method == "GET" || method == "HEAD") && req_path.rfind(kTrackPrefix, 0) == 0) {
        std::string provided = headers.count("x-aether-token") ? headers["x-aether-token"]
                                                               : query_param(req_query, "token");
        if (!constant_time_equal(provided, session_token_)) {
            send_simple_response(client, 401, "Unauthorized", "text/plain", "Invalid session token", head_only);
            closesocket(client);
            return;
        }

        std::string track_id = req_path.substr(kTrackPrefix.size());
        auto track = library_.find_track(track_id);
        if (!track) {
            send_simple_response(client, 404, "Not Found", "text/plain", "Track not found", head_only);
            closesocket(client);
            return;
        }

        std::ifstream file(track->file_path, std::ios::binary | std::ios::ate);
        if (!file.is_open()) {
            send_simple_response(client, 404, "Not Found", "text/plain", "Cannot open audio file", head_only);
            closesocket(client);
            return;
        }

        const uint64_t total_size = static_cast<uint64_t>(file.tellg());
        uint64_t start = 0;
        uint64_t end = (total_size > 0) ? (total_size - 1) : 0;
        bool is_range = false;

        if (auto it = headers.find("range"); it != headers.end()) {
            if (!parse_byte_range(it->second, total_size, start, end)) {
                std::ostringstream hdr;
                hdr << "HTTP/1.1 416 Range Not Satisfiable\r\n"
                    << "Content-Range: bytes */" << total_size << "\r\n"
                    << "Connection: close\r\n\r\n";
                std::string s = hdr.str();
                send_all(client, s.data(), s.size());
                closesocket(client);
                return;
            }
            is_range = true;
        }

        const uint64_t content_len = (total_size == 0) ? 0 : (end - start + 1);
        const std::string mime = mime_for_extension("." + ascii_lower(track->format));

        std::ostringstream hdr;
        if (is_range) {
            hdr << "HTTP/1.1 206 Partial Content\r\n"
                << "Content-Range: bytes " << start << "-" << end << "/" << total_size << "\r\n";
        } else {
            hdr << "HTTP/1.1 200 OK\r\n";
        }
        hdr << "Content-Type: " << mime << "\r\n"
            << "Accept-Ranges: bytes\r\n"
            << "Content-Length: " << content_len << "\r\n"
            << "Cache-Control: no-cache\r\n"
            << "Connection: close\r\n\r\n";

        const std::string header_str = hdr.str();
        if (send_all(client, header_str.data(), header_str.size()) && !head_only && content_len > 0) {
            file.seekg(static_cast<std::streamoff>(start), std::ios::beg);
            std::vector<char> io_buf(64 * 1024);
            uint64_t remaining = content_len;
            while (remaining > 0 && file.good()) {
                size_t to_read = static_cast<size_t>(std::min<uint64_t>(remaining, io_buf.size()));
                file.read(io_buf.data(), static_cast<std::streamsize>(to_read));
                std::streamsize got = file.gcount();
                if (got <= 0) break;
                if (!send_all(client, io_buf.data(), static_cast<size_t>(got))) {
                    break;
                }
                remaining -= static_cast<uint64_t>(got);
            }
        }
        closesocket(client);
        return;
    }

    // 4. Static UI files under ui_dir_
    if (method == "GET" || method == "HEAD") {
        std::string rel = (req_path == "/") ? "index.html" : req_path;
        if (!rel.empty() && rel.front() == '/') rel.erase(rel.begin());
        if (rel.find("..") != std::string::npos || rel.find('\\') != std::string::npos) {
            send_simple_response(client, 403, "Forbidden", "text/plain", "Forbidden", head_only);
            closesocket(client);
            return;
        }

        std::filesystem::path target = ui_dir_ / path_from_utf8(rel);
        std::error_code ec;
        if (!std::filesystem::exists(target, ec) || !std::filesystem::is_regular_file(target, ec) ||
            !is_path_inside_dir(target, ui_dir_)) {
            send_simple_response(client, 404, "Not Found", "text/plain", "File not found", head_only);
            closesocket(client);
            return;
        }

        std::ifstream file(target, std::ios::binary | std::ios::ate);
        if (!file.is_open()) {
            send_simple_response(client, 500, "Internal Server Error", "text/plain", "Cannot read file", head_only);
            closesocket(client);
            return;
        }
        const uint64_t total_size = static_cast<uint64_t>(file.tellg());
        uint64_t start = 0;
        uint64_t end = (total_size > 0) ? (total_size - 1) : 0;
        bool is_range = false;

        if (auto it = headers.find("range"); it != headers.end()) {
            if (!parse_byte_range(it->second, total_size, start, end)) {
                std::ostringstream hdr;
                hdr << "HTTP/1.1 416 Range Not Satisfiable\r\n"
                    << "Content-Range: bytes */" << total_size << "\r\n"
                    << "Connection: close\r\n\r\n";
                std::string s = hdr.str();
                send_all(client, s.data(), s.size());
                closesocket(client);
                return;
            }
            is_range = true;
        }

        const uint64_t content_len = (total_size == 0) ? 0 : (end - start + 1);
        std::string mime = mime_for_extension(ascii_lower(path_to_utf8(target.extension())));

        std::ostringstream hdr;
        if (is_range) {
            hdr << "HTTP/1.1 206 Partial Content\r\n"
                << "Content-Range: bytes " << start << "-" << end << "/" << total_size << "\r\n";
        } else {
            hdr << "HTTP/1.1 200 OK\r\n";
        }
        hdr << "Content-Type: " << mime << "\r\n"
            << "Accept-Ranges: bytes\r\n"
            << "Content-Length: " << content_len << "\r\n"
            << "Connection: close\r\n\r\n";

        const std::string header_str = hdr.str();
        if (send_all(client, header_str.data(), header_str.size()) && !head_only && content_len > 0) {
            file.seekg(static_cast<std::streamoff>(start), std::ios::beg);
            std::vector<char> io_buf(64 * 1024);
            uint64_t remaining = content_len;
            while (remaining > 0 && file.good()) {
                size_t to_read = static_cast<size_t>(std::min<uint64_t>(remaining, io_buf.size()));
                file.read(io_buf.data(), static_cast<std::streamsize>(to_read));
                std::streamsize got = file.gcount();
                if (got <= 0) break;
                if (!send_all(client, io_buf.data(), static_cast<size_t>(got))) {
                    break;
                }
                remaining -= static_cast<uint64_t>(got);
            }
        }
        closesocket(client);
        return;
    }

    send_simple_response(client, 405, "Method Not Allowed", "text/plain", "Method Not Allowed");
    closesocket(client);
}

}  // namespace aether
