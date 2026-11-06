import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src/pages/storyboard-flow/logic')
const require = createRequire(import.meta.url), cache = new Map()
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const localRequire = name => {
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts'].find(existsSync))
  }
  new Function('require', 'module', 'exports', js)(localRequire, module, module.exports)
  return module.exports
}
const { routeWorkflowEdges } = load(resolve(root, 'edgeRouting.ts'))
const { edgePath } = load(resolve(root, 'graph.ts'))
const { smoothEdgeCurve } = load(resolve(root, 'edgeCurve.ts'))
const { layoutWorkflow, applyNodePositions } = load(resolve(root, 'workflowLayout.ts'))
const box = (x, y, width = 236, height = 133) => ({ x, y, width, height })
const edge = (from, to, extra = {}) => ({ from, to, fromSide: 'right', toSide: 'left', ...extra })
function samples(d) {
  const tokens = d.match(/[MCL]|-?\d+(?:\.\d+)?/g), points = []
  let at = { x: 0, y: 0 }, i = 0
  const read = () => ({ x: Number(tokens[i++]), y: Number(tokens[i++]) })
  while (i < tokens.length) {
    const command = tokens[i++]
    if (command === 'M') { at = read(); points.push(at); continue }
    if (command === 'L') {
      const end = read(), count = Math.max(1, Math.ceil(Math.hypot(end.x - at.x, end.y - at.y) / 2))
      for (let j = 1; j <= count; j++) points.push({ x: at.x + (end.x - at.x) * j / count, y: at.y + (end.y - at.y) * j / count })
      at = end; continue
    }
    assert.equal(command, 'C')
    const first = read(), last = read(), end = read()
    const count = Math.ceil((Math.hypot(first.x - at.x, first.y - at.y) + Math.hypot(last.x - first.x, last.y - first.y) + Math.hypot(end.x - last.x, end.y - last.y)) / 2)
    for (let j = 1; j <= count; j++) {
      const t = j / count, u = 1 - t
      points.push({ x: u ** 3 * at.x + 3 * u * u * t * first.x + 3 * u * t * t * last.x + t ** 3 * end.x, y: u ** 3 * at.y + 3 * u * u * t * first.y + 3 * u * t * t * last.y + t ** 3 * end.y })
    }
    at = end
  }
  return points
}
function assertBounds(routes) {
  for (const route of routes) for (const point of samples(route.d)) {
    assert.ok(point.x >= route.bounds.left - .01 && point.x <= route.bounds.right + .01 && point.y >= route.bounds.top - .01 && point.y <= route.bounds.bottom + .01, 'culling bounds contain route')
  }
}
function assertNoSharedRail(routes) {
  const rails = routes.flatMap((route, index) => {
    const p = samples(route.d), result = []
    for (let i = 1; i < p.length; i++) if (Math.abs(p[i].y - p[i - 1].y) < .00001 && Math.abs(p[i].x - p[i - 1].x) > .001) result.push({ index, y: p[i].y, left: Math.min(p[i].x, p[i - 1].x), right: Math.max(p[i].x, p[i - 1].x) })
    return result
  })
  for (let i = 0; i < rails.length; i++) for (let j = i + 1; j < rails.length; j++) {
    const a = rails[i], b = rails[j]
    if (a.index !== b.index && Math.abs(a.y - b.y) < .01) assert.ok(a.right <= b.left + .01 || b.right <= a.left + .01, `edges ${a.index}/${b.index} share horizontal route`)
  }
}

function overlapLength(a, b) {
  const grid = new Map(), key = (x, y) => `${x}:${y}`
  for (let j = 1; j < b.length; j++) {
    const p = b[j], previous = b[j - 1], length = Math.hypot(p.x - previous.x, p.y - previous.y)
    if (!length) continue
    const cell = key(Math.floor(p.x / 4), Math.floor(p.y / 4)), list = grid.get(cell) ?? []
    list.push({ ...p, tx: (p.x - previous.x) / length, ty: (p.y - previous.y) / length }); grid.set(cell, list)
  }
  let longest = 0, run = 0
  const endpoints = [a[0], a.at(-1)].filter(p => [b[0], b.at(-1)].some(q => Math.hypot(p.x - q.x, p.y - q.y) < .01))
  for (let i = 1; i < a.length; i++) {
    const p = a[i], previous = a[i - 1], length = Math.hypot(p.x - previous.x, p.y - previous.y)
    if (!length || endpoints.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 20)) { run = 0; continue }
    let matches = false
    for (let x = Math.floor(p.x / 4) - 1; x <= Math.floor(p.x / 4) + 1; x++) for (let y = Math.floor(p.y / 4) - 1; y <= Math.floor(p.y / 4) + 1; y++) {
      if ((grid.get(key(x, y)) ?? []).some(q => Math.hypot(p.x - q.x, p.y - q.y) <= 1.5 && Math.abs(q.tx * (p.x - previous.x) / length + q.ty * (p.y - previous.y) / length) > .999)) matches = true
    }
    run = matches ? run + length : 0; longest = Math.max(longest, run)
  }
  return longest
}

