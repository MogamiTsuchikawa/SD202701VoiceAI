#!/bin/sh
# SPDX-License-Identifier: MIT
# Build the exact upstream source, including the shared C API.
set -eu
cd "$(dirname "$0")/.."
speech_commit=03555100287c118b41d1b475044e5ab1e07baa8c
mkdir -p vendor build artifacts
if [ ! -d vendor/speech.cpp/.git ]; then
    git clone --no-checkout \
        https://github.com/nyosegawa/speech.cpp.git \
        vendor/speech.cpp
fi
git -C vendor/speech.cpp checkout --detach "$speech_commit"
git -C vendor/speech.cpp submodule update --init --recursive

# Install CMake from your OS package manager before running.
cmake -S vendor/speech.cpp \
    -B build/speech -DCMAKE_BUILD_TYPE=Release
cmake --build build/speech \
    --target speech-cli speech --parallel 8
SPEECH_NO_UPDATE_CHECK=1 build/speech/speech --version
npm run models
