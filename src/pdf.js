/**
 * PDFs with a text layer (most bills a distributor's software exports) need no
 * OCR at all: pdf.js gives every piece of text with its position. They are
 * turned into the same { text, x0, y0, x1, y1 } words the OCR returns, so one
 * bill reader handles both. A scanned PDF (pictures only) has no text layer and
 * is reported as such.
 */

import fs from 'node:fs'

export const readPdfWords = async (file) => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), useSystemFonts: false, isEvalSupported: false }).promise
    const pages = []
    for(let n = 1; n <= doc.numPages; n++){
        const page = await doc.getPage(n)
        const viewport = page.getViewport({ scale: 2 })
        const content = await page.getTextContent()
        const words = []
        for(const item of content.items){
            if(!item.str?.trim()) continue
            const [, , , , e, f] = item.transform
            const [x, y] = viewport.convertToViewportPoint(e, f)
            const height = Math.abs(item.transform[3]) * 2
            const width = item.width * 2
            // A text item can hold several words; share its width out by characters.
            const perChar = width / item.str.length
            let at = 0
            for(const part of item.str.split(/(\s+)/)){
                if(part.trim()) words.push({ text: part, x0: x + at * perChar, x1: x + (at + part.length) * perChar, y0: y - height, y1: y, conf: 100 })
                at += part.length
            }
        }
        pages.push(words)
    }
    await doc.destroy()
    return pages
}

export const isPdf = (file) => {
    const fd = fs.openSync(file, 'r')
    const head = Buffer.alloc(5)
    fs.readSync(fd, head, 0, 5, 0)
    fs.closeSync(fd)
    return head.toString() === '%PDF-'
}
