cmake_minimum_required(VERSION 3.13)
project(datacomvn_tinyaeroner)

set(PACKAGE_NAME datacomvn_tinyaeroner)
set(CMAKE_CXX_STANDARD 20)

# Define C++ library and add all sources
add_library(
        ${PACKAGE_NAME}
        SHARED
        src/main/cpp/cpp-adapter.cpp
        src/main/cpp/mrz-jni.cpp
        ../cpp/HybridTinyAeroNer.cpp
        ../cpp/Pnr2Engine.cpp
        ../cpp/Tokenizer.cpp
        ../cpp/NativeParser.cpp
        ../cpp/MrzReader.cpp
)

# Add Nitrogen specs :)
include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/datacomvn_tinyaeroner+autolinking.cmake)

# Set up local includes
include_directories("src/main/cpp" "../cpp")

find_library(LOG_LIB log)

# Link all libraries together
target_link_libraries(
        ${PACKAGE_NAME}
        ${LOG_LIB}
        android # <-- Android core
        jnigraphics # Bitmap pixels for the MRZ reader
)
