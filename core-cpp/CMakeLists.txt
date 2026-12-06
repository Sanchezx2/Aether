cmake_minimum_required(VERSION 3.20)
project(Aether LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(WEBVIEW2_SDK_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../.deps/webview2" CACHE PATH "Path to extracted WebView2 SDK")

if(NOT EXISTS "${WEBVIEW2_SDK_DIR}/include/WebView2.h")
    message(FATAL_ERROR "WebView2.h not found in ${WEBVIEW2_SDK_DIR}/include. Run scripts/bootstrap-deps.ps1 first.")
endif()

add_executable(aether WIN32
    src/main.cpp
    src/utf8_util.cpp
    src/app_paths.cpp
    src/json_util.cpp
    src/config_store.cpp
    src/library_scanner.cpp
    src/media_server.cpp
    src/ipc_router.cpp
    src/engine_manager.cpp
    src/startup_registry.cpp
    src/webview_window.cpp
    resources/aether.rc
)

target_include_directories(aether PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}/include"
    "${WEBVIEW2_SDK_DIR}/include"
)

target_compile_definitions(aether PRIVATE
    UNICODE
    _UNICODE
    WIN32_LEAN_AND_MEAN
    NOMINMAX
)

if(MSVC)
    target_compile_options(aether PRIVATE /W4 /utf-8)
    set_target_properties(aether PROPERTIES LINK_FLAGS "/ENTRY:wWinMainCRTStartup")
else()
    target_compile_options(aether PRIVATE -Wall -Wextra -municode)
    target_link_options(aether PRIVATE -municode -mwindows -static -static-libgcc -static-libstdc++)
endif()

target_link_libraries(aether PRIVATE
    ws2_32
    ole32
    oleaut32
    uuid
    shell32
    shlwapi
    dwmapi
    comctl32
    bcrypt
    advapi32
)

add_custom_command(TARGET aether POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different
        "${WEBVIEW2_SDK_DIR}/x64/WebView2Loader.dll"
        "$<TARGET_FILE_DIR:aether>/WebView2Loader.dll"
)
