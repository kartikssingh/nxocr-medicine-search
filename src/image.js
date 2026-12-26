/** PNG and JPEG files to RGB pixels, plus the small image operations the OCR needs. */

import fs from 'node:fs'
import { PNG } from 'pngjs'
import jpeg from 'jpeg-js'

/** { width, height, data: Uint8Array RGB } */
export const loadImage = (file) => {
    const bytes = fs.readFileSync(file)
    let width, height, rgba
    if(bytes[0] === 0x89 && bytes[1] === 0x50){
        const png = PNG.sync.read(bytes)
        ;({ width, height } = png)
        rgba = png.data
    } else if(bytes[0] === 0xff && bytes[1] === 0xd8){
        const img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 512 })
        ;({ width, height } = img)
        rgba = img.data
    } else {
        throw new Error(`${file}: not a PNG or JPEG`)
    }
    const data = new Uint8Array(width * height * 3)
    for(let i = 0, j = 0; i < rgba.length; i += 4, j += 3){
        // Transparent pixels count as white paper.
        const a = rgba[i + 3] / 255
        data[j] = rgba[i] * a + 255 * (1 - a)
        data[j + 1] = rgba[i + 1] * a + 255 * (1 - a)
        data[j + 2] = rgba[i + 2] * a + 255 * (1 - a)
    }
    return { width, height, data }
}

/** Bilinear resize of an RGB image. */
export const resize = (img, w, h) => {
    const out = new Uint8Array(w * h * 3)
    const sx = img.width / w, sy = img.height / h
    for(let y = 0; y < h; y++){
        const fy = Math.min(img.height - 1, Math.max(0, (y + 0.5) * sy - 0.5))
        const y0 = Math.floor(fy), y1 = Math.min(img.height - 1, y0 + 1), dy = fy - y0
        for(let x = 0; x < w; x++){
            const fx = Math.min(img.width - 1, Math.max(0, (x + 0.5) * sx - 0.5))
            const x0 = Math.floor(fx), x1 = Math.min(img.width - 1, x0 + 1), dx = fx - x0
            for(let c = 0; c < 3; c++){
                const a = img.data[(y0 * img.width + x0) * 3 + c], b = img.data[(y0 * img.width + x1) * 3 + c]
                const d = img.data[(y1 * img.width + x0) * 3 + c], e = img.data[(y1 * img.width + x1) * 3 + c]
                out[(y * w + x) * 3 + c] = (a * (1 - dx) + b * dx) * (1 - dy) + (d * (1 - dx) + e * dx) * dy
            }
        }
    }
    return { width: w, height: h, data: out }
}

/** A rectangle cut out of an image (clamped to its edges). */
export const crop = (img, x0, y0, x1, y1) => {
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0))
    x1 = Math.min(img.width, Math.ceil(x1)); y1 = Math.min(img.height, Math.ceil(y1))
    const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0)
    const out = new Uint8Array(w * h * 3)
    for(let y = 0; y < h; y++){
        out.set(img.data.subarray(((y0 + y) * img.width + x0) * 3, ((y0 + y) * img.width + x0 + w) * 3), y * w * 3)
    }
    return { width: w, height: h, data: out }
}

/** The image turned by `angle` radians about its centre (bilinear; uncovered corners white). */
export const rotate = (img, angle) => {
    const { width: w, height: h, data } = img
    const out = new Uint8Array(w * h * 3).fill(255)
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const cx = w / 2, cy = h / 2
    for(let y = 0; y < h; y++){
        for(let x = 0; x < w; x++){
            // Where this output pixel comes from in the source.
            const sx = cos * (x - cx) + sin * (y - cy) + cx
            const sy = -sin * (x - cx) + cos * (y - cy) + cy
            if(sx < 0 || sy < 0 || sx > w - 1 || sy > h - 1) continue
            const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1)
            const dx = sx - x0, dy = sy - y0
            for(let c = 0; c < 3; c++){
                const a = data[(y0 * w + x0) * 3 + c], b = data[(y0 * w + x1) * 3 + c]
                const d = data[(y1 * w + x0) * 3 + c], e = data[(y1 * w + x1) * 3 + c]
                out[(y * w + x) * 3 + c] = (a * (1 - dx) + b * dx) * (1 - dy) + (d * (1 - dx) + e * dx) * dy
            }
        }
    }
    return { width: w, height: h, data: out }
}
