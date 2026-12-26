/**
 * PaddleOCR (PP-OCRv4 mobile) on ONNX Runtime, written out by hand: no Python,
 * no PaddlePaddle, just two ONNX models.
 *
 *   1. DETECTION (det.onnx, a DB "differentiable binarisation" network). The page
 *      is shrunk so its long side is at most 960 px (a multiple of 32), and the
 *      model returns, for every pixel, how likely it is to be inside text. Pixels
 *      above 0.3 are joined into connected regions; each region whose average
 *      score is high enough becomes a box, grown a little (DB predicts a shrunk
 *      text core) and scaled back to the page.
 *   2. RECOGNITION (rec.onnx, an SVTR/CTC network). Each box is cut out, resized
 *      to 48 px high, and read. The model gives, for each time step across the
 *      strip, a score for every character in keys.txt plus a "blank". The best
 *      character per step, with repeats and blanks removed, is the text (CTC
 *      greedy decoding). The step a letter was read at tells where it sits, so
 *      a strip such as "BS9966   SEP-2029" is split into words that each have
 *      their own box.
 */

import fs from 'node:fs'
import path from 'node:path'
import { resize, crop, rotate } from './image.js'
import { skewOf } from './layout.js'

const DET_MAX_SIDE = 960
const DET_THRESHOLD = 0.3
const DET_BOX_SCORE = 0.6
const UNCLIP_RATIO = 1.5
const REC_HEIGHT = 48
// PaddleOCR normalises in OpenCV's BGR channel order.
const MEAN = [0.406, 0.456, 0.485], STD = [0.225, 0.224, 0.229]

const loaded = new Map() // model folder -> loading promise

/** Load the two models once. Throws if ONNX Runtime or the models are missing. */
export const loadPaddle = (modelDir) => {
    if(!loaded.has(modelDir)){
        loaded.set(modelDir, (async () => {
            const ort = (await import('onnxruntime-node')).default
            for(const f of ['det.onnx', 'rec.onnx', 'keys.txt']){
                if(!fs.existsSync(path.join(modelDir, f))) throw new Error(`missing ${path.join(modelDir, f)} - run: npm run models`)
            }
            const options = { graphOptimizationLevel: 'all' }
            const det = await ort.InferenceSession.create(path.join(modelDir, 'det.onnx'), options)
            const rec = await ort.InferenceSession.create(path.join(modelDir, 'rec.onnx'), options)
            const lines = fs.readFileSync(path.join(modelDir, 'keys.txt'), 'utf8').split('\n')
            if(lines.at(-1) === '') lines.pop()
            const keys = ['<blank>', ...lines, ' ']
            return { ort, det, rec, keys }
        })().catch((error) => { loaded.delete(modelDir); throw error }))
    }
    return loaded.get(modelDir)
}

/** RGB image to a [1, 3, h, w] float tensor, normalised per channel (BGR order). */
const toTensor = (ort, img, mean, std) => {
    const { width: w, height: h, data } = img
    const plane = w * h
    const out = new Float32Array(3 * plane)
    for(let i = 0; i < plane; i++){
        for(let c = 0; c < 3; c++){
            const value = data[i * 3 + (2 - c)] / 255
            out[c * plane + i] = (value - mean[c]) / std[c]
        }
    }
    return new ort.Tensor('float32', out, [1, 3, h, w])
}