test('整理后的跨层连线从卡片底层分流，不与直链重合', () => {
  const nodes = ['root', 'a', 'b', 'end', 'sink'].map(id => ({ id, ...box(0, 0) }))
  const edges = [edge('root', 'a'), edge('root', 'b'), edge('a', 'end'), edge('b', 'end'), edge('end', 'sink'), edge('root', 'end'), edge('root', 'sink'), edge('a', 'sink'), edge('b', 'sink')]
  const placed = applyNodePositions(nodes, layoutWorkflow(nodes, edges).positions), boxes = new Map(placed.map(node => [node.id, node]))
  const routes = routeWorkflowEdges(edges, boxes)
  assert.equal(new Set(routes.map(route => route.d)).size, edges.length)
  assertBounds(routes); assertNoSharedRail(routes)
  assert.deepEqual(routeWorkflowEdges(edges, boxes), routes)
})

test('出入同一个连接点的并行线保留端点并使用不同曲线', () => {
  const a = box(0, 0), b = box(600, 0), boxes = new Map([['a', a], ['b', b]])
  const edges = [edge('a', 'b'), edge('a', 'b', { kind: 'version' }), edge('a', 'b', { fromPort: 'other' })]
  const routes = routeWorkflowEdges(edges, boxes)
  assert.equal(new Set(routes.map(route => route.d)).size, 3)
  for (const route of routes) { assert.match(route.d, /^M236 66\.5 /); assert.match(route.d, /591 66\.5$/) }
  assertBounds(routes)
})

test('相邻对齐节点的短连接优先直行，外侧长连接不能把它挤弯', () => {
  for (const reverse of [false, true]) {
    const boxes = new Map([0, 450, 1050, 1600].map((position, i) => [String(i), box(reverse ? -position : position, 0)]))
    const sides = reverse ? { fromSide: 'left', toSide: 'right' } : {}
    const direct = edge('1', '2', sides)
    const links = [edge('0', '3', sides), edge('0', '2', sides), direct, edge('1', '3', sides)]
    for (const edges of [links, [...links].reverse()]) {
      const routes = routeWorkflowEdges(edges, boxes)
      const index = edges.indexOf(direct), points = samples(routes[index].d)
      assert.ok(points.every(p => Math.abs(p.y - points[0].y) < .001), `adjacent connection should remain straight: reverse=${reverse}, ${routes[index].d}`)
      assert.equal(routes[index].d, edgePath(boxes.get('1'), boxes.get('2'), undefined, undefined, direct.fromSide, direct.toSide))
      assertBounds(routes); assertNoSharedRail(routes)
    }
  }
})

test('中间任务的位置和宽高不改变连线，保留反向接口和旧上下接口', () => {
  for (const variant of ['wide', 'reversed', 'vertical']) {
    const a = box(0, 200), b = box(1100, 200)
    if (variant === 'vertical') { a.outputPorts = [{ id: 'p', side: 'top', offset: 100 }]; b.inputPorts = [{ id: 'q', side: 'bottom', offset: 100 }] }
    const boxes = new Map([['a', a], ['b', b], ['middle', box(500, 100, 300, 400)], ['above-source', box(0, 0, 390, 130)]])
    const e = variant === 'reversed' ? edge('a', 'b', { fromSide: 'left', toSide: 'right' }) : variant === 'vertical' ? { from: 'a', to: 'b', fromPort: 'p', toPort: 'q' } : edge('a', 'b')
    const routes = routeWorkflowEdges([e], boxes)
    assertBounds(routes)
    assert.deepEqual(routes, routeWorkflowEdges([e], new Map([['a', a], ['b', b]])))
    boxes.set('middle', box(-500, -200, 3000, 2000))
    assert.deepEqual(routes, routeWorkflowEdges([e], boxes))
    if (variant === 'wide') {
      assert.ok(samples(routes[0].d).some(point => point.x > 500 && point.x < 800 && point.y > 100 && point.y < 500), 'straight connection may pass below the middle card')
      assert.equal(routes[0].bounds.top, 266.5)
      assert.equal(routes[0].bounds.bottom, 266.5)
    }
  }
})

