// Gera a logo e os ícones a partir de resources/logo-source.webp, usando o canvas do Electron.
// Uso: npx electron scripts/make-icons.cjs
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('fs')
const { join } = require('path')

const dir = join(__dirname, '..', 'resources')

async function render(source) {
  const img = new Image()
  img.src = source
  await img.decode()
  const canvas = (w, h) => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    return c
  }

  // a logo original já tem fundo transparente
  const base = canvas(img.width, img.height)
  const ctx = base.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(img, 0, 0)
  const px = ctx.getImageData(0, 0, img.width, img.height).data

  const solid = (x, y) => px[(y * img.width + x) * 4 + 3] > 40
  const columnUsed = (x) => {
    if (x >= img.width) return false
    for (let y = 0; y < img.height; y++) if (solid(x, y)) return true
    return false
  }
  const bounds = (x0, x1) => {
    let top = img.height, bottom = 0, left = x1, right = x0
    for (let x = x0; x < x1; x++) {
      for (let y = 0; y < img.height; y++) {
        if (!solid(x, y)) continue
        top = Math.min(top, y); bottom = Math.max(bottom, y)
        left = Math.min(left, x); right = Math.max(right, x)
      }
    }
    return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 }
  }

  // o símbolo da onda é o que vem antes do primeiro vão vertical da imagem
  let start = 0
  while (start < img.width && !columnUsed(start)) start++
  if (start === img.width) throw new Error('imagem sem conteúdo')
  const minGap = Math.round(img.width * 0.006)
  let end = start
  for (let gap = 0; gap < minGap; end++) gap = columnUsed(end) ? 0 : gap + 1
  const mark = bounds(start, end - minGap)
  const whole = bounds(0, img.width)

  const crop = (b, height, color) => {
    const c = canvas(Math.round((b.w * height) / b.h), height)
    const g = c.getContext('2d')
    g.drawImage(base, b.x, b.y, b.w, b.h, 0, 0, c.width, height)
    if (color) {
      g.globalCompositeOperation = 'source-in'
      g.fillStyle = color
      g.fillRect(0, 0, c.width, c.height)
    }
    return c.toDataURL('image/png')
  }
  const tile = (size, padding, background) => {
    const c = canvas(size, size)
    const g = c.getContext('2d')
    if (background) {
      g.fillStyle = background
      g.beginPath()
      g.roundRect(0, 0, size, size, size * 0.22)
      g.fill()
    }
    const scale = (size * (1 - padding * 2)) / mark.w
    const w = mark.w * scale, h = mark.h * scale
    g.imageSmoothingQuality = 'high'
    g.drawImage(base, mark.x, mark.y, mark.w, mark.h, (size - w) / 2, (size - h) / 2, w, h)
    return c.toDataURL('image/png')
  }

  return {
    'logo.png': crop(whole, 240, '#ffffff'),
    'icon.png': tile(256, 0.13, '#ffffff'),
    'tray.png': tile(32, 0.03, null)
  }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('about:blank')
  const source = 'data:image/webp;base64,' + readFileSync(join(dir, 'logo-source.webp')).toString('base64')
  const files = await win.webContents.executeJavaScript(`(${render.toString()})(${JSON.stringify(source)})`)
  for (const [name, url] of Object.entries(files)) {
    writeFileSync(join(dir, name), Buffer.from(url.split(',')[1], 'base64'))
    console.log('gerado', name)
  }
  app.quit()
}).catch((err) => {
  console.error(err)
  app.exit(1)
})
