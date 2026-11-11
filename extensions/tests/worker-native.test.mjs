import test from 'node:test'
import { testWorkerWindow } from './worker-window-fixture.mjs'
test('原生工作器并行准备原节点、合并创建和共享上传，不选择输入框也不提交', () => testWorkerWindow(true))
