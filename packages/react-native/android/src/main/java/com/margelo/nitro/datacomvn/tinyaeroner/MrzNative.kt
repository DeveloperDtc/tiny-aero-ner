package com.margelo.nitro.datacomvn.tinyaeroner

import android.content.Context
import android.graphics.Bitmap

/** JNI access to the shared C++ `MrzReader`. */
internal object MrzNative {
  private const val MODEL_ASSET = "mrz_ocr.bin"
  private var handle = 0L

  init {
    System.loadLibrary("datacomvn_tinyaeroner")
  }

  /**
   * MRZ rows top to bottom, or an empty list. The model is loaded on first use and kept (~2.5 MB).
   *
   * @param quads 8 floats per line: top-left, top-right, bottom-right, bottom-left, relative to the text.
   */
  fun read(context: Context, bitmap: Bitmap, quads: FloatArray, texts: List<String>): List<String> {
    val reader = reader(context)
    if (reader == 0L || bitmap.config != Bitmap.Config.ARGB_8888) return emptyList()
    val rows = nativeRead(reader, bitmap, quads, texts.joinToString("\n") { it.replace('\n', ' ') }) ?: return emptyList()
    return rows.split('\n').filter { it.isNotEmpty() }
  }

  @Synchronized
  private fun reader(context: Context): Long {
    if (handle == 0L) handle = nativeCreate(context.assets.open(MODEL_ASSET).use { it.readBytes() })
    return handle
  }

  @JvmStatic
  private external fun nativeCreate(model: ByteArray): Long

  @JvmStatic
  private external fun nativeRead(handle: Long, bitmap: Bitmap, quads: FloatArray, texts: String): String?
}
