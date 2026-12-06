#pragma once

#include <filesystem>
#include <string>
#include <string_view>

namespace aether {

std::wstring utf8_to_wide(std::string_view utf8);
std::string wide_to_utf8(std::wstring_view wide);
std::filesystem::path path_from_utf8(std::string_view utf8);
std::string path_to_utf8(const std::filesystem::path& path);
std::string ascii_lower(std::string_view text);
std::string generate_random_hex(size_t byte_count);

}  // namespace aether