/** Text boxes on the page, in page pixels. */
export const detect = async (models, img) => {
    const { ort, det } = models
    const scale = Math.min(1, DET_MAX_SIDE / Math.max(img.width, img.height))
    const w = Math.max(32, Math.round(img.width * scale / 32) * 32)
    const h = Math.max(32, Math.round(img.height * scale / 32) * 32)
    const input = toTensor(ort, resize(img, w, h), MEAN, STD)
    const output = await det.run({ [det.inputNames[0]]: input })
    const prob = output[det.outputNames[0]].data // [1, 1, h, w]

    // Connected regions of "text" pixels (4-neighbour flood fill).
    const seen = new Uint8Array(w * h)
    const stack = new Int32Array(w * h)
    const boxes = []
    for(let start = 0; start < w * h; start++){
        if(seen[start] || prob[start] <= DET_THRESHOLD) continue
        let top = 0, count = 0, sum = 0
        let x0 = w, y0 = h, x1 = 0, y1 = 0
        stack[top++] = start
        seen[start] = 1
        while(top){
            const p = stack[--top]
            const x = p % w, y = (p - x) / w
            count++; sum += prob[p]
            if(x < x0) x0 = x; if(x > x1) x1 = x; if(y < y0) y0 = y; if(y > y1) y1 = y
            const next = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]
            for(const q of next){
                if(q >= 0 && !seen[q] && prob[q] > DET_THRESHOLD){ seen[q] = 1; stack[top++] = q }
            }
        }
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1
        if(bw < 3 || bh < 3 || sum / count < DET_BOX_SCORE) continue
        // DB marks a shrunk core of each text line; grow it back by area * r / perimeter.
        const grow = (bw * bh * UNCLIP_RATIO) / (2 * (bw + bh))
        const sx = img.width / w, sy = img.height / h
        boxes.push({
            x0: Math.max(0, (x0 - grow) * sx), y0: Math.max(0, (y0 - grow) * sy),
            x1: Math.min(img.width, (x1 + 1 + grow) * sx), y1: Math.min(img.height, (y1 + 1 + grow) * sy),
        })
    }
    return boxes
}

/** Read one strip. Returns words with page boxes and a 0-100 confidence. */
const recognizeBox = async (models, img, box) => {
    const { ort, rec, keys } = models
    const strip = crop(img, box.x0, box.y0, box.x1, box.y1)
    const width = Math.max(16, Math.round(REC_HEIGHT * strip.width / strip.height))
    const input = toTensor(ort, resize(strip, width, REC_HEIGHT), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5])
    const output = await rec.run({ [rec.inputNames[0]]: input })
    const result = output[rec.outputNames[0]]
    const [, steps, classes] = result.dims
    if(classes !== keys.length) throw new Error(`rec.onnx has ${classes} classes but keys.txt gives ${keys.length}`)
    const probs = result.data

    // CTC greedy decoding, remembering the time step of each letter.
    const letters = []
    let previous = 0
    for(let t = 0; t < steps; t++){
        let best = 0, bestScore = -Infinity
        for(let c = 0; c < classes; c++){
            const v = probs[t * classes + c]
            if(v > bestScore){ bestScore = v; best = c }
        }
        if(best !== 0 && best !== previous) letters.push({ ch: keys[best], t, p: bestScore })
        previous = best
    }

    // Split into words at spaces; place each word by the steps its letters came from.
    const stepWidth = (box.x1 - box.x0) / steps
    const words = []
    let current = []
    const flush = () => {
        if(!current.length) return
        const text = current.map((l) => l.ch).join('')
        words.push({
            text,
            x0: box.x0 + current[0].t * stepWidth, x1: box.x0 + (current.at(-1).t + 1) * stepWidth,
            y0: box.y0, y1: box.y1,
            conf: Math.round(100 * current.reduce((s, l) => s + l.p, 0) / current.length),
        })
        current = []
    }
    for(const letter of letters){
        if(letter.ch === ' ') flush()
        else current.push(letter)
    }
    flush()
    return words
}

/** All words on an image, each with a box: { text, x0, y0, x1, y1, conf }. */
const readAll = async (models, img) => {
    const words = []
    for(const box of await detect(models, img)) words.push(...await recognizeBox(models, img, box))
    return words
}

/**
 * All words on an image, each with a box: { text, x0, y0, x1, y1, conf }.
 * Boxes are upright rectangles, which cut a slanted line badly (a long line
 * picks up pieces of its neighbours). So if the first read shows the page is
 * turned by more than about 0.3 degrees, the image is straightened by that
 * angle and read again.
 */
export const readWithPaddle = async (img, { modelDir }) => {
    const models = await loadPaddle(modelDir)
    const words = await readAll(models, img)
    const angle = skewOf(words)
    if(Math.abs(angle) < 0.005) return words
    return readAll(models, rotate(img, -angle))
}
