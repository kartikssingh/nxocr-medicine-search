/**
 * Words with boxes -> a bill: supplier, invoice number, date and item lines.
 *
 * Works the same whatever read the words (PaddleOCR, Tesseract or a PDF's text
 * layer):
 *   1. Straighten: a photo is rarely square to the camera. The slant is the
 *      median angle between each word and its right-hand neighbour on the same
 *      line, and every box is turned back by it.
 *   2. Rows: words whose centres sit at about the same height form a row.
 *   3. Header: the row with the most column headings (Product, Batch, Exp, Qty,
 *      Rate, MRP, Amount...) decides the columns and where each one starts.
 *   4. Lines: each row below the header, until a "Total" row, is split into
 *      columns by where its words start, and each value is cleaned up: expiry to
 *      MM/YYYY, numbers with OCR look-alikes fixed (O -> 0, S -> 5 in numbers).
 *
 * This is a small, general demo reader. It expects one table with a heading
 * row and values that start under their headings.
 */

const HEADINGS = [
    ['name', /^(product|products|item|items|description|particulars|name)$/],
    ['batch', /^(batch|batchno|b\.no)$/],
    ['expiry', /^(exp|exp\.|expiry|expdt|exp\.dt)$/],
    ['qty', /^(qty|qty\.|quantity)$/],
    ['rate', /^(rate|price|ptr)$/],
    ['mrp', /^(mrp|m\.r\.p|m\.r\.p\.)$/],
    ['amount', /^(amount|amt|total|value|net)$/],
    ['other', /^(sr|s\.no|sno|hsn|gst%|gst|free|pack|disc|disc%|cgst|sgst|tax)$/],
]
const headingOf = (text) => {
    const t = text.toLowerCase().replace(/[:]+$/, '')
    for(const [field, re] of HEADINGS) if(re.test(t)) return field
    return null
}
const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 }

const median = (values) => {
    if(!values.length) return 0
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)]
}

/** The page's slant, in radians, from neighbouring words on the same line. */
export const skewOf = (words) => {
    const angles = []
    const centres = words.map((w) => ({ x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2, h: w.y1 - w.y0, w }))
    for(const a of centres){
        let best = null
        for(const b of centres){
            if(b.w.x0 <= a.w.x1 || b.w.x0 - a.w.x1 > 6 * a.h) continue
            if(Math.abs(b.y - a.y) > 0.6 * a.h) continue
            if(!best || b.w.x0 < best.w.x0) best = b
        }
        if(best) angles.push(Math.atan2(best.y - a.y, best.x - a.x))
    }
    return angles.length >= 5 ? median(angles) : 0
}

/** Words turned back by the slant, grouped into rows top to bottom, each row left to right. */
export const rowsOf = (words) => {
    const angle = skewOf(words)
    const cos = Math.cos(-angle), sin = Math.sin(-angle)
    const turned = words.map((w) => {
        const cx = (w.x0 + w.x1) / 2, cy = (w.y0 + w.y1) / 2
        const x = cx * cos - cy * sin, y = cx * sin + cy * cos
        const hw = (w.x1 - w.x0) / 2, hh = (w.y1 - w.y0) / 2
        return { ...w, x0: x - hw, x1: x + hw, y0: y - hh, y1: y + hh, cy: y }
    })
    const height = median(turned.map((w) => w.y1 - w.y0)) || 10
    turned.sort((a, b) => a.cy - b.cy)
    const rows = []
    for(const word of turned){
        const row = rows.at(-1)
        if(row && Math.abs(word.cy - row.cy) < 0.6 * height){
            row.words.push(word)
            row.cy = row.words.reduce((s, w) => s + w.cy, 0) / row.words.length
        } else {
            rows.push({ cy: word.cy, words: [word] })
        }
    }
    for(const row of rows){
        row.words.sort((a, b) => a.x0 - b.x0)
        row.text = row.words.map((w) => w.text).join(' ')
    }
    return { rows, angle, height }
}

/** Fix letters OCR often reads in place of digits, inside something that should be a number. */
const digits = (text) => text.toUpperCase().replace(/[O]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/,/g, '')

export const parseNumber = (text) => {
    const match = digits(text || '').match(/-?\d+(?:\.\d+)?/)
    return match ? Number(match[0]) : null
}