test('折叠组内连线隐藏，组外重复可见端点分开，缺失端点不造路径', () => {
  const group = box(80, 80, 300, 180), target = box(700, 100)
  const boxes = new Map([['a', group], ['b', group], ['target', target]])
  const routes = routeWorkflowEdges([edge('a', 'b'), edge('a', 'target'), edge('b', 'target'), edge('missing', 'target')], boxes)
  assert.equal(routes[0].d, ''); assert.equal(routes[3].d, '')
  assert.notEqual(routes[1].d, routes[2].d)
  assertBounds(routes.filter(route => route.d))
})

test('密集跨层出线的弯段和折叠组陡曲线没有长段贴合', () => {
  const boxes = new Map(Array.from({ length: 15 }, (_, i) => [`n${i}`, box(80 + i * 376, 80)]))
  const edges = [...Array.from({ length: 14 }, (_, i) => edge(`n${i}`, `n${i + 1}`)), ...Array.from({ length: 13 }, (_, i) => edge('n0', `n${i + 2}`))]
  const routes = routeWorkflowEdges(edges, boxes).map(route => samples(route.d))
  for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) assert.ok(overlapLength(routes[i], routes[j]) < 24, `skip curves ${i}/${j} visually overlap`)
  const group = box(453, 26, 240, 100)
  const folded = new Map([['root', box(87, 186.375)], ['a', group], ['b', group], ['end', box(867, 186.375)]])
  const paired = routeWorkflowEdges([edge('root', 'a'), edge('root', 'b'), edge('a', 'end'), edge('b', 'end')], folded).map(route => samples(route.d))
  assert.ok(overlapLength(paired[0], paired[1]) < 24)
  assert.ok(overlapLength(paired[2], paired[3]) < 24)
})

test('千节点直链不扫描中间任务，输入与依赖不修改', () => {
  const boxes = new Map(Array.from({ length: 3000 }, (_, i) => [String(i), box(i * 376, 80)]))
  const edges = Array.from({ length: 2999 }, (_, i) => edge(String(i), String(i + 1)))
  const before = JSON.stringify([edges, [...boxes]])
  const started = performance.now(), routes = routeWorkflowEdges(edges, boxes), elapsed = performance.now() - started
  assert.equal(routes.length, 2999); assert.ok(routes.every(route => route.d))
  assert.ok(elapsed < 3000, `routing took ${elapsed}ms`)
  assert.equal(JSON.stringify([edges, [...boxes]]), before)
})

test('左右组合与反向同高连线平滑进出端点，不沿同一直线折返', () => {
  for (const x of [-500, 260, 900]) for (const fromSide of ['left', 'right']) for (const toSide of ['left', 'right']) {
    const a = box(0, 0), b = box(x, 0), e = edge('a', 'b', { fromSide, toSide })
    const route = routeWorkflowEdges([e], new Map([['a', a], ['b', b]]))[0]
    const values = route.d.match(/-?\d+(?:\.\d+)?/g).map(Number)
    const [sx, sy, cx, cy] = values, [lx, ly, ex, ey] = values.slice(-4)
    const sn = fromSide === 'left' ? -1 : 1, en = toSide === 'left' ? -1 : 1
    assert.equal(cy, sy); assert.equal(ly, ey)
    assert.ok((cx - sx) * sn > 0); assert.ok((lx - ex) * en > 0)
    if ((ex - sx) * sn < 0 || (sx - ex) * en < 0) assert.ok(samples(route.d).some(p => Math.abs(p.y - sy) > 1), 'reverse path needs an arc')
    assert.equal(route.d, edgePath(a, b, undefined, undefined, fromSide, toSide), 'preview and saved single edge agree')
    assertBounds([route])
  }
})

