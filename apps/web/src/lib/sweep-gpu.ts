/// <reference types="@webgpu/types" />

import type { SweepRequest } from './sweep'

export type Channel = { left: number[]; right: number[]; rate: number }
const workgroupSize = 64

// Each invocation advances one trajectory. All reaction rates use the same
// concentration snapshot, and each trajectory owns its state and status.
function shader(species: number) {
  return `
struct Params {
  trials: u32,
  start: u32,
  end: u32,
  steps: u32,
  step: f32,
  last_step: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> model: array<u32>;
@group(0) @binding(2) var<storage, read_write> state: array<f32>;
@group(0) @binding(3) var<storage, read_write> failed_step: array<u32>;

const species = ${species}u;

@compute @workgroup_size(${workgroupSize})
fn advance(@builtin(global_invocation_id) id: vec3<u32>) {
  let trial = id.x;
  if (trial >= params.trials) { return; }
  if (failed_step[trial] != 0u) { return; }

  let offset = trial * species;
  var x: array<f32, species>;
  var dx: array<f32, species>;
  for (var i = 0u; i < species; i++) {
    x[i] = state[offset + i];
  }
  for (var step = params.start; step < params.end; step++) {
    for (var i = 0u; i < species; i++) {
      dx[i] = bitcast<f32>(model[3u*i]) - bitcast<f32>(model[3u*i + 1u]) * x[i];
    }

    var cursor = 3u * species;
    while (cursor < arrayLength(&model)) {
      var rate = bitcast<f32>(model[cursor]);
      let left = cursor + 3u;
      let right = left + model[cursor + 1u];
      let end = right + model[cursor + 2u];
      for (var i = left; i < right; i++) { rate *= x[model[i]]; }
      for (var i = left; i < right; i++) { dx[model[i]] -= rate; }
      for (var i = right; i < end; i++) { dx[model[i]] += rate; }
      cursor = end;
    }

    let dt = select(params.step, params.last_step, step + 1u == params.steps);
    for (var i = 0u; i < species; i++) {
      if (model[3u*i + 2u] != 0u) { continue; }
      let next = x[i] + dx[i] * dt;
      if (next < 0.0 || (bitcast<u32>(next) & 0x7fffffffu) >= 0x7f800000u) {
        failed_step[trial] = step + 1u;
        return;
      }
      x[i] = next;
    }
  }
  for (var i = 0u; i < species; i++) {
    state[offset + i] = x[i];
  }
}
`
}

type Session = {
  device: GPUDevice
  pipeline?: { species: number; compute: GPUComputePipeline }
  lost: boolean
}
let session: Promise<Session> | undefined

async function openDevice(): Promise<Session> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw Error('WebGPU adapter unavailable')
  const device = await adapter.requestDevice()
  const current: Session = { device, lost: false }
  void device.lost.then(() => {
    current.lost = true
    session = undefined
  })
  return current
}

function toFloat32(value: number) {
  const rounded = Math.fround(value)
  // WGSL implementations may flush subnormal values to zero.
  if (!Number.isFinite(rounded) || (value !== 0 && Math.abs(rounded) < 2 ** -126))
    throw Error('Input is outside the normal f32 range')
  return rounded
}

