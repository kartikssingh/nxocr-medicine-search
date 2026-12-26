/**
 * Medicine search: character n-gram embeddings, stored as int8, searched by a
 * full scan. No vector database.
 *
 * How a piece of text becomes a vector (the "hashing trick"):
 *   1. Split it into upper-case words.
 *   2. Every word gives features: the whole word, and its character 3-grams
 *      with ^ and $ marking the start and end ("^PA", "PAR", ... "OL$").
 *   3. Each feature is hashed (FNV-1a, 32 bit) to one of DIM buckets, and a
 *      second hash picks a sign of +1 or -1, so unrelated features that share a
 *      bucket cancel out as often as they add up.
 *   4. Repeated features are damped (1 + ln count), then the vector is scaled to
 *      unit length, so a dot product of two vectors is their cosine similarity.
 *   5. Each component (already between -1 and 1) is stored as round(x * 127):
 *      one signed byte per dimension.
 *
 * A misspelt name still shares most of its 3-grams with the right one, so it
 * lands close to it. Two brands of one molecule share the molecule's words.
 */

export const DIM = 256
const SCALE = 127

/** FNV-1a, 32 bit. Fast and well spread; not meant to be secure. */
export const fnv1a = (text) => {
    let hash = 0x811c9dc5
    for(let i = 0; i < text.length; i++){
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return hash >>> 0
}

/** Upper-case words; "500mg" stays one word, punctuation splits. */
export const tokenize = (text) =>
    String(text || '').toUpperCase().split(/[^A-Z0-9.]+/).map((w) => w.replace(/^\.+|\.+$/g, '')).filter(Boolean)

/** The features of a text, with how often each occurs. */
export const features = (text) => {
    const counts = new Map()
    const add = (feature, weight) => {
        const entry = counts.get(feature)
        if(entry) entry.count++
        else counts.set(feature, { weight, count: 1 })
    }
    for(const word of tokenize(text)){
        add(`w:${word}`, 2)
        const padded = `^${word}$`
        for(let i = 0; i + 3 <= padded.length; i++) add(`g:${padded.slice(i, i + 3)}`, 1)
    }
    return counts
}

/** Text to a unit-length Float32Array of `dim` components. */
export const embed = (text, dim = DIM) => {
    const vector = new Float32Array(dim)
    for(const [feature, { weight, count }] of features(text)){
        const bucket = fnv1a(feature) % dim
        const sign = fnv1a(`${feature}~`) & 1 ? -1 : 1
        vector[bucket] += sign * weight * (1 + Math.log(count))
    }
    let norm = 0
    for(let i = 0; i < dim; i++) norm += vector[i] * vector[i]
    norm = Math.sqrt(norm)
    if(norm > 0) for(let i = 0; i < dim; i++) vector[i] /= norm
    return vector
}

/** Unit float vector to int8, written into `out` at `offset`. */
export const quantize = (vector, out = new Int8Array(vector.length), offset = 0) => {
    for(let i = 0; i < vector.length; i++){
        out[offset + i] = Math.max(-SCALE, Math.min(SCALE, Math.round(vector[i] * SCALE)))
    }
    return out
}

/** The text a medicine is embedded from. */
export const medicineText = (m) => [m.name, m.generic, m.form].filter(Boolean).join(' ')

/**
 * All vectors end to end in one Int8Array (rows x dim), plus the items.
 * One contiguous block is a straight linear scan for the CPU.
 */
export class MedicineIndex {
    constructor(items, matrix, dim = DIM){
        this.items = items
        this.matrix = matrix
        this.dim = dim
    }

    static build(items, dim = DIM){
        const matrix = new Int8Array(items.length * dim)
        items.forEach((item, row) => quantize(embed(medicineText(item), dim), matrix, row * dim))
        return new MedicineIndex(items, matrix, dim)
    }

    /** Bytes the vectors take. */
    get bytes(){ return this.matrix.byteLength }

    /**
     * The `limit` rows closest to a query vector, best first. Full scan: every
     * row gets a dot product, and a small sorted list keeps the best few.
     */
    nearest(queryVector, { limit = 5, skip = -1 } = {}){
        const { dim, matrix } = this
        const query = quantize(queryVector)
        const rows = matrix.length / dim
        const best = []
        for(let row = 0; row < rows; row++){
            if(row === skip) continue
            const offset = row * dim
            let dot = 0
            for(let i = 0; i < dim; i++) dot += query[i] * matrix[offset + i]
            if(best.length === limit && dot <= best[best.length - 1].dot) continue
            let at = best.length
            while(at > 0 && best[at - 1].dot < dot) at--
            best.splice(at, 0, { row, dot })
            if(best.length > limit) best.pop()
        }
        return best.map(({ row, dot }) => ({ ...this.items[row], score: +(dot / (SCALE * SCALE)).toFixed(4) }))
    }

    /** Search by free text, e.g. a misspelt name typed at the counter. */
    search(text, options){ return this.nearest(embed(text, this.dim), options) }

    /** Medicines like the one at `row`, never including itself. */
    similarTo(row, options = {}){
        return this.nearest(embed(medicineText(this.items[row]), this.dim), { ...options, skip: row })
    }
}
