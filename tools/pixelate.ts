// Turns an image into an 8-bit picture a slide can draw (`view: picture`).
//
//   bun tools/pixelate.ts <image> <name> [--cutout] [--height 46] [--colors 16]
//
// Reads the image with macOS's sips, shrinks it by averaging blocks of
// pixels, keeps its few most common colours (k-means), and writes
// deck/pictures/<name>.json: a palette and one character a pixel, `.` where
// the image is transparent. A terminal cell is two pixels tall, so 46 pixels
// high is 23 rows: a whole slide at 80×24.
//
// --cutout first takes the background away (tools/cutout.swift, macOS's own
// subject cut-out), and the picture is cropped to the subject.
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [image, name] = process.argv.slice(2).filter((arg, i, all) => !arg.startsWith('--') && !all[i - 1]?.match(/^--(height|colors)$/))
const option = (flag: string, fallback: number) => {
  const at = process.argv.indexOf(flag)
  return at < 0 ? fallback : Number(process.argv[at + 1])
}
const height = option('--height', 46)
const colors = option('--colors', 16)
const isCutout = process.argv.includes('--cutout')

if (image === undefined || name === undefined || !/^[\w-]+$/.test(name)) {
  console.error('usage: bun tools/pixelate.ts <image> <name> [--cutout] [--height 46] [--colors 16]')
  process.exit(1)
}

async function run(argv: string[]): Promise<void> {
  const proc = Bun.spawn(argv, { stdout: 'pipe', stderr: 'pipe' })
  if ((await proc.exited) !== 0) throw new Error(`${argv[0]} failed: ${await new Response(proc.stderr).text()}`)
}

const dir = await mkdtemp(join(tmpdir(), 'pixelate-'))
let source = image
if (isCutout) {
  // Compiled once (about two minutes) and kept: interpreted, it takes longer than that every time.
  const script = join(import.meta.dir, 'cutout.swift')
  const binary = join(import.meta.dir, '.cache', 'cutout')
  const isStale = await stat(binary).then(b => stat(script).then(s => s.mtimeMs > b.mtimeMs), () => true)
  if (isStale) {
    console.log('Compiling tools/cutout.swift (once)…')
    await mkdir(join(import.meta.dir, '.cache'), { recursive: true })
    await run(['swiftc', '-O', script, '-o', binary])
  }
  source = join(dir, 'cutout.png')
  await run([binary, image, source])
}
const bmp = join(dir, 'full.bmp')
await run(['sips', '-s', 'format', 'bmp', source, '--out', bmp])
const bytes = await readFile(bmp)
await rm(dir, { recursive: true, force: true })

// A BMP: pixels from the offset at byte 10, rows bottom-up unless the height
// is negative; 32-bit ones are BGRA.
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const offset = view.getUint32(10, true)
const fullW = view.getInt32(18, true)
const rawHeight = view.getInt32(22, true)
const fullH = Math.abs(rawHeight)
const bpp = view.getUint16(28, true)
if (bpp !== 24 && bpp !== 32) throw new Error(`expected a 24- or 32-bit BMP, got ${bpp}-bit`)
const stride = Math.ceil((bpp * fullW) / 32) * 4
type RGB = [number, number, number]
const at = (x: number, y: number) => offset + (rawHeight > 0 ? fullH - 1 - y : y) * stride + x * (bpp / 8)
const isOpaque = (x: number, y: number) => bpp === 24 || bytes[at(x, y) + 3]! >= 128

// What to draw: the whole image, or only as far as the subject reaches.
let box = { left: 0, top: 0, right: fullW, bottom: fullH }
if (isCutout) {
  box = { left: fullW, top: fullH, right: 0, bottom: 0 }
  for (let y = 0; y < fullH; y++) {
    for (let x = 0; x < fullW; x++) {
      if (!isOpaque(x, y)) continue
      box = { left: Math.min(box.left, x), top: Math.min(box.top, y), right: Math.max(box.right, x + 1), bottom: Math.max(box.bottom, y + 1) }
    }
  }
}
const h = height
const w = Math.max(1, Math.round((h * (box.right - box.left)) / (box.bottom - box.top)))

// Each pixel of the picture: the average of the opaque pixels in its block,
// or none when most of the block is transparent.
const px: (RGB | null)[] = []
for (let py = 0; py < h; py++) {
  for (let pxl = 0; pxl < w; pxl++) {
    const x0 = box.left + Math.floor((pxl * (box.right - box.left)) / w)
    const x1 = box.left + Math.max(x0 - box.left + 1, Math.floor(((pxl + 1) * (box.right - box.left)) / w))
    const y0 = box.top + Math.floor((py * (box.bottom - box.top)) / h)
    const y1 = box.top + Math.max(y0 - box.top + 1, Math.floor(((py + 1) * (box.bottom - box.top)) / h))
    let [r, g, b, n, all] = [0, 0, 0, 0, 0]
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        all++
        if (!isOpaque(x, y)) continue
        const i = at(x, y)
        r += bytes[i + 2]!
        g += bytes[i + 1]!
        b += bytes[i]!
        n++
      }
    }
    px.push(n * 2 < all ? null : [Math.round(r / n), Math.round(g / n), Math.round(b / n)])
  }
}
const solid = px.filter((c): c is RGB => c !== null)

// k-means, started from colours spread evenly through the image's brightness.
const dist = (a: RGB, b: RGB) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
const luma = (c: RGB) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
const sorted = [...solid].sort((a, b) => luma(a) - luma(b))
let centres: RGB[] = Array.from({ length: colors }, (_, i) => sorted[Math.floor(((i + 0.5) * sorted.length) / colors)]!)
const nearest = (c: RGB) => centres.reduce((best, centre, i) => (dist(c, centre) < dist(c, centres[best]!) ? i : best), 0)

for (let round = 0; round < 20; round++) {
  const sums = centres.map(() => [0, 0, 0, 0])
  for (const c of solid) {
    const s = sums[nearest(c)]!
    s[0]! += c[0]
    s[1]! += c[1]
    s[2]! += c[2]
    s[3]! += 1
  }
  centres = centres.map((centre, i) => {
    const [r, g, b, n] = sums[i]!
    return n === 0 ? centre : [Math.round(r! / n!), Math.round(g! / n!), Math.round(b! / n!)]
  })
}

const KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const hex = (c: RGB) => `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`
const palette = Object.fromEntries(centres.map((c, i) => [KEYS[i]!, hex(c)]))
const art = Array.from({ length: h }, (_, y) =>
  Array.from({ length: w }, (_, x) => {
    const c = px[y * w + x]
    return c === null || c === undefined ? '.' : KEYS[nearest(c)]!
  }).join(''),
)

const out = join(import.meta.dir, '..', 'deck', 'pictures')
const file = join(out, `${name}.json`)
// Words laid over the picture by hand (`text`) are kept when it is made again.
const text = await readFile(file, 'utf8').then(json => JSON.parse(json).text, () => undefined)
await mkdir(out, { recursive: true })
await writeFile(file, JSON.stringify({ palette, art, ...(text ? { text } : {}) }, null, 1) + '\n')
console.log(`deck/pictures/${name}.json: ${w}×${h} pixels (${w}×${Math.ceil(h / 2)} cells), ${colors} colours`)
