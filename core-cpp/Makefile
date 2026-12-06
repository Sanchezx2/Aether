CXX := g++
WINDRES := windres
CXXFLAGS := -std=c++20 -O2 -Wall -Wextra -municode -mwindows -DUNICODE -D_UNICODE -DWIN32_LEAN_AND_MEAN -DNOMINMAX
INCLUDES := -Iinclude -I../.deps/webview2/include
LIBS := -lws2_32 -lole32 -loleaut32 -luuid -lshell32 -lshlwapi -ldwmapi -lcomctl32 -lbcrypt -ladvapi32 -static -static-libgcc -static-libstdc++

SRCS := $(wildcard src/*.cpp)
BUILD_DIR := ../build
TARGET := $(BUILD_DIR)/aether.exe
RES_OBJ := $(BUILD_DIR)/aether_res.o

all: $(TARGET)

$(RES_OBJ): resources/aether.rc resources/aether.ico include/aether/resource.h
	@mkdir -p $(BUILD_DIR)
	$(WINDRES) -Iresources -Iinclude resources/aether.rc -O coff -o $(RES_OBJ)

$(TARGET): $(SRCS) $(RES_OBJ)
	@mkdir -p $(BUILD_DIR)
	$(CXX) $(CXXFLAGS) $(INCLUDES) $(SRCS) $(RES_OBJ) -o $(TARGET) $(LIBS)
	@cp -f ../.deps/webview2/x64/WebView2Loader.dll $(BUILD_DIR)/WebView2Loader.dll

clean:
	rm -rf $(BUILD_DIR)/aether.exe $(BUILD_DIR)/aether_res.o $(BUILD_DIR)/WebView2Loader.dll
