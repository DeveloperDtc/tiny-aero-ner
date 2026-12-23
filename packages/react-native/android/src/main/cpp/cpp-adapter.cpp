#include <jni.h>
#include "datacomvn_tinyaeronerOnLoad.hpp"

#include <fbjni/fbjni.h>


JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  return facebook::jni::initialize(vm, []() {
    margelo::nitro::datacomvn_tinyaeroner::registerAllNatives();
  });
}