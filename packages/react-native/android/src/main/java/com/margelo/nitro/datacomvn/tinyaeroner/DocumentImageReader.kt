package com.margelo.nitro.datacomvn.tinyaeroner

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.barcode.BarcodeScanner
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognizer
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Everything read from one photo. `flatTextLines` and `mrzLines` are only filled when the photo has no
 * readable QR on the first pass.
 */
internal class DocumentReading(
  var qrPayloads: List<String> = emptyList(),
  var textLines: List<String> = emptyList(),
  var flatTextLines: List<String> = emptyList(),
  var mrzLines: List<String> = emptyList()
)

/**
 * Reads QR codes and text from a decoded photo with ML Kit.
 *
 * 1. The photo as it is: QR + text. A readable QR ends the work here.
 * 2. No QR: turn the photo so the text is level, crop to the document, enlarge it, then read again.
 *    ML Kit has no document finder for existing photos, so the text lines give the angle and the area.
 *    Perspective is not removed here; `MrzNative` straightens each MRZ row by itself.
 * 3. MRZ rows found by ML Kit are read a second time by `MrzReader` (C++), which is trained on that font.
 *
 * Parsing and all accepted/review decisions stay in TypeScript.
 */
internal class DocumentImageReader(
  private val context: Context,
  private val textRecognizer: TextRecognizer,
  private val barcodeScanner: BarcodeScanner
) {
  private class TextLine(val text: String, val top: Int, val left: Int, val quad: FloatArray?)

  private class Pass(val qrPayloads: List<String>, val lines: List<TextLine>)

  /**
   * A bitmap that ML Kit tasks may still be reading after a timeout. It is recycled when the last task and
   * the caller are both done with it.
   */
  private class SharedBitmap(val bitmap: Bitmap) {
    private val owners = AtomicInteger(1)

    fun <T> lend(start: (InputImage) -> Task<T>): Task<T> {
      owners.incrementAndGet()
      return try {
        start(InputImage.fromBitmap(bitmap, 0)).addOnCompleteListener { release() }
      } catch (t: Throwable) {
        release()
        throw t
      }
    }

    fun release() {
      if (owners.decrementAndGet() == 0) bitmap.recycle()
    }
  }

  /** Takes ownership of `photo` and recycles it. Throws when the first pass fails. */
  fun read(photo: Bitmap): DocumentReading {
    val result = DocumentReading()
    val source = SharedBitmap(photo)
    try {
      val first = recognize(source)
      result.qrPayloads = first.qrPayloads
      result.textLines = first.lines.map { it.text }
      if (result.qrPayloads.isEmpty()) {
        bestEffort { readFlattened(photo, first, result) }
        if (result.qrPayloads.isEmpty()) bestEffort { result.qrPayloads = recognizeEnlargedQr(photo) }
        if (result.qrPayloads.isEmpty() && result.mrzLines.size < 2) {
          bestEffort { result.mrzLines = readMrz(photo, first.lines) }
        }
      }
      return result
    } finally {
      source.release()
    }
  }

  /** The second look may fail or run out of memory without losing what the first pass found. */
  private inline fun bestEffort(block: () -> Unit) {
    try {
      block()
    } catch (_: OutOfMemoryError) {
    } catch (_: Exception) {
    }
  }

  private fun readFlattened(photo: Bitmap, first: Pass, result: DocumentReading) {
    val flat = SharedBitmap(flatten(photo, first.lines) ?: return)
    try {
      val second = recognize(flat)
      result.qrPayloads = second.qrPayloads
      result.flatTextLines = second.lines.map { it.text }
      if (second.qrPayloads.isEmpty()) result.mrzLines = readMrz(flat.bitmap, second.lines)
    } finally {
      flat.release()
    }
  }

  // --- ML Kit ---

  private fun recognize(source: SharedBitmap): Pass {
    val barcodeTask = source.lend { barcodeScanner.process(it) }
    val textTask = source.lend { textRecognizer.process(it) }
    val barcodes = Tasks.await(barcodeTask, 15L, TimeUnit.SECONDS)
    val text = Tasks.await(textTask, 15L, TimeUnit.SECONDS)
    return Pass(payloads(barcodes), orderedLines(text))
  }

  /** ML Kit misses dense CCCD QRs on small photos because each module is only 2-3 px. */
  private fun recognizeEnlargedQr(photo: Bitmap): List<String> {
    val longEdge = max(photo.width, photo.height)
    if (longEdge !in 320..1799) return emptyList()
    val scale = min(3072, longEdge * 3).toFloat() / longEdge
    val enlarged = SharedBitmap(
      Bitmap.createScaledBitmap(photo, (photo.width * scale).roundToInt(), (photo.height * scale).roundToInt(), true)
    )
    try {
      return payloads(Tasks.await(enlarged.lend { barcodeScanner.process(it) }, 10L, TimeUnit.SECONDS))
    } finally {
      enlarged.release()
    }
  }

  private fun payloads(barcodes: List<Barcode>): List<String> =
    barcodes.mapNotNull { it.rawValue }.filter { it.isNotEmpty() }

  /**
   * Top to bottom, then left to right. Lines are first grouped into rows, which keeps the order stable
   * (a direct two-key comparison is not transitive and can make TimSort throw).
   */
  private fun orderedLines(result: Text): List<TextLine> {
    val lines = result.textBlocks.flatMap { it.lines }.mapNotNull { line ->
      val text = line.text.trim()
      if (text.isEmpty()) return@mapNotNull null
      val corners = line.cornerPoints
      val quad = if (corners?.size == 4) {
        FloatArray(8) { i -> (if (i % 2 == 0) corners[i / 2].x else corners[i / 2].y).toFloat() }
      } else {
        null
      }
      TextLine(text, line.boundingBox?.top ?: 0, line.boundingBox?.left ?: 0, quad)
    }
    val rows = mutableListOf<MutableList<TextLine>>()
    for (line in lines.sortedBy { it.top }) {
      val last = rows.lastOrNull()
      if (last != null && abs(line.top - last.first().top) <= 12) last.add(line) else rows.add(mutableListOf(line))
    }
    return rows.flatMap { row -> row.sortedBy { it.left } }
  }

  // --- Straightening ---

  /** Returns null when there is no text to measure the angle from. */
  private fun flatten(photo: Bitmap, lines: List<TextLine>): Bitmap? {
    val quads = lines.mapNotNull { it.quad }
    if (quads.isEmpty()) return null
    val longest = quads.maxBy { hypot(it[2] - it[0], it[3] - it[1]) }
    val angle = Math.toDegrees(atan2(longest[3] - longest[1], longest[2] - longest[0]).toDouble()).toFloat()

    val turn = Matrix().apply { setRotate(-angle, photo.width / 2f, photo.height / 2f) }
    val area = RectF()
    for (quad in quads) {
      val points = quad.copyOf()
      turn.mapPoints(points)
      for (i in points.indices step 2) {
        val x = points[i]
        val y = points[i + 1]
        if (area.isEmpty && i == 0 && quad === quads.first()) area.set(x, y, x, y) else area.union(x, y)
      }
    }
    // Room for the QR, which sits outside the text block on most cards.
    val margin = 0.25f * max(area.width(), area.height())
    area.inset(-margin, -margin)
    val whole = RectF(0f, 0f, photo.width.toFloat(), photo.height.toFloat())
    turn.mapRect(whole)
    if (!area.intersect(whole)) return null

    val longEdge = max(area.width(), area.height())
    if (min(area.width(), area.height()) < 100f) return null
    val scale = min(max(FLAT_LONG_EDGE / longEdge, 1f), 3f)
    turn.postTranslate(-area.left, -area.top)
    turn.postScale(scale, scale)
    val flat = Bitmap.createBitmap(
      max(1, (area.width() * scale).roundToInt()),
      max(1, (area.height() * scale).roundToInt()),
      Bitmap.Config.ARGB_8888
    )
    Canvas(flat).drawBitmap(photo, turn, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
    return flat
  }

  // --- MRZ ---

  private fun readMrz(bitmap: Bitmap, lines: List<TextLine>): List<String> {
    // Most photos without a QR still have no MRZ (card fronts): skip the grey copy for them.
    if (lines.none { line -> line.text.any { it in MRZ_FILLERS } }) return emptyList()
    val placed = lines.filter { it.quad != null }
    val quads = FloatArray(placed.size * 8) { i -> placed[i / 8].quad!![i % 8] }
    return MrzNative.read(context, bitmap, quads, placed.map { it.text })
  }

  private companion object {
    const val FLAT_LONG_EDGE = 2048f
    const val MRZ_FILLERS = "<«‹"
  }
}
