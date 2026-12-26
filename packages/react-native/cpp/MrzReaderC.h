#pragma once

#include <stddef.h>
#include <stdint.h>

/**
 * C entry points of the MRZ line reader, so Swift and JNI can call it without C++ types.
 * The reader is immutable after creation: one instance can serve several threads.
 */
#ifdef __cplusplus
extern "C" {
#endif

typedef struct TinyMrzReader TinyMrzReader;

/** Loads the `MRZ1` model (`assets/mrz_ocr.bin`). Returns NULL when the bytes are not a valid model. */
TinyMrzReader* tiny_mrz_create(const uint8_t* model, size_t size);

void tiny_mrz_destroy(TinyMrzReader* reader);

/**
 * Reads the MRZ rows of one document.
 *
 * @param gray      8-bit grey pixels, top row first.
 * @param quads     8 floats per OCR text line, in pixels: top-left, top-right, bottom-right, bottom-left,
 *                  relative to the reading direction of the text.
 * @param texts     The OCR text of those lines (UTF-8), separated by '\n', in the same order.
 * @return Rows top to bottom separated by '\n' (empty when there is no MRZ). Free with tiny_mrz_free().
 */
char* tiny_mrz_read(const TinyMrzReader* reader, const uint8_t* gray, size_t width, size_t height,
                    size_t stride, const float* quads, size_t lineCount, const char* texts);

void tiny_mrz_free(char* text);

#ifdef __cplusplus
}
#endif
