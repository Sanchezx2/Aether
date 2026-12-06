#pragma once

#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <variant>
#include <vector>

namespace aether {

struct JsonValue;
using JsonArray = std::vector<JsonValue>;
using JsonObject = std::map<std::string, JsonValue, std::less<>>;

struct JsonValue {
    using Storage = std::variant<std::nullptr_t, bool, double, std::string, JsonArray, JsonObject>;
    Storage data{nullptr};

    JsonValue() = default;
    JsonValue(std::nullptr_t) : data(nullptr) {}
    JsonValue(bool v) : data(v) {}
    JsonValue(int v) : data(static_cast<double>(v)) {}
    JsonValue(int64_t v) : data(static_cast<double>(v)) {}
    JsonValue(uint64_t v) : data(static_cast<double>(v)) {}
    JsonValue(double v) : data(v) {}
    JsonValue(const char* v) : data(std::string(v ? v : "")) {}
    JsonValue(std::string v) : data(std::move(v)) {}
    JsonValue(std::string_view v) : data(std::string(v)) {}
    JsonValue(JsonArray v) : data(std::move(v)) {}
    JsonValue(JsonObject v) : data(std::move(v)) {}

    bool is_null() const { return std::holds_alternative<std::nullptr_t>(data); }
    bool is_bool() const { return std::holds_alternative<bool>(data); }
    bool is_number() const { return std::holds_alternative<double>(data); }
    bool is_string() const { return std::holds_alternative<std::string>(data); }
    bool is_array() const { return std::holds_alternative<JsonArray>(data); }
    bool is_object() const { return std::holds_alternative<JsonObject>(data); }

    bool as_bool(bool fallback = false) const {
        return is_bool() ? std::get<bool>(data) : fallback;
    }
    double as_number(double fallback = 0.0) const {
        return is_number() ? std::get<double>(data) : fallback;
    }
    int64_t as_int(int64_t fallback = 0) const {
        return is_number() ? static_cast<int64_t>(std::get<double>(data)) : fallback;
    }
    std::string as_string(std::string_view fallback = "") const {
        return is_string() ? std::get<std::string>(data) : std::string(fallback);
    }
    const JsonArray* as_array() const { return std::get_if<JsonArray>(&data); }
    JsonArray* as_array_mut() { return std::get_if<JsonArray>(&data); }
    const JsonObject* as_object() const { return std::get_if<JsonObject>(&data); }
    JsonObject* as_object_mut() { return std::get_if<JsonObject>(&data); }

    const JsonValue* get(std::string_view key) const {
        if (const auto* obj = as_object()) {
            auto it = obj->find(key);
            if (it != obj->end()) {
                return &it->second;
            }
        }
        return nullptr;
    }

    std::string dump(bool pretty = false, int indent = 0) const;
    static std::optional<JsonValue> parse(std::string_view text, std::string* error_out = nullptr);
};

}  // namespace aether
