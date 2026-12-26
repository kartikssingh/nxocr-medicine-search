/**
 * The fallback reader: Tesseract (tesseract.js, the WebAssembly build), with
 * the English model from the @tesseract.js-data/eng package, so nothing is
 * downloaded at run time. Used when ONNX Runtime or the PaddleOCR models cannot
 * load, or when asked for with --engine tesseract.
 */

import path from 'node:path'
import { createRequire } from 'node:module'
import { PNG } from 'pngjs'

const require = createRequire(import.meta.url)
const LANG_PATH = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0')

let workerPromise = null

const getWorker = async () => {
    if(!workerPromise){
        const { createWorker } = await import('tesseract.js')
        workerPromise = createWorker('eng', 1, { langPath: LANG_PATH, cacheMethod: 'none', gzip: true })
            .then(async (worker) => {
                await worker.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '200' })
                return worker
            })
            .catch((error) => { workerPromise = null; throw error })
    }
    return workerPromise
}

/** All words on an image, each with a box: { text, x0, y0, x1, y1, conf }. */
export const readWithTesseract = async (img) => {
    const worker = await getWorker()
    const png = new PNG({ width: img.width, height: img.height })
    for(let i = 0, j = 0; i < img.data.length; i += 3, j += 4){
        png.data[j] = img.data[i]; png.data[j + 1] = img.data[i + 1]; png.data[j + 2] = img.data[i + 2]; png.data[j + 3] = 255
    }
    const { data } = await worker.recognize(PNG.sync.write(png), {}, { blocks: true })
    const words = []
    for(const block of data.blocks || []){
        for(const para of block.paragraphs || []){
            for(const line of para.lines || []){
                for(const word of line.words || []){
                    const text = String(word.text || '').trim()
                    if(text) words.push({ text, x0: word.bbox.x0, y0: word.bbox.y0, x1: word.bbox.x1, y1: word.bbox.y1, conf: Math.round(word.confidence) })
                }
            }
        }
    }
    return words
}

export const stopTesseract = async () => {
    if(workerPromise){
        const worker = await workerPromise.catch(() => null)
        workerPromise = null
        await worker?.terminate()
    }
}
