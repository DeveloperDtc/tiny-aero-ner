cmake_minimum_required(VERSION 3.13)
project(datacomvn_tinyaeroner_ocr)

set(PACKAGE_NAME datacomvn_tinyaeroner_ocr)
set(CMAKE_CXX_STANDARD 20)

add_library(
  ${PACKAGE_NAME}
  SHARED
  src/main/cpp/cpp-adapter.cpp
)

include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/datacomvn_tinyaeroner_ocr+autolinking.cmake)

include_directories("src/main/cpp")

find_library(LOG_LIB log)

target_link_libraries(
  ${PACKAGE_NAME}
  ${LOG_LIB}
  android
)