/** "09/28", "9/2028", "SEP-2029", "SEP-29", "09-2028" -> "09/2028". */
export const parseExpiry = (text) => {
    const t = String(text || '').toUpperCase().replace(/\s+/g, '')
    let m = t.match(/^([A-Z]{3})[-/.]?(\d{2}|\d{4})$/)
    if(m && MONTHS[m[1]]) return `${String(MONTHS[m[1]]).padStart(2, '0')}/${m[2].length === 2 ? '20' + m[2] : m[2]}`
    m = digits(t).match(/^(\d{1,2})[-/.](\d{2}|\d{4})$/)
    if(m && +m[1] >= 1 && +m[1] <= 12) return `${m[1].padStart(2, '0')}/${m[2].length === 2 ? '20' + m[2] : m[2]}`
    return null
}

const FORMS = 'TABLET|TABLETS|TAB|CAPSULE|CAPSULES|CAP|SYRUP|SUSPENSION|CREAM|GEL|OINTMENT|INHALER|SACHET|DROPS|INJECTION|LOTION|POWDER'
const UNITS = 'MG|MCG|ML|IU|GM|G'

/**
 * Put back spaces OCR sometimes drops in a medicine name:
 * "NODUQUIL40MGTABLET" -> "NODUQUIL 40 MG TABLET". Only at clear boundaries
 * (two or more letters next to a number, a unit or a dose form glued to the
 * next word), so a correctly spaced name, or one like "D3", is left alone.
 */
export const respaceName = (name) => String(name || '')
    .replace(/([A-Z]{2,})(\d)/g, '$1 $2')
    .replace(/(\d)([A-Z]{2,}|%)/g, '$1 $2')
    .replace(new RegExp(`\\b(${UNITS})(${FORMS})\\b`, 'g'), '$1 $2')
    .replace(new RegExp(`%(?=[A-Z])`, 'g'), '% ')
    .replace(new RegExp(`([A-Z]{3,})(${FORMS})$`), (m, a, b) => (a.endsWith(' ') ? m : `${a} ${b}`))
    .replace(/(\d) (%)/g, '$1$2')
    .replace(/\s+/g, ' ').trim()

/** Column headings and where each column starts. */
const findHeader = (rows) => {
    let best = null
    rows.forEach((row, index) => {
        const fields = row.words.map((w) => headingOf(w.text))
        const known = new Set(fields.filter((f) => f && f !== 'other'))
        if(known.size >= 3 && (!best || known.size > best.known)) best = { index, fields, known: known.size }
    })
    if(!best) return null
    const row = rows[best.index]
    const columns = []
    row.words.forEach((word, i) => {
        const field = best.fields[i]
        const last = columns.at(-1)
        // A word that is not a heading on its own ("No" in "Batch No", "Name" in
        // "Product Name") belongs to the heading just before it.
        if(!field && last){ last.x1 = word.x1; return }
        if(field && last && last.field === field && word.x0 - last.x1 < 2 * (word.y1 - word.y0)){ last.x1 = word.x1; return }
        columns.push({ field: field || 'other', x0: word.x0, x1: word.x1 })
    })
    return { index: best.index, columns }
}

const STOP = /^(grand|sub|total|net|amount in words|rupees)/i

/** Words (from any reader) -> the bill. */
export const billFromWords = (words) => {
    const { rows, height } = rowsOf(words)
    const header = findHeader(rows)
    const allText = rows.map((r) => r.text).join('\n')

    const invoiceNo = allText.match(/(?:invoice|bill)\s*(?:no|number)\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{2,}?)(?=date|\s|$)/im)?.[1] || null
    const date = allText.match(/date\s*[:\-]?\s*(\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4})/i)?.[1] || null
    const supplier = rows.find((r) => /[A-Za-z]{3}/.test(r.text) && !/invoice|gstin|date|tax/i.test(r.text))?.text || null

    const items = []
    if(header){
        const { columns } = header
        const slack = 0.5 * height
        for(const row of rows.slice(header.index + 1)){
            if(STOP.test(row.text.trim())) break
            if(!/\d/.test(row.text)) continue
            const cells = Object.fromEntries(columns.map((c) => [c.field, []]))
            for(const word of row.words){
                let column = columns[0]
                for(const c of columns) if(word.x0 >= c.x0 - slack) column = c
                cells[column.field].push(word.text)
            }
            const text = (field) => (cells[field] || []).join(' ').trim()
            const item = {
                name: respaceName(text('name').toUpperCase()) || null,
                batch: text('batch').toUpperCase().replace(/\s+/g, '') || null,
                expiry: parseExpiry(text('expiry')),
                qty: parseNumber(text('qty')),
                rate: parseNumber(text('rate')),
                mrp: parseNumber(text('mrp')),
                amount: parseNumber(text('amount')),
            }
            if(item.name && (item.qty !== null || item.amount !== null)) items.push(item)
        }
    }
    return { supplier, invoiceNo, date, items }
}
