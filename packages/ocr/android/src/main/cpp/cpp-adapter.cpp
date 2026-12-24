#include <jni.h>
#include "datacomvn_tinyaeroner_ocrOnLoad.hpp"

#include <fbjni/fbjni.h>

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  return facebook::jni::initialize(vm, []() {
    margelo::nitro::datacomvn_tinyaeroner_ocr::registerAllNatives();
  });
}
