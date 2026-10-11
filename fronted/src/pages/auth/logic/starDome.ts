// 星穹场景绘制:视差星海 + 流星 + 北斗观星法阵(双环反转、七星篆名、中心影像星光徽记)。
// 法阵在宽屏下整圈(含篆名外圈)收在视口内:垂直夹在品牌文字底线与屏幕底缘之间,
// 宽屏外环（含文字与辉光）左边缘与品牌标题左边缘对齐;窄屏沉到卡片下方作背景。

interface Star {
  x: number
  y: number
  r: number
  p: number
  tw: number
  drift: number
  hue: number
}

interface Meteor {
  x: number
  y: number
  v: number
  life: number
}

const RUNES = ['天', '枢', '天', '璇', '天', '玑', '天', '权', '玉', '衡', '开', '阳', '摇', '光']
const SERIF = '"Songti SC","Noto Serif CJK SC",serif'

// startStarDome 启动画布动画,返回停止函数;prefers-reduced-motion 时只画静止一帧。
export function startStarDome(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}
  const dpr = Math.min(window.devicePixelRatio || 1, 2)

  // 固定种子的伪随机,保证每次进入页面星空布局一致
  let seed = 42
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }

  const stars: Star[] = []
  for (let i = 0; i < 170; i++) {
    const depth = rnd()
    stars.push({
      x: rnd(),
      y: rnd(),
      r: 0.3 + depth * 1.3,
      p: rnd() * 6.283,
      tw: 0.3 + rnd() * 0.9,
      drift: 0.002 + depth * 0.007,
      hue: rnd(),
    })
  }

  let meteor: Meteor | null = null
  let nextMeteor = 2.5
  let layoutWidth = -1
  let layoutHeight = -1
  let brandLeft = 0

  function draw(ts: number) {
    if (!ctx) return
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    // 尺寸变化时读取真实标题位置，动画帧复用，避免每帧触发布局测量。
    if (w !== layoutWidth || h !== layoutHeight) {
      const title = canvas.parentElement?.querySelector('h1')
      brandLeft = title ? title.getBoundingClientRect().left - canvas.getBoundingClientRect().left : w * 0.06
      layoutWidth = w
      layoutHeight = h
    }
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = w * dpr
      canvas.height = h * dpr
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const t = ts / 1000

    /* 星点 */
    for (const st of stars) {
      const a = 0.35 + 0.65 * Math.abs(Math.sin(st.p + t * st.tw))
      ctx.globalAlpha = a * 0.85
      ctx.fillStyle = st.hue < 0.12 ? '#e8b45f' : st.hue < 0.24 ? '#8b7ce8' : '#cfeaf2'
      ctx.beginPath()
      ctx.arc(st.x * w, ((st.y + t * st.drift) % 1.03) * h, st.r, 0, 6.283)
      ctx.fill()
    }
    ctx.globalAlpha = 1

    /* 流星 */
    if (!meteor && t > nextMeteor) {
      meteor = { x: 0.15 + Math.abs(Math.sin(t * 7.13)) * 0.7, y: -0.05, v: 0.55 + Math.abs(Math.sin(t * 3.7)) * 0.3, life: 0 }
    }
    if (meteor) {
      meteor.life += 0.016
      const mx = meteor.x * w + meteor.life * meteor.v * w * 0.42
      const my = meteor.y * h + meteor.life * meteor.v * h * 0.62
      const grad = ctx.createLinearGradient(mx - 90, my - 130, mx, my)
      grad.addColorStop(0, 'rgba(95,212,232,0)')
      grad.addColorStop(1, 'rgba(207,234,242,0.9)')
      ctx.strokeStyle = grad
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.moveTo(mx - 90, my - 130)
      ctx.lineTo(mx, my)
      ctx.stroke()
      if (meteor.life > 1.4 || my > h * 1.05) {
        meteor = null
        nextMeteor = t + 4 + Math.abs(Math.sin(t * 5.3)) * 5
      }
    }

    /* 法阵位置与半径(与视口自适应,整圈不越出屏幕) */
    const wide = w > 1080
    let cx: number
    let cy: number
    let R: number
    if (wide) {
      const top = 470
      const bottom = h - 46
      R = Math.max(80, Math.min((bottom - top) / 2 - 34, Math.min(w, h) * 0.34))
      cy = (top + bottom) / 2
      // 文字中心位于 R + 22，计入半字高 8px 与辉光 10px。
      const outerRadius = Math.max(R * 1.06, R + 22 + 8 + 10)
      cx = brandLeft + outerRadius
    } else {
      cx = w * 0.5
      cy = h * 0.96
      R = Math.min(w, h) * 0.44
    }

    /* 外环:旋转 + 刻度 + 篆名 */
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(t * 0.08)
    ctx.strokeStyle = 'rgba(95,212,232,0.30)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(0, 0, R, 0, 6.283)
    ctx.stroke()
    ctx.strokeStyle = 'rgba(95,212,232,0.14)'
    ctx.beginPath()
    ctx.arc(0, 0, R * 1.06, 0, 6.283)
    ctx.stroke()
    for (let k = 0; k < 72; k++) {
      const ang = (k / 72) * 6.283
      const long = k % 6 === 0
      ctx.strokeStyle = long ? 'rgba(232,180,95,0.5)' : 'rgba(95,212,232,0.28)'
      ctx.lineWidth = long ? 1.4 : 1
      ctx.beginPath()
      ctx.moveTo(Math.cos(ang) * (R - (long ? 10 : 5)), Math.sin(ang) * (R - (long ? 10 : 5)))
      ctx.lineTo(Math.cos(ang) * R, Math.sin(ang) * R)
      ctx.stroke()
    }
    ctx.font = `600 15px ${SERIF}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let m = 0; m < RUNES.length; m++) {
      const ra = (m / RUNES.length) * 6.283 - 1.5708
      ctx.save()
      ctx.translate(Math.cos(ra) * (R + 22), Math.sin(ra) * (R + 22))
      ctx.rotate(ra + 1.5708)
      ctx.fillStyle = 'rgba(207,234,242,0.55)'
      ctx.shadowColor = 'rgba(95,212,232,0.8)'
      ctx.shadowBlur = 10
      ctx.fillText(RUNES[m], 0, 0)
      ctx.restore()
    }
    ctx.restore()

    /* 内环:反向旋转 + 方位刻线 + 三角标记 */
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-t * 0.14)
    ctx.strokeStyle = 'rgba(232,180,95,0.35)'
    ctx.lineWidth = 1
    ctx.setLineDash([26, 14])
    ctx.beginPath()
    ctx.arc(0, 0, R * 0.68, 0, 6.283)
    ctx.stroke()
    ctx.setLineDash([])
    for (let q = 0; q < 4; q++) {
      const qa = (q / 4) * 6.283
      ctx.strokeStyle = 'rgba(95,212,232,0.35)'
      ctx.beginPath()
      ctx.moveTo(Math.cos(qa) * R * 0.52, Math.sin(qa) * R * 0.52)
      ctx.lineTo(Math.cos(qa) * R * 0.68, Math.sin(qa) * R * 0.68)
      ctx.stroke()
    }
    for (let p2 = 0; p2 < 3; p2++) {
      const pa = (p2 / 3) * 6.283
      ctx.save()
      ctx.rotate(pa)
      ctx.translate(0, -R * 0.68)
      ctx.fillStyle = 'rgba(232,180,95,0.75)'
      ctx.beginPath()
      ctx.moveTo(0, -5)
      ctx.lineTo(4, 3)
      ctx.lineTo(-4, 3)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
    ctx.restore()

    /* 环上游走光点 */
    const oa = t * 0.5
    ctx.fillStyle = '#9be3f2'
    ctx.shadowColor = 'rgba(95,212,232,1)'
    ctx.shadowBlur = 14
    ctx.beginPath()
    ctx.arc(cx + Math.cos(oa) * R, cy + Math.sin(oa) * R, 2.6, 0, 6.283)
    ctx.fill()
    const ob = -t * 0.32 + 2
    ctx.fillStyle = '#e8b45f'
    ctx.shadowColor = 'rgba(232,180,95,1)'
    ctx.beginPath()
    ctx.arc(cx + Math.cos(ob) * R * 0.68, cy + Math.sin(ob) * R * 0.68, 2.2, 0, 6.283)
    ctx.fill()
    ctx.shadowBlur = 0

    /* 影像画框与星光:轻微呼吸，与漫剧创作品牌呼应 */
    const pulse = 0.55 + 0.45 * Math.sin(t * 1.6)
    const cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.42)
    cg.addColorStop(0, `rgba(95,212,232,${0.16 * pulse + 0.05})`)
    cg.addColorStop(1, 'rgba(95,212,232,0)')
    ctx.fillStyle = cg
    ctx.beginPath()
    ctx.arc(cx, cy, R * 0.42, 0, 6.283)
    ctx.fill()
    ctx.save()
    ctx.translate(cx, cy)
    const iconScale = R * (1 + 0.025 * pulse)
    ctx.scale(iconScale, iconScale)
    ctx.strokeStyle = `rgba(207,234,242,${0.7 + 0.2 * pulse})`
    ctx.fillStyle = `rgba(223,238,244,${0.75 + 0.2 * pulse})`
    ctx.lineWidth = 0.012
    ctx.lineJoin = 'round'
    ctx.shadowColor = 'rgba(95,212,232,0.6)'
    ctx.shadowBlur = 8 + 5 * pulse
    ctx.beginPath()
    ctx.roundRect(-0.24, -0.17, 0.48, 0.34, 0.045)
    ctx.stroke()
    // 胶片齿孔，保持小尺寸下的清晰度。
    for (const x of [-0.16, -0.08, 0, 0.08, 0.16]) {
      for (const y of [-0.14, 0.12]) {
        ctx.fillRect(x - 0.014, y, 0.028, 0.02)
      }
    }
    ctx.beginPath()
    ctx.moveTo(-0.045, -0.073)
    ctx.lineTo(0.083, 0)
    ctx.lineTo(-0.045, 0.073)
    ctx.closePath()
    ctx.fill()
    // 四芒星象征灵感与生成。
    ctx.translate(0.255, -0.19)
    ctx.fillStyle = '#e8c68e'
    ctx.shadowColor = 'rgba(232,180,95,0.7)'
    ctx.beginPath()
    ctx.moveTo(0, -0.078)
    ctx.quadraticCurveTo(0.015, -0.015, 0.078, 0)
    ctx.quadraticCurveTo(0.015, 0.015, 0, 0.078)
    ctx.quadraticCurveTo(-0.015, 0.015, -0.078, 0)
    ctx.quadraticCurveTo(-0.015, -0.015, 0, -0.078)
    ctx.fill()
    ctx.restore()
    ctx.shadowBlur = 0
  }

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const firstFrame = requestAnimationFrame(() => draw(0))
    const onResize = () => draw(0)
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(firstFrame)
      window.removeEventListener('resize', onResize)
    }
  }

  let raf = 0
  const loop = (ts: number) => {
    draw(ts)
    raf = requestAnimationFrame(loop)
  }
  raf = requestAnimationFrame(loop)
  return () => cancelAnimationFrame(raf)
}
