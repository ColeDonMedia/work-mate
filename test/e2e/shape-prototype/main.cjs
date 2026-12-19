// Prototype: does BrowserWindow.setShape give per-region click-through on a transparent window
// without any input hook? Read-only probes only: WindowFromPoint and single-pixel screen reads
// taken strictly inside this script's own opaque back window. The mouse is never moved.
const { app, BrowserWindow, screen } = require('electron')
const { spawnSync } = require('node:child_process')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const hwnd = win => Number(win.getNativeWindowHandle().readBigUInt64LE(0))

function probe(points) {
  const list = points.map(p => `@(${p.x},${p.y})`).join(',')
  const script = `
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[W]::SetProcessDPIAware() | Out-Null
$out = @()
foreach ($pt in @(${list})) {
  $p = New-Object W+POINT; $p.X = $pt[0]; $p.Y = $pt[1]
  $root = [W]::GetAncestor([W]::WindowFromPoint($p), 2).ToInt64()
  $bmp = New-Object System.Drawing.Bitmap 1, 1
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($pt[0], $pt[1], 0, 0, (New-Object System.Drawing.Size 1, 1))
  $c = $bmp.GetPixel(0, 0)
  $out += ,@{ root = $root; rgb = @($c.R, $c.G, $c.B) }
  $g.Dispose(); $bmp.Dispose()
}
ConvertTo-Json -Compress -Depth 4 $out
`
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  const run = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', encoded], { encoding: 'utf8' })
  if (run.status !== 0) throw new Error('probe failed: ' + run.stderr.slice(0, 600))
  return JSON.parse(run.stdout)
}

app.whenReady().then(async () => {
  const area = screen.getPrimaryDisplay().workArea
  const ox = area.x + 120, oy = area.y + 120
  const back = new BrowserWindow({ x: ox, y: oy, width: 420, height: 420, frame: false, backgroundColor: '#204080', title: 'shape-back' })
  await back.loadURL('data:text/html,<body style="margin:0;background:%23204080"></body>')
  const front = new BrowserWindow({
    x: ox + 60, y: oy + 60, width: 300, height: 300, transparent: true, frame: false,
    alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000', title: 'shape-front',
  })
  await front.loadURL('data:text/html,<body style="margin:0;background:transparent"><div style="position:absolute;left:100px;top:100px;width:100px;height:100px;background:%23ff0000"></div></body>')
  await sleep(1500)

  const names = { [hwnd(back)]: 'back', [hwnd(front)]: 'front' }
  const fb = front.getBounds()
  // inside: centre of the red square. outside: a transparent corner of the front window, still over the back window.
  const dips = { inside: { x: fb.x + 150, y: fb.y + 150 }, outside: { x: fb.x + 20, y: fb.y + 20 } }
  const points = Object.values(dips).map(p => screen.dipToScreenPoint(p))
  const label = results => Object.fromEntries(Object.keys(dips).map((key, i) => [key, {
    windowAtPoint: names[results[i].root] ?? 'other:' + results[i].root, rgb: results[i].rgb,
  }]))

  const out = { scaleFactor: screen.getPrimaryDisplay().scaleFactor }
  out.noShape = label(probe(points))

  front.setShape([{ x: 100, y: 100, width: 100, height: 100 }])
  await sleep(700)
  out.withShape = label(probe(points))

  // Does the shape survive a move and a resize?
  front.setBounds({ x: fb.x + 10, y: fb.y + 10, width: 300, height: 300 })
  await sleep(500)
  const moved = { inside: { x: fb.x + 160, y: fb.y + 160 }, outside: { x: fb.x + 30, y: fb.y + 30 } }
  out.afterMove = label(probe(Object.values(moved).map(p => screen.dipToScreenPoint(p))))
  front.setBounds({ x: fb.x + 10, y: fb.y + 10, width: 320, height: 320 })
  await sleep(500)
  out.afterResize = label(probe(Object.values(moved).map(p => screen.dipToScreenPoint(p))))

  // Cost of updating a silhouette-like shape: 48 row rectangles, 300 updates.
  const rows = i => Array.from({ length: 48 }, (_, r) => ({ x: 40 + ((r + i) % 30), y: r * 6, width: 200, height: 6 }))
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < 300; i++) front.setShape(rows(i))
  out.msPerShapeUpdate48Rects = Number(process.hrtime.bigint() - t0) / 1e6 / 300

  // Passing an empty list must return the window to a plain rectangle.
  front.setShape([])
  await sleep(500)
  out.shapeCleared = label(probe(Object.values(moved).map(p => screen.dipToScreenPoint(p))))

  console.log('RESULT ' + JSON.stringify(out))
  app.quit()
})