test('分流曲线相接处切线连续，端口处没有斜切或硬折角', () => {
  const boxes = new Map([['a', box(0, 0)], ['b', box(600, 0)], ['c', box(1000, 0)]])
  const routes = routeWorkflowEdges([edge('a', 'b'), edge('a', 'c'), edge('b', 'c')], boxes)
  for (const { d } of routes) {
    assert.ok(!d.includes('L'))
    const values = d.match(/-?\d+(?:\.\d+)?/g).map(Number)
    assert.equal(values[1], values[3]); assert.equal(values.at(-1), values.at(-3))
    for (let i = 8; i < values.length; i += 6) {
      const [lx, ly, x, y, rx, ry] = values.slice(i - 4, i + 2)
      const a = { x: x - lx, y: y - ly }, b = { x: rx - x, y: ry - y }
      assert.ok(a.x * b.x + a.y * b.y > 0)
      assert.ok(Math.abs(a.x * b.y - a.y * b.x) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) < .0001)
    }
  }
})

test('任务跨过完全对齐位置时，分流弧线不突然跳变', () => {
  const edges = [edge('a', 'b'), edge('a', 'c')]
  const route = y => routeWorkflowEdges(edges, new Map([['a', box(0, 0)], ['b', box(500, 0)], ['c', box(900, y)]]))[1]
  const center = route(0).d.match(/-?\d+(?:\.\d+)?/g).map(Number)
  for (const y of [-.01, .01]) {
    const shifted = route(y).d.match(/-?\d+(?:\.\d+)?/g).map(Number)
    assert.equal(shifted.length, center.length)
    assert.ok(Math.max(...shifted.map((v, i) => Math.abs(v - center[i]))) < .1)
  }
})

test('横向和纵向分支整段成弧，不在中间形成平移的直线台阶', () => {
  for (const axis of ['x', 'y']) {
    const vertical = axis === 'y', across = vertical ? 'x' : 'y'
    const boxes = new Map([0, 600, 1100].map((position, index) => [String(index), box(vertical ? 0 : position, vertical ? position : 0)]))
    const routes = vertical ? [
      smoothEdgeCurve({ x: 118, y: 133, nx: 0, ny: 1 }, { x: 118, y: 591, nx: 0, ny: -1 }),
      smoothEdgeCurve({ x: 118, y: 133, nx: 0, ny: 1 }, { x: 118, y: 1091, nx: 0, ny: -1 }, { x: 24, y: 0 }),
    ] : routeWorkflowEdges([edge('0', '1'), edge('0', '2')], boxes)
    const direct = samples(routes[0].d), branch = samples(routes[1].d)
    assert.ok(direct.every(point => Math.abs(point[across] - direct[0][across]) < .001), 'aligned single connection remains straight')
    const peak = Math.max(...branch.map(point => Math.abs(point[across] - branch[0][across])))
    assert.ok(peak > 1)
    for (const fraction of [.25, .75]) {
      const position = branch[0][axis] + (branch.at(-1)[axis] - branch[0][axis]) * fraction
      const point = branch.reduce((nearest, item) => Math.abs(item[axis] - position) < Math.abs(nearest[axis] - position) ? item : nearest)
      assert.ok(Math.abs(point[across] - branch[0][across]) < peak * .9, 'arc keeps bending through the middle instead of following an offset rail')
    }
    const numbers = routes[1].d.match(/-?\d+(?:\.\d+)?/g).map(Number)
    for (let i = 8; i < numbers.length; i += 6) {
      for (let coordinate = 0; coordinate < 2; coordinate++) {
        const incoming = numbers[i - 2 + coordinate] - 2 * numbers[i - 4 + coordinate] + numbers[i - 6 + coordinate]
        const outgoing = numbers[i - 2 + coordinate] - 2 * numbers[i + coordinate] + numbers[i + 2 + coordinate]
        assert.ok(Math.abs(incoming - outgoing) < .006, 'curvature as well as tangent stays continuous at joins')
      }
    }
    assertBounds(routes)
  }
})

test('落差很大的相向连接保持平缓前进，不因控制点交叉产生横向回头', () => {
  for (const y of [-900, 900]) {
    const start = box(0, 0), end = box(320, y)
    const route = routeWorkflowEdges([edge('a', 'b')], new Map([['a', start], ['b', end]]))[0]
    const points = samples(route.d)
    for (let i = 1; i < points.length; i++) assert.ok(points[i].x >= points[i - 1].x - .001, 'curve must progress toward the target')
    assert.equal(route.d, edgePath(start, end, undefined, undefined, 'right', 'left'))
    assertBounds([route])
  }
})
