/**
 * readBill(file) -> JSON. PDFs with text are read directly; photos and scans go
 * to PaddleOCR, or to Tesseract if PaddleOCR cannot load or finds nothing.
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadImage } from './image.js'
import { readWithPaddle } from './paddle.js'
import { readWithTesseract } from './tesseract.js'
import { readPdfWords, isPdf } from './pdf.js'
import { billFromWords } from './layout.js'

export const DEFAULT_MODEL_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'models')

/**
 * @param {string} file  a .pdf, .png or .jpg
 * @param {{ engine?: 'auto' | 'paddle' | 'tesseract', modelDir?: string }} options
 */
export const readBill = async (file, { engine = 'auto', modelDir = DEFAULT_MODEL_DIR } = {}) => {
    const started = performance.now()
    let words, used, note

    if(isPdf(file)){
        const pages = await readPdfWords(file)
        words = pages[0] || []
        used = 'pdf-text'
        if(!words.length) throw new Error(`${file}: this PDF has no text layer (a scan); export the page as an image and read that`)
    } else {
        const img = loadImage(file)
        if(engine === 'tesseract'){
            words = await readWithTesseract(img); used = 'tesseract'
        } else {
            try {
                words = await readWithPaddle(img, { modelDir }); used = 'paddleocr'
            } catch (error) {
                if(engine === 'paddle') throw error
                note = `PaddleOCR unavailable (${error.message}); used Tesseract`
                words = null
            }
            if(engine === 'auto' && (!words || words.length < 5)){
                if(words) note = 'PaddleOCR found almost no text; used Tesseract'
                words = await readWithTesseract(img); used = 'tesseract'
            }
        }
    }

    const bill = billFromWords(words)
    return {
        file: path.basename(file),
        engine: used,
        ...(note ? { note } : {}),
        ...bill,
        words: words.length,
        ms: Math.round(performance.now() - started),
    }
}
