#include "MrzReaderC.h"

#include <android/bitmap.h>
#include <jni.h>

#include <cstdint>
#include <vector>

extern "C" JNIEXPORT jlong JNICALL
Java_com_margelo_nitro_datacomvn_tinyaeroner_MrzNative_nativeCreate(JNIEnv* env, jclass, jbyteArray model) {
  const jsize size = env->GetArrayLength(model);
  jbyte* bytes = env->GetByteArrayElements(model, nullptr);
  if (bytes == nullptr) return 0;
  TinyMrzReader* reader = tiny_mrz_create(reinterpret_cast<const uint8_t*>(bytes), static_cast<size_t>(size));
  env->ReleaseByteArrayElements(model, bytes, JNI_ABORT);
  return reinterpret_cast<jlong>(reader);
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_margelo_nitro_datacomvn_tinyaeroner_MrzNative_nativeRead(JNIEnv* env, jclass, jlong handle, jobject bitmap,
                                                                  jfloatArray quads, jstring texts) {
  AndroidBitmapInfo info;
  void* pixels = nullptr;
  if (AndroidBitmap_getInfo(env, bitmap, &info) != ANDROID_BITMAP_RESULT_SUCCESS ||
      info.format != ANDROID_BITMAP_FORMAT_RGBA_8888 ||
      AndroidBitmap_lockPixels(env, bitmap, &pixels) != ANDROID_BITMAP_RESULT_SUCCESS) {
    return nullptr;
  }
  std::vector<uint8_t> gray;
  bool copied = true;
  try {
    gray.resize(static_cast<size_t>(info.width) * info.height);
  } catch (...) {
    copied = false; // out of memory: report no MRZ
  }
  for (uint32_t y = 0; copied && y < info.height; ++y) {
    const uint8_t* src = static_cast<const uint8_t*>(pixels) + static_cast<size_t>(y) * info.stride;
    uint8_t* dst = gray.data() + static_cast<size_t>(y) * info.width;
    for (uint32_t x = 0; x < info.width; ++x, src += 4) {
      dst[x] = static_cast<uint8_t>((src[0] * 77u + src[1] * 150u + src[2] * 29u) >> 8);
    }
  }
  AndroidBitmap_unlockPixels(env, bitmap);
  if (!copied) return nullptr;

  const size_t lineCount = static_cast<size_t>(env->GetArrayLength(quads)) / 8;
  jfloat* corners = env->GetFloatArrayElements(quads, nullptr);
  const char* text = env->GetStringUTFChars(texts, nullptr);
  char* rows = nullptr;
  if (corners != nullptr && text != nullptr) {
    rows = tiny_mrz_read(reinterpret_cast<const TinyMrzReader*>(handle), gray.data(), info.width, info.height,
                         info.width, corners, lineCount, text);
  }
  if (text != nullptr) env->ReleaseStringUTFChars(texts, text);
  if (corners != nullptr) env->ReleaseFloatArrayElements(quads, corners, JNI_ABORT);
  if (rows == nullptr) return nullptr;
  jstring result = env->NewStringUTF(rows);
  tiny_mrz_free(rows);
  return result;
}
