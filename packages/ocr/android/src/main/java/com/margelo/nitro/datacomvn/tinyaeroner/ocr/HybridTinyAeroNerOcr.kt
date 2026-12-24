package com.margelo.nitro.datacomvn.tinyaeroner.ocr

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.os.SystemClock
import androidx.annotation.Keep
import androidx.exifinterface.media.ExifInterface
import com.facebook.proguard.annotations.DoNotStrip
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Android ML Kit implementation of `TinyAeroNerOcr`.
 *
 * Responsibilities (intentionally minimal):
 * - Memory-safe gallery image decode (`content://` and `file://`) with `inSampleSize`
 *   and `ExifInterface` orientation applied (no 48 MP OOM, no ROI crop).
 * - Lazy singleton QR `BarcodeScanner` + `TextRecognizer` clients (no per-image leak).
 * - Unbundled Play Services readiness check via `ModuleInstallClient` returning
 *   `MODEL_NOT_READY` instead of falsely reporting "no document found".
 *
 * Zero QR/MRZ parsing in Kotlin; zero PII logging.
 */
@DoNotStrip
@Keep
class HybridTinyAeroNerOcr : HybridTinyAeroNerOcrSpec() {
  private val textRecognizer: TextRecognizer by lazy {
    TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
  }

  private val barcodeScanner: BarcodeScanner by lazy {
    val options = BarcodeScannerOptions.Builder()
      .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
      .build()
    BarcodeScanning.getClient(options)
  }

  override fun getOcrStatus(): Promise<String> {
    return Promise.parallel {
      val mode = if (BuildConfig.TINY_AERO_NER_OCR_BUNDLED) {
        "mlkit-bundled"
      } else {
        "mlkit-unbundled"
      }

      if (BuildConfig.TINY_AERO_NER_OCR_BUNDLED) {
        return@parallel JSONObject()
          .put("platform", "android")
          .put("engine", mode)
          .put("ready", true)
          .toString()
      }

      val context = NitroModules.applicationContext
        ?: return@parallel JSONObject()
          .put("platform", "android")
          .put("engine", mode)
          .put("ready", false)
          .put("reason", "OCR_READ_FAILED")
          .toString()

      try {
        val client = ModuleInstall.getClient(context)
        val availability = Tasks.await(
          client.areModulesAvailable(textRecognizer, barcodeScanner)
        )
        if (availability.areModulesAvailable()) {
          JSONObject()
            .put("platform", "android")
            .put("engine", mode)
            .put("ready", true)
            .toString()
        } else {
          val installRequest = ModuleInstallRequest.newBuilder()
            .addApi(textRecognizer)
            .addApi(barcodeScanner)
            .build()
          client.installModules(installRequest)
          JSONObject()
            .put("platform", "android")
            .put("engine", mode)
            .put("ready", false)
            .put("reason", "MODEL_NOT_READY")
            .toString()
        }
      } catch (_: Exception) {
        JSONObject()
          .put("platform", "android")
          .put("engine", mode)
          .put("ready", false)
          .put("reason", "MODEL_NOT_READY")
          .toString()
      }
    }
  }

  override fun scanImageRaw(uri: String, maxDimension: Double): Promise<String> {
    val clampedMax = max(512, min(4096, maxDimension.roundToInt()))
    return Promise.parallel {
      val startMs = SystemClock.elapsedRealtime()
      val context = NitroModules.applicationContext
        ?: return@parallel errorJson("Android ReactApplicationContext is unavailable.")

      val bitmap = decodeScaledOrientedBitmap(context, uri, clampedMax)
        ?: return@parallel errorJson("Failed to decode image from URI.")

      try {
        val width = bitmap.width
        val height = bitmap.height
        val image = InputImage.fromBitmap(bitmap, 0)

        val barcodes = Tasks.await(barcodeScanner.process(image))
        val textResult = Tasks.await(textRecognizer.process(image))

        val qrArray = JSONArray()
        for (barcode in barcodes) {
          val value = barcode.rawValue
          if (!value.isNullOrEmpty()) {
            qrArray.put(value)
          }
        }

        val linesArray = JSONArray()
        for (block in textResult.textBlocks) {
          for (line in block.lines) {
            val trimmed = line.text.trim()
            if (trimmed.isNotEmpty()) {
              linesArray.put(trimmed)
            }
          }
        }

        val elapsed = SystemClock.elapsedRealtime() - startMs
        JSONObject()
          .put("qrPayloads", qrArray)
          .put("textLines", linesArray)
          .put("width", width)
          .put("height", height)
          .put("nativeMs", elapsed)
          .toString()
      } catch (_: Exception) {
        errorJson("ML Kit OCR request failed.")
      } finally {
        bitmap.recycle()
      }
    }
  }

  private fun openInputStream(context: Context, rawUri: String): InputStream? {
    val trimmed = rawUri.trim()
    if (trimmed.isEmpty()) return null
    return if (trimmed.startsWith("content://") || trimmed.startsWith("file://")) {
      context.contentResolver.openInputStream(Uri.parse(trimmed))
    } else {
      val file = File(trimmed)
      if (file.exists()) file.inputStream() else null
    }
  }

  private fun decodeScaledOrientedBitmap(
    context: Context,
    rawUri: String,
    maxDimension: Int
  ): Bitmap? {
    val orientation = try {
      openInputStream(context, rawUri)?.use { stream ->
        ExifInterface(stream).getAttributeInt(
          ExifInterface.TAG_ORIENTATION,
          ExifInterface.ORIENTATION_NORMAL
        )
      } ?: ExifInterface.ORIENTATION_NORMAL
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    openInputStream(context, rawUri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, bounds)
    }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
      return null
    }

    var sampleSize = 1
    val longEdge = max(bounds.outWidth, bounds.outHeight)
    while (longEdge / (sampleSize * 2) >= maxDimension) {
      sampleSize *= 2
    }

    val decodeOpts = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val decoded = openInputStream(context, rawUri)?.use { stream ->
      BitmapFactory.decodeStream(stream, null, decodeOpts)
    } ?: return null

    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.preScale(-1f, 1f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.preScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        matrix.postRotate(90f)
        matrix.preScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        matrix.postRotate(270f)
        matrix.preScale(-1f, 1f)
      }
    }

    val rotated = if (!matrix.isIdentity) {
      val next = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
      if (next !== decoded) decoded.recycle()
      next
    } else {
      decoded
    }

    val curLong = max(rotated.width, rotated.height)
    if (curLong <= maxDimension) {
      return rotated
    }
    val scale = maxDimension.toFloat() / curLong.toFloat()
    val targetW = max(1, (rotated.width * scale).roundToInt())
    val targetH = max(1, (rotated.height * scale).roundToInt())
    val scaled = Bitmap.createScaledBitmap(rotated, targetW, targetH, true)
    if (scaled !== rotated) rotated.recycle()
    return scaled
  }

  private fun errorJson(message: String): String {
    return JSONObject().put("error", message).toString()
  }
}
