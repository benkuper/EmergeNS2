import { parentPort, workerData } from 'node:worker_threads'
import { execute } from '../extension-host/interpreter.ts'

// Keep guest text inside QuickJS. Never import an extension as a Node module.
const { code, input, handler } = workerData
const value = await execute(code, input, handler)
parentPort.postMessage(value)
