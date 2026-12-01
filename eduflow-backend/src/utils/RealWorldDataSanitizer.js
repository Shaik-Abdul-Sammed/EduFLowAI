/**
 * RealWorldDataSanitizer — Production-grade data cleaner for messy real-world educational data.
 *
 * Solves common real-world edge cases in Indian higher-education ERPs:
 * 1. Number parsing: Handles commas ("1,250"), Indian Lakhs/Crores ("2.5 Lakhs", "1.8 Cr"),
 *    currency signs ("₹ 25,000", "Rs. 25000/-"), percentages ("82.5%"), accounting negatives ("(5,000)").
 * 2. Date parsing: Handles Indian formats ("DD-MM-YYYY HH:mm:ss", "DD/MM/YYYY"), Unix epoch seconds (10 digits),
 *    milliseconds (13 digits), and prevents V8 "RangeError: Invalid time value" crashes.
 * 3. Percentage normalization: Distinguishes fractional ratios (0.75 -> 75%) from raw percentages.
 * 4. CGPA & Marks normalization: Normalizes US 4.0 GPA, percentages, and handles exam codes ("MP", "AB", "DT").
 * 5. Robust CSV parsing: Strips UTF-8 BOM, handles CRLF, detects delimiters (comma, semicolon, tab),
 *    and parses quoted strings with internal commas.
 */

