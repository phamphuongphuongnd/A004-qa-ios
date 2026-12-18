package com.mandaglobalvn.tvbeam.server

import java.text.Normalizer

/** One file of the phone's library, as listed. Times in epoch ms. */
class LibraryRow(
  val id: Long,
  val name: String,
  val mime: String?,
  val size: Long,
  /** When it was taken; the file's own date for what has no such date (screenshots, downloads, music). */
  val date: Long,
  val folderId: String,
  val folder: String,
  val durationMs: Long = 0,
  val width: Int = 0,
  val height: Int = 0,
  /** Music only. */
  val title: String? = null,
  val artist: String? = null,
  val album: String? = null,
  val albumId: String? = null,
  val locked: Boolean = false,
) {
  // Only searching and sorting by name need these: 5,000 photos must not wait for them (P-01).
  val words by lazy(LazyThreadSafetyMode.PUBLICATION) { foldForSearch(listOfNotNull(name, title, artist, album).joinToString(" ")) }
  val sortName by lazy(LazyThreadSafetyMode.PUBLICATION) { foldForSearch(title ?: name) }
}

class LibraryGroup(val id: String, val name: String, val detail: String?, val cover: LibraryRow) {
  var count = 0
  var newest = 0L
}

enum class LibrarySort { NEWEST, OLDEST, NAME, LARGEST }
enum class LibraryGrouping { FOLDER, ARTIST, ALBUM }

/**
 * All rows of one kind, kept on the native side: JS gets pages. Sorting and searching happen here because MediaStore
 * cannot: photos without a date taken would all land at one end, names would sort 1, 10, 2, and "ky nghi" would not
 * find "Kỳ nghỉ".
 */
class LibraryIndex(private val rows: List<LibraryRow>) {
  /** The lists of the last few questions: the next page must not sort 50,000 rows again. */
  private val recent = object : LinkedHashMap<String, List<LibraryRow>>(8, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<LibraryRow>>) = size > 6
  }

  /** [group] = an id from [groups] with the same grouping. */
  @Synchronized
  fun list(sort: LibrarySort, grouping: LibraryGrouping?, group: String?, search: String?): List<LibraryRow> =
    recent.getOrPut("$sort|$grouping|$group|$search") {
      val terms = search?.let(::foldForSearch)?.split(' ')?.filter { it.isNotEmpty() } ?: emptyList()
      rows.asSequence()
        .filter { grouping == null || group == null || groupId(it, grouping) == group }
        .filter { row -> terms.all { it in row.words } }
        .sortedWith(
          when (sort) {
            LibrarySort.NEWEST -> compareByDescending<LibraryRow> { it.date }.thenByDescending { it.id }
            LibrarySort.OLDEST -> compareBy<LibraryRow> { it.date }.thenBy { it.id }
            LibrarySort.NAME -> Comparator<LibraryRow> { a, b -> compareNatural(a.sortName, b.sortName) }.thenBy { it.id }
            LibrarySort.LARGEST -> compareByDescending<LibraryRow> { it.size }.thenByDescending { it.id }
          },
        )
        .toList()
    }

  /** Folders: the one with the newest file first. Artists and albums: by name, the nameless one last. */
  fun groups(grouping: LibraryGrouping, search: String?): List<LibraryGroup> {
    val terms = search?.let(::foldForSearch)?.split(' ')?.filter { it.isNotEmpty() } ?: emptyList()
    val found = LinkedHashMap<String, LibraryGroup>()
    for (row in list(LibrarySort.NEWEST, null, null, null)) {
      val group = found.getOrPut(groupId(row, grouping)) {
        when (grouping) {
          LibraryGrouping.FOLDER -> LibraryGroup(row.folderId, row.folder, null, row)
          LibraryGrouping.ARTIST -> LibraryGroup(groupId(row, grouping), row.artist ?: "", null, row)
          LibraryGrouping.ALBUM -> LibraryGroup(groupId(row, grouping), row.album ?: "", row.artist, row)
        }
      }
      group.count++
      if (row.date > group.newest) group.newest = row.date
    }
    val all = found.values.filter { g -> foldForSearch(g.name).let { name -> terms.all { it in name } } }
    if (grouping == LibraryGrouping.FOLDER) return all
    return all.sortedWith { a, b ->
      if (a.name.isEmpty() != b.name.isEmpty()) a.name.isEmpty().compareTo(b.name.isEmpty())
      else compareNatural(foldForSearch(a.name), foldForSearch(b.name))
    }
  }

  private fun groupId(row: LibraryRow, grouping: LibraryGrouping) = when (grouping) {
    LibraryGrouping.FOLDER -> row.folderId
    LibraryGrouping.ARTIST -> row.artist?.let(::foldForSearch) ?: ""
    LibraryGrouping.ALBUM -> if (row.album == null) "" else row.albumId ?: foldForSearch(row.album)
  }
}

private val MARKS = Regex("\\p{Mn}+")

/** Lower case without accents: "Kỳ nghỉ Đà Lạt" → "ky nghi da lat". */
fun foldForSearch(text: String): String {
  if (text.all { it.code < 128 }) return text.lowercase()
  return Normalizer.normalize(text, Normalizer.Form.NFD).replace(MARKS, "").lowercase().replace('đ', 'd')
}

/** Numbers inside names by value: IMG_2 before IMG_10. */
fun compareNatural(a: String, b: String): Int {
  var i = 0
  var j = 0
  while (i < a.length && j < b.length) {
    if (a[i].isDigit() && b[j].isDigit()) {
      val fromA = i
      val fromB = j
      while (i < a.length && a[i].isDigit()) i++
      while (j < b.length && b[j].isDigit()) j++
      val x = a.substring(fromA, i).trimStart('0')
      val y = b.substring(fromB, j).trimStart('0')
      val order = if (x.length != y.length) x.length - y.length else x.compareTo(y)
      if (order != 0) return order
    } else {
      val order = a[i].compareTo(b[j])
      if (order != 0) return order
      i++
      j++
    }
  }
  return (a.length - i) - (b.length - j)
}
