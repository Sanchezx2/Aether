#include "aether/json_util.hpp"

#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <sstream>

namespace aether {

namespace {

void append_utf8(std::string& out, uint32_t cp) {
    if (cp <= 0x7F) {
        out.push_back(static_cast<char>(cp));
    } else if (cp <= 0x7FF) {
        out.push_back(static_cast<char>(0xC0 | ((cp >> 6) & 0x1F)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp <= 0xFFFF) {
        out.push_back(static_cast<char>(0xE0 | ((cp >> 12) & 0x0F)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else {
        out.push_back(static_cast<char>(0xF0 | ((cp >> 18) & 0x07)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    }
}

void write_escaped_string(std::string& out, std::string_view str) {
    out.push_back('"');
    for (unsigned char ch : str) {
        switch (ch) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (ch < 0x20) {
                    char buf[7];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", ch);
                    out += buf;
                } else {
                    out.push_back(static_cast<char>(ch));
                }
                break;
        }
    }
    out.push_back('"');
}

void dump_impl(const JsonValue& val, std::string& out, bool pretty, int indent) {
    if (val.is_null()) {
        out += "null";
    } else if (val.is_bool()) {
        out += val.as_bool() ? "true" : "false";
    } else if (val.is_number()) {
        double num = val.as_number();
        if (!std::isfinite(num)) {
            out += "null";
            return;
        }
        double intpart = 0.0;
        if (std::modf(num, &intpart) == 0.0 && num >= -9007199254740991.0 && num <= 9007199254740991.0) {
            out += std::to_string(static_cast<int64_t>(intpart));
        } else {
            std::ostringstream oss;
            oss << num;
            out += oss.str();
        }
    } else if (val.is_string()) {
        write_escaped_string(out, std::get<std::string>(val.data));
    } else if (const auto* arr = val.as_array()) {
        if (arr->empty()) {
            out += "[]";
            return;
        }
        out.push_back('[');
        for (size_t i = 0; i < arr->size(); ++i) {
            if (i > 0) out.push_back(',');
            if (pretty) {
                out.push_back('\n');
                out.append(static_cast<size_t>((indent + 1) * 2), ' ');
            }
            dump_impl((*arr)[i], out, pretty, indent + 1);
        }
        if (pretty) {
            out.push_back('\n');
            out.append(static_cast<size_t>(indent * 2), ' ');
        }
        out.push_back(']');
    } else if (const auto* obj = val.as_object()) {
        if (obj->empty()) {
            out += "{}";
            return;
        }
        out.push_back('{');
        size_t idx = 0;
        for (const auto& [k, v] : *obj) {
            if (idx++ > 0) out.push_back(',');
            if (pretty) {
                out.push_back('\n');
                out.append(static_cast<size_t>((indent + 1) * 2), ' ');
            }
            write_escaped_string(out, k);
            out += pretty ? ": " : ":";
            dump_impl(v, out, pretty, indent + 1);
        }
        if (pretty) {
            out.push_back('\n');
            out.append(static_cast<size_t>(indent * 2), ' ');
        }
        out.push_back('}');
    }
}

class Parser {
public:
    explicit Parser(std::string_view src) : src_(src) {}

    std::optional<JsonValue> parse_root(std::string* err) {
        skip_ws();
        auto val = parse_value(0);
        if (!val) {
            if (err) *err = error_;
            return std::nullopt;
        }
        skip_ws();
        if (pos_ != src_.size()) {
            set_error("Unexpected trailing characters in JSON");
            if (err) *err = error_;
            return std::nullopt;
        }
        return val;
    }

private:
    std::string_view src_;
    size_t pos_ = 0;
    std::string error_;

    void set_error(std::string msg) {
        if (error_.empty()) {
            error_ = std::move(msg);
        }
    }

    void skip_ws() {
        while (pos_ < src_.size()) {
            const char c = src_[pos_];
            if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
                ++pos_;
            } else {
                break;
            }
        }
    }

    bool parse_hex4(uint32_t& out) {
        if (pos_ + 4 > src_.size()) {
            return false;
        }
        uint32_t val = 0;
        for (int i = 0; i < 4; ++i) {
            char c = src_[pos_++];
            val <<= 4;
            if (c >= '0' && c <= '9') val |= static_cast<uint32_t>(c - '0');
            else if (c >= 'a' && c <= 'f') val |= static_cast<uint32_t>(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') val |= static_cast<uint32_t>(c - 'A' + 10);
            else return false;
        }
        out = val;
        return true;
    }

    std::optional<std::string> parse_string() {
        if (pos_ >= src_.size() || src_[pos_] != '"') {
            set_error("Expected '\"'");
            return std::nullopt;
        }
        ++pos_;
        std::string out;
        while (pos_ < src_.size()) {
            char c = src_[pos_++];
            if (c == '"') {
                return out;
            }
            if (c == '\\') {
                if (pos_ >= src_.size()) {
                    set_error("Unterminated escape");
                    return std::nullopt;
                }
                char esc = src_[pos_++];
                switch (esc) {
                    case '"': out.push_back('"'); break;
                    case '\\': out.push_back('\\'); break;
                    case '/': out.push_back('/'); break;
                    case 'b': out.push_back('\b'); break;
                    case 'f': out.push_back('\f'); break;
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    case 'u': {
                        uint32_t cp = 0;
                        if (!parse_hex4(cp)) {
                            set_error("Invalid \\u escape");
                            return std::nullopt;
                        }
                        if (cp >= 0xD800 && cp <= 0xDBFF && pos_ + 2 <= src_.size() &&
                            src_[pos_] == '\\' && src_[pos_ + 1] == 'u') {
                            pos_ += 2;
                            uint32_t low = 0;
                            if (!parse_hex4(low)) {
                                set_error("Invalid surrogate pair");
                                return std::nullopt;
                            }
                            cp = 0x10000 + (((cp - 0xD800) << 10) | (low - 0xDC00));
                        }
                        append_utf8(out, cp);
                        break;
                    }
                    default:
                        set_error("Invalid escape sequence");
                        return std::nullopt;
                }
            } else {
                out.push_back(c);
            }
        }
        set_error("Unterminated string");
        return std::nullopt;
    }

    std::optional<JsonValue> parse_number() {
        const size_t start = pos_;
        if (src_[pos_] == '-') ++pos_;
        if (pos_ >= src_.size() || !std::isdigit(static_cast<unsigned char>(src_[pos_]))) {
            set_error("Invalid number");
            return std::nullopt;
        }
        while (pos_ < src_.size() && std::isdigit(static_cast<unsigned char>(src_[pos_]))) ++pos_;
        if (pos_ < src_.size() && src_[pos_] == '.') {
            ++pos_;
            if (pos_ >= src_.size() || !std::isdigit(static_cast<unsigned char>(src_[pos_]))) {
                set_error("Invalid fraction in number");
                return std::nullopt;
            }
            while (pos_ < src_.size() && std::isdigit(static_cast<unsigned char>(src_[pos_]))) ++pos_;
        }
        if (pos_ < src_.size() && (src_[pos_] == 'e' || src_[pos_] == 'E')) {
            ++pos_;
            if (pos_ < src_.size() && (src_[pos_] == '+' || src_[pos_] == '-')) ++pos_;
            if (pos_ >= src_.size() || !std::isdigit(static_cast<unsigned char>(src_[pos_]))) {
                set_error("Invalid exponent in number");
                return std::nullopt;
            }
            while (pos_ < src_.size() && std::isdigit(static_cast<unsigned char>(src_[pos_]))) ++pos_;
        }
        std::string num_str(src_.substr(start, pos_ - start));
        char* end_ptr = nullptr;
        double val = std::strtod(num_str.c_str(), &end_ptr);
        if (end_ptr != num_str.c_str() + num_str.size()) {
            set_error("Failed to parse number");
            return std::nullopt;
        }
        return JsonValue(val);
    }

    std::optional<JsonValue> parse_value(int depth) {
        if (depth > 128) {
            set_error("JSON nesting too deep");
            return std::nullopt;
        }
        skip_ws();
        if (pos_ >= src_.size()) {
            set_error("Unexpected end of JSON");
            return std::nullopt;
        }
        const char c = src_[pos_];
        if (c == '"') {
            auto s = parse_string();
            if (!s) return std::nullopt;
            return JsonValue(std::move(*s));
        }
        if (c == '{') {
            ++pos_;
            JsonObject obj;
            skip_ws();
            if (pos_ < src_.size() && src_[pos_] == '}') {
                ++pos_;
                return JsonValue(std::move(obj));
            }
            while (pos_ < src_.size()) {
                skip_ws();
                auto key = parse_string();
                if (!key) return std::nullopt;
                skip_ws();
                if (pos_ >= src_.size() || src_[pos_] != ':') {
                    set_error("Expected ':' in object");
                    return std::nullopt;
                }
                ++pos_;
                auto val = parse_value(depth + 1);
                if (!val) return std::nullopt;
                obj.insert_or_assign(std::move(*key), std::move(*val));
                skip_ws();
                if (pos_ < src_.size() && src_[pos_] == ',') {
                    ++pos_;
                    continue;
                }
                if (pos_ < src_.size() && src_[pos_] == '}') {
                    ++pos_;
                    return JsonValue(std::move(obj));
                }
                set_error("Expected ',' or '}' in object");
                return std::nullopt;
            }
            set_error("Unterminated object");
            return std::nullopt;
        }
        if (c == '[') {
            ++pos_;
            JsonArray arr;
            skip_ws();
            if (pos_ < src_.size() && src_[pos_] == ']') {
                ++pos_;
                return JsonValue(std::move(arr));
            }
            while (pos_ < src_.size()) {
                auto val = parse_value(depth + 1);
                if (!val) return std::nullopt;
                arr.push_back(std::move(*val));
                skip_ws();
                if (pos_ < src_.size() && src_[pos_] == ',') {
                    ++pos_;
                    continue;
                }
                if (pos_ < src_.size() && src_[pos_] == ']') {
                    ++pos_;
                    return JsonValue(std::move(arr));
                }
                set_error("Expected ',' or ']' in array");
                return std::nullopt;
            }
            set_error("Unterminated array");
            return std::nullopt;
        }
        if (src_.substr(pos_, 4) == "true") {
            pos_ += 4;
            return JsonValue(true);
        }
        if (src_.substr(pos_, 5) == "false") {
            pos_ += 5;
            return JsonValue(false);
        }
        if (src_.substr(pos_, 4) == "null") {
            pos_ += 4;
            return JsonValue(nullptr);
        }
        if (c == '-' || std::isdigit(static_cast<unsigned char>(c))) {
            return parse_number();
        }
        set_error("Unexpected token in JSON");
        return std::nullopt;
    }
};

}  // namespace

std::string JsonValue::dump(bool pretty, int indent) const {
    std::string out;
    dump_impl(*this, out, pretty, indent);
    return out;
}

std::optional<JsonValue> JsonValue::parse(std::string_view text, std::string* error_out) {
    Parser parser(text);
    return parser.parse_root(error_out);
}

}  // namespace aether
