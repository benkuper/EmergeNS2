// ABI 1 permits a single bounded 32-bit memory, no tables, imports or start function.
export function checkModule(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length > 1048576 || !WebAssembly.validate(bytes)) throw Error('Invalid or large Wasm')
  let pos = 8,
    found = false
  function read() {
    let n = 0
    for (let i = 0; i < 5 && pos < bytes.length; i++) {
      const byte = bytes[pos++]
      n += (byte & 127) * 2 ** (7 * i)
      if (byte < 128) return n
    }
    throw Error('Invalid section')
  }
  while (pos < bytes.length) {
    const kind = bytes[pos++],
      size = read(),
      end = pos + size
    if ([2, 4, 8].includes(kind)) throw Error('Imports, tables and start are prohibited')
    if (kind === 5) {
      if (read() !== 1 || read() !== 1 || read() > 64 || read() > 64)
        throw Error('Require memory maximum of 64 pages')
      found = true
    }
    pos = end
  }
  if (!found) throw Error('Missing memory')
}
