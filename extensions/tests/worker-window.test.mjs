import test from 'node:test'
import { testWorkerWindow } from './worker-window-fixture.mjs'
test('real worker prepares three original nodes concurrently, shares one upload and keeps drafts isolated', () => testWorkerWindow(false))