export class RealWorldDataSanitizer {
  /**
   * Safely parses numeric values from messy real-world string inputs.
   *
   * @param {any} val
   * @param {number} fallback
   * @returns {number}
   */
  static parseNumeric(val, fallback = 0) {
    if (val === null || val === undefined || val === '') return fallback
    if (typeof val === 'number') return Number.isNaN(val) ? fallback : val

    let str = String(val).trim().replace(/[\u00A0\u200B]/g, ' ')

    // 1. Check Indian Lakhs / Crores denominations (e.g. "2.5L", "2.5 Lakhs", "1.8 Cr")
    const lakhMatch = str.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:lakhs?|lac|l)\b/i)
    if (lakhMatch) return parseFloat(lakhMatch[1]) * 100000

    const crMatch = str.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:crores?|cr)\b/i)
    if (crMatch) return parseFloat(crMatch[1]) * 10000000

    // 2. Accounting negative representation e.g. "(5,000)" -> "-5000"
    if (/^\(.*\)$/.test(str)) {
      str = '-' + str.slice(1, -1)
    }

    // 3. Strip currency symbols, commas, trailing "/-", percent signs, whitespace
    str = str.replace(/[₹$€£]|INR|Rs\.?|\/-|%|,|\s/gi, '')

    // 4. Handle "k" suffix e.g. "25k" -> 25000
    const kMatch = str.match(/^([+-]?\d+(?:\.\d+)?)\s*k$/i)
    if (kMatch) return parseFloat(kMatch[1]) * 1000

    const n = parseFloat(str)
    return Number.isNaN(n) ? fallback : n
  }

  /**
   * Safely parses dates from various real-world biometric and bank formats.
   * Never throws "RangeError: Invalid time value".
   *
   * @param {any} val
   * @param {Date} fallback
   * @returns {Date}
   */
  static parseDate(val, fallback = new Date()) {
    if (!val) return fallback
    if (val instanceof Date) return Number.isNaN(val.getTime()) ? fallback : val

    const str = String(val).trim()
    if (!str || str.toLowerCase() === 'invalid date' || str.toLowerCase() === 'null') {
      return fallback
    }

    // 1. Unix timestamp in seconds (10 digits) e.g. 1764500000
    if (/^\d{10}$/.test(str)) {
      const d = new Date(Number(str) * 1000)
      return Number.isNaN(d.getTime()) ? fallback : d
    }

    // 2. Unix timestamp in milliseconds (13 digits)
    if (/^\d{13}$/.test(str)) {
      const d = new Date(Number(str))
      return Number.isNaN(d.getTime()) ? fallback : d
    }

    // 3. Indian / European date format: DD-MM-YYYY or DD/MM/YYYY with optional time
    const ddmmyyyy = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/)
    if (ddmmyyyy) {
      const [_, d, m, y, hh = 0, mm = 0, ss = 0] = ddmmyyyy
      const parsed = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))
      return Number.isNaN(parsed.getTime()) ? fallback : parsed
    }

    // 4. ISO or standard format
    const standard = new Date(str)
    return Number.isNaN(standard.getTime()) ? fallback : standard
  }

  /**
   * Normalizes percentage values.
   * Auto-converts fractions (0.75 -> 75.0%) and handles dirty inputs.
   *
   * @param {any} val
   * @param {number} fallback
   * @returns {number}
   */
  static parsePercentage(val, fallback = 0) {
    if (val === null || val === undefined || val === '') return fallback

    const num = this.parseNumeric(val, fallback)
    if (Number.isNaN(num)) return fallback

    // If given as ratio between 0 and 1.0 (e.g. 0.85 -> 85.0%)
    if (num > 0 && num <= 1.0) {
      return Number((num * 100).toFixed(1))
    }

    return Number(Math.max(0, Math.min(100, num)).toFixed(1))
  }

  /**
   * Normalizes CGPA / GPA to a standard 10.0 scale.
   * Handles scale conversions (4.0 -> 10.0), percentages (84% -> 8.4),
   * and academic exam status codes (MP, AB, DT -> 0.0).
   *
   * @param {any} val
   * @param {number} fallback
   * @returns {number}
   */
  static parseCGPA(val, fallback = 7.0) {
    if (val === null || val === undefined || val === '') return fallback

    const str = String(val).trim().toUpperCase()
    // Academic exam anomaly codes
    if (['MP', 'MALPRACTICE', 'AB', 'ABSENT', 'DT', 'DETAINED', 'WITHHELD', 'W/H'].includes(str)) {
      return 0.0
    }

    // Handle "8.4/10" or "3.8/4.0"
    const ratioMatch = str.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/)
    if (ratioMatch) {
      const score = parseFloat(ratioMatch[1])
      const maxScale = parseFloat(ratioMatch[2])
      if (maxScale > 0) {
        return Number(((score / maxScale) * 10.0).toFixed(2))
      }
    }

    const num = this.parseNumeric(str, fallback)
    if (Number.isNaN(num)) return fallback

    // If entered as percentage e.g. 84.5% -> 8.45
    if (num > 10.0 && num <= 100.0) {
      return Number((num / 10.0).toFixed(2))
    }

    // If entered on 4-point scale e.g. 3.8 -> 9.5
    if (num > 0 && num <= 4.0 && str.includes('/4')) {
      return Number(((num / 4.0) * 10.0).toFixed(2))
    }

    return Number(Math.max(0, Math.min(10.0, num)).toFixed(2))
  }

  /**
   * Robust CSV parser that handles BOM, CRLF, multi-delimiters, and quoted cells.
   *
   * @param {string} content
   * @returns {Array<object>}
   */
  static parseCSV(content) {
    if (!content || typeof content !== 'string') return []

    // 1. Strip UTF-8 BOM marker if present
    let clean = content.replace(/^\uFEFF/, '').trim()
    const lines = clean.split(/\r?\n/).filter(line => line.trim().length > 0)
    if (lines.length < 2) return []

    // 2. Identify potential header line (skip bank metadata preambles if any)
    let headerLineIdx = 0
    for (let i = 0; i < Math.min(5, lines.length); i++) {
      const lineLower = lines[i].toLowerCase()
      if (lineLower.includes('roll') || lineLower.includes('student') || lineLower.includes('date') ||
          lineLower.includes('utr') || lineLower.includes('amount') || lineLower.includes('id') ||
          lineLower.includes('name') || lineLower.includes('department')) {
        headerLineIdx = i
        break
      }
    }

    const headerLine = lines[headerLineIdx]

    // 3. Detect delimiter: comma, semicolon, or tab
    const commaCount = (headerLine.match(/,/g) || []).length
    const semiCount = (headerLine.match(/;/g) || []).length
    const tabCount = (headerLine.match(/\t/g) || []).length
    let delim = ','
    if (semiCount > commaCount && semiCount > tabCount) delim = ';'
    if (tabCount > commaCount && tabCount > semiCount) delim = '\t'

    function splitRow(line) {
      const cells = []
      let insideQuote = false
      let current = ''
      for (let i = 0; i < line.length; i++) {
        const char = line[i]
        if (char === '"') {
          if (insideQuote && line[i + 1] === '"') {
            current += '"'
            i++
          } else {
            insideQuote = !insideQuote
          }
        } else if (char === delim && !insideQuote) {
          cells.push(current.trim())
          current = ''
        } else {
          current += char
        }
      }
      cells.push(current.trim())
      return cells
    }

    const rawHeaders = splitRow(headerLine)
    const canonicalHeaders = rawHeaders.map(h => {
      let key = h.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '')
      if (['roll_no', 'roll_number', 'rollno', 'ht_no', 'usn', 'student_id'].includes(key)) {
        return 'roll_number'
      }
      if (['name', 'student_name', 'full_name', 'candidate_name'].includes(key)) {
        return 'student_name'
      }
      if (['dept', 'branch', 'department_name'].includes(key)) {
        return 'department'
      }
      if (['att', 'attendance', 'att_pct', 'attendance_pct', 'attendance_percentage'].includes(key)) {
        return 'attendance_percentage'
      }
      if (['ref_no', 'utr', 'utr_number', 'txn_id', 'transaction_id'].includes(key)) {
        return 'utr'
      }
      return key || 'unnamed'
    })

    const rows = []
    for (let i = headerLineIdx + 1; i < lines.length; i++) {
      const line = lines[i].trim()
      if (!line) continue
      const cells = splitRow(line)
      const row = {}
      canonicalHeaders.forEach((col, idx) => {
        row[col] = cells[idx] !== undefined ? cells[idx] : ''
      })
      rows.push(row)
    }

    return rows
  }

  /**
   * Parses messy CSV exports and quarantines malformed rows missing required fields
   * or containing only empty cells so legacy Excel/Tally exports never corrupt DB state.
   *
   * @param {string} csvText
   * @param {string[]} requiredFields
   * @returns {{ validRows: Array, quarantinedRows: Array, totalRows: number }}
   */
  /**
   * Neutralizes spreadsheet formula injection (=, +, -, @) while preserving valid negative numbers.
   */
  static sanitizeCSVCell(val) {
    const str = String(val ?? '').trim()
    if (!str) return ''
    if (/^[=+\-@\t\r]/.test(str) && !/^-\d+(?:\.\d+)?$/.test(str)) {
      return `'${str}`
    }
    return str
  }

  /**
   * Strips unsafe HTML/script tags and event handlers from untrusted inputs.
   */
  static stripHtmlTags(val) {
    return String(val ?? '')
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, '')
      .replace(/on\w+\s*=/gi, '')
      .trim()
  }

  /**
   * Sanitizes uploaded filenames against path traversal and null-byte/control characters.
   */
  static sanitizeFilename(name) {
    const base = String(name ?? 'upload.bin').replace(/^.*[\\/]/, '')
    const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '.')
    return cleaned || 'upload.bin'
  }

  static parseCSVWithQuarantine(csvText, requiredFields = []) {
    const rows = this.parseCSV(csvText)
    const validRows = []
    const quarantinedRows = []

    rows.forEach((row, idx) => {
      const values = Object.values(row)
      const allEmpty = values.length === 0 || values.every((v) => String(v || '').trim() === '')
      if (allEmpty) {
        quarantinedRows.push({ rowNumber: idx + 1, row, reason: 'Empty or corrupted row' })
        return
      }

      const missing = requiredFields.filter((f) => !row[f] || String(row[f]).trim() === '')
      if (missing.length > 0) {
        quarantinedRows.push({
          rowNumber: idx + 1,
          row,
          reason: `Missing required field(s): ${missing.join(', ')}`,
        })
        return
      }

      const sanitizedRow = {}
      for (const [k, v] of Object.entries(row)) {
        sanitizedRow[k] = this.sanitizeCSVCell(v)
      }
      validRows.push(sanitizedRow)
    })

    return {
      validRows,
      quarantinedRows,
      totalRows: rows.length,
    }
  }
}

export default RealWorldDataSanitizer