export async function gpuEndpoints(
  { spec, species, initials }: SweepRequest,
  channels: Channel[],
  progress: (value: number) => void,
): Promise<Float32Array<ArrayBuffer>> {
  const model = spec.model.species
  if (model.length > 64) throw Error('WebGPU sweeps support up to 64 species')
  const step = toFloat32(spec.step)
  let steps = Math.ceil(spec.duration / spec.step)
  if (steps > 1 && (steps - 1) * spec.step >= spec.duration) steps--
  const lastStep = toFloat32(spec.duration - (steps - 1) * spec.step)

  // Pack f32 values and u32 indices in the same storage buffer.
  const table = new Uint32Array(
    3 * model.length + channels.reduce((size, ch) => size + 3 + ch.left.length + ch.right.length, 0),
  )
  const floats = new Float32Array(table.buffer)
  let word = 0
  for (const { source, sink, fixed } of model) {
    floats[word++] = toFloat32(source)
    floats[word++] = toFloat32(sink)
    table[word++] = Number(fixed)
  }
  for (const { rate, left, right } of channels) {
    floats[word++] = toFloat32(rate)
    table[word++] = left.length
    table[word++] = right.length
    table.set(left, word)
    word += left.length
    table.set(right, word)
    word += right.length
  }
  const initialState = Float32Array.from(
    initials.flatMap((initial) =>
      model.map((item, index) => toFloat32(index === species ? initial : item.initial)),
    ),
  )

  const current = await (session ??= openDevice().catch((error) => {
    session = undefined
    throw error
  }))
  const { device } = current
  if (current.pipeline?.species !== model.length) {
    const compute = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: {
        module: device.createShaderModule({ code: shader(model.length) }),
        entryPoint: 'advance',
      },
    })
    current.pipeline = { species: model.length, compute }
  }
  const { compute } = current.pipeline
  const groups = Math.ceil(initials.length / workgroupSize)
  const stateBytes = initialState.byteLength
  const statusBytes = initials.length * 4
  const { maxStorageBufferBindingSize, maxBufferSize, maxComputeWorkgroupsPerDimension } = device.limits
  if (
    Math.max(stateBytes, table.byteLength, statusBytes) > maxStorageBufferBindingSize ||
    stateBytes + statusBytes > maxBufferSize ||
    groups > maxComputeWorkgroupsPerDimension
  )
    throw Error('Sweep exceeds the WebGPU adapter limits')

  const buffers: GPUBuffer[] = []
  function buffer(size: number, usage: GPUBufferUsageFlags) {
    const created = device.createBuffer({ size, usage })
    buffers.push(created)
    return created
  }
  device.pushErrorScope('validation')
  try {
    const storage = GPUBufferUsage.STORAGE
    const upload = GPUBufferUsage.COPY_DST
    const download = GPUBufferUsage.COPY_SRC
    const params = buffer(32, GPUBufferUsage.UNIFORM | upload)
    const coefficients = buffer(table.byteLength, storage | upload)
    const state = buffer(stateBytes, storage | upload | download)
    const failed = buffer(statusBytes, storage | download)
    const readback = buffer(stateBytes + statusBytes, GPUBufferUsage.MAP_READ | upload)
    const bindGroup = device.createBindGroup({
      layout: compute.getBindGroupLayout(0),
      entries: [params, coefficients, state, failed].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    })
    device.queue.writeBuffer(coefficients, 0, table)
    device.queue.writeBuffer(state, 0, initialState)

    const settings = new Uint32Array(8)
    settings[0] = initials.length
    settings[3] = steps
    new Float32Array(settings.buffer).set([step, lastStep], 4)
    // Keep individual dispatches short, with bounded work queued on cancel.
    const chunk = Math.max(
      1,
      Math.min(
        2048,
        Math.floor(250_000 / table.length),
        Math.floor(200_000_000 / (Math.max(workgroupSize, initials.length) * table.length)),
      ),
    )
    for (let from = 0, dispatch = 1; from < steps; from += chunk, dispatch++) {
      const end = Math.min(from + chunk, steps)
      settings[1] = from
      settings[2] = end
      device.queue.writeBuffer(params, 0, settings)
      const encoder = device.createCommandEncoder()
      const pass = encoder.beginComputePass()
      pass.setPipeline(compute)
      pass.setBindGroup(0, bindGroup)
      pass.dispatchWorkgroups(groups)
      pass.end()
      if (end === steps) {
        encoder.copyBufferToBuffer(state, 0, readback, 0, stateBytes)
        encoder.copyBufferToBuffer(failed, 0, readback, stateBytes, statusBytes)
      }
      device.queue.submit([encoder.finish()])
      if (dispatch % 8 === 0 && end !== steps) {
        await device.queue.onSubmittedWorkDone()
        if (current.lost) throw Error('WebGPU device lost')
        progress(end / steps)
      }
    }
    await readback.mapAsync(GPUMapMode.READ)
    if (current.lost) throw Error('WebGPU device lost')
    const mapped = readback.getMappedRange()
    const failure = new Uint32Array(mapped, stateBytes).findIndex((value) => value !== 0)
    if (failure >= 0) throw Error('Invalid f32 concentration in trial ' + (failure + 1))
    const values = new Float32Array(mapped, 0, initialState.length).slice()
    if (values.some((value) => !Number.isFinite(value) || value < 0)) throw Error('Invalid f32 endpoint')
    readback.unmap()
    return values
  } finally {
    for (const item of buffers) item.destroy()
    const error = await device.popErrorScope()
    if (error) throw Error(error.message)
  }
}
