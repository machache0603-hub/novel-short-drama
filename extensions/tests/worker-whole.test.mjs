import test from 'node:test'
import { testWorkerWindow } from './worker-window-fixture.mjs'
test('新版实际工作器并行准备 30 项，复用快照和素材且不提前发送', () => testWorkerWindow(true, 30, true))
