#include "aether/startup_registry.hpp"

#include <windows.h>

#include <string>
#include <vector>

namespace aether {

namespace {

constexpr const wchar_t* kRunSubKey = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
constexpr const wchar_t* kValueName = L"Aether";

std::wstring current_exe_quoted() {
    std::wstring buf(32768, L'\0');
    DWORD len = GetModuleFileNameW(nullptr, buf.data(), static_cast<DWORD>(buf.size()));
    if (len == 0 || len >= buf.size()) {
        return {};
    }
    buf.resize(len);
    return L"\"" + buf + L"\"";
}

}  // namespace

bool is_run_at_startup_enabled() {
    HKEY key = nullptr;
    LONG rc = RegOpenKeyExW(HKEY_CURRENT_USER, kRunSubKey, 0, KEY_QUERY_VALUE, &key);
    if (rc != ERROR_SUCCESS || !key) {
        return false;
    }

    DWORD type = 0;
    DWORD bytes = 0;
    rc = RegQueryValueExW(key, kValueName, nullptr, &type, nullptr, &bytes);
    if (rc != ERROR_SUCCESS || (type != REG_SZ && type != REG_EXPAND_SZ) || bytes <= sizeof(wchar_t)) {
        RegCloseKey(key);
        return false;
    }

    std::vector<wchar_t> data(bytes / sizeof(wchar_t) + 1, L'\0');
    rc = RegQueryValueExW(key, kValueName, nullptr, &type, reinterpret_cast<BYTE*>(data.data()), &bytes);
    RegCloseKey(key);
    return rc == ERROR_SUCCESS && data[0] != L'\0';
}

bool set_run_at_startup(bool enabled) {
    if (enabled) {
        std::wstring cmd = current_exe_quoted();
        if (cmd.empty()) {
            return false;
        }
        HKEY key = nullptr;
        LONG rc = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            kRunSubKey,
            0,
            nullptr,
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            nullptr,
            &key,
            nullptr);
        if (rc != ERROR_SUCCESS || !key) {
            return false;
        }
        const DWORD bytes = static_cast<DWORD>((cmd.size() + 1) * sizeof(wchar_t));
        rc = RegSetValueExW(key, kValueName, 0, REG_SZ, reinterpret_cast<const BYTE*>(cmd.c_str()), bytes);
        RegCloseKey(key);
        return rc == ERROR_SUCCESS;
    }

    HKEY key = nullptr;
    LONG rc = RegOpenKeyExW(HKEY_CURRENT_USER, kRunSubKey, 0, KEY_SET_VALUE, &key);
    if (rc == ERROR_FILE_NOT_FOUND) {
        return true;
    }
    if (rc != ERROR_SUCCESS || !key) {
        return false;
    }
    rc = RegDeleteValueW(key, kValueName);
    RegCloseKey(key);
    return rc == ERROR_SUCCESS || rc == ERROR_FILE_NOT_FOUND;
}

}  // namespace aether
