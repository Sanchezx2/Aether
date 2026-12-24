#pragma once

#include "aether/engine_manager.hpp"
#include "aether/json_util.hpp"
#include "aether/library_scanner.hpp"

#include <atomic>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <string>
#include <thread>

namespace aether {

using RpcHandler = std::function<JsonValue(const std::string& method, const JsonObject& params)>;

class LocalMediaServer {
public:
    LocalMediaServer(std::filesystem::path ui_dir,
                     std::filesystem::path thumb_cache_dir,
                     LibraryScanner& library,
                     EngineManager& engine,
                     std::string session_token,
                     RpcHandler rpc_handler);
    ~LocalMediaServer();

    LocalMediaServer(const LocalMediaServer&) = delete;
    LocalMediaServer& operator=(const LocalMediaServer&) = delete;

    bool start();
    void stop();

    uint16_t port() const { return port_.load(); }
    std::string base_url() const;
    const std::string& session_token() const { return session_token_; }

private:
    std::filesystem::path ui_dir_;
    std::filesystem::path thumb_cache_dir_;
    LibraryScanner& library_;
    EngineManager& engine_;
    std::string session_token_;
    RpcHandler rpc_handler_;

    std::atomic<bool> running_{false};
    std::atomic<uint16_t> port_{0};
    uintptr_t listen_socket_{~uintptr_t{0}};
    std::thread accept_thread_;

    void accept_loop();
    void handle_client(uintptr_t client_socket);
};

}  // namespace aether
