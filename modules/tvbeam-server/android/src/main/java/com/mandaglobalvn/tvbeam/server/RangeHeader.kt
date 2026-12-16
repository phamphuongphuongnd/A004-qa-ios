package com.mandaglobalvn.tvbeam.server

/** What to send for a request's Range header, for a file of a known size. */
sealed interface RangeResult {
  /** No Range, or one we may ignore (RFC 9110 §14.2): 200 with everything. */
  data object Whole : RangeResult
  /** 206, both ends included. */
  data class Part(val first: Long, val last: Long) : RangeResult
  /** 416 with `Content-Range: bytes * /size`. */
  data object Unsatisfiable : RangeResult
}

private val ONE_RANGE = Regex("""^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$""", RegexOption.IGNORE_CASE)

/** Several ranges in one header would need a multipart answer, which TVs do not read: they get the whole file. */
fun parseRange(header: String?, size: Long): RangeResult {
  val match = header?.let { ONE_RANGE.find(it) } ?: return RangeResult.Whole
  val (from, to) = match.destructured
  if (from.isEmpty() && to.isEmpty()) return RangeResult.Whole
  if (from.isEmpty()) {
    // "the last N bytes"; a number too long for 64 bits is simply more than the file has.
    val count = to.toLongOrNull() ?: Long.MAX_VALUE
    if (count == 0L || size == 0L) return RangeResult.Unsatisfiable
    return RangeResult.Part(maxOf(0L, size - count), size - 1)
  }
  val first = from.toLongOrNull() ?: return RangeResult.Unsatisfiable
  val last = if (to.isEmpty()) Long.MAX_VALUE else to.toLongOrNull() ?: Long.MAX_VALUE
  if (last < first) return RangeResult.Whole
  if (first >= size) return RangeResult.Unsatisfiable
  return RangeResult.Part(first, minOf(last, size - 1))
}
