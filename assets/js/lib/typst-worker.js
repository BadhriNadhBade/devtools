// Compiles Typst to PDF off the main thread. This file is the only script on
// the site with its own Content-Security-Policy (see _headers): it needs to
// run WebAssembly and fetch the compiler and fonts from this origin, and the
// page itself stays unable to do either.

import init, { TypstCompilerBuilder } from '../../typst/compiler.js'

const BASE = '/assets/typst'

const FONTS = [
  'LibertinusSerif-Regular.otf',
  'LibertinusSerif-Bold.otf',
  'LibertinusSerif-Italic.otf',
  'LibertinusSerif-BoldItalic.otf',
  'NewCMMath-Regular.otf',
  'DejaVuSansMono.ttf',
  'DejaVuSansMono-Bold.ttf',
  'DejaVuSansMono-Oblique.ttf',
  'DejaVuSansMono-BoldOblique.ttf'
]

// The compiler builds a few placeholder callbacks with `new Function`, which
// the policy rightly refuses: allowing it would mean allowing eval. The bodies
// are fixed, so hand back the same functions written out. Anything not listed
// here is an error, never evaluated.
const STUBS = {
  'return 0': () => 0,
  'return true': () => true,
  'return path': path => path,
  "throw new Error('Dummy AccessModel, please initialize compiler with withAccessModel()')": () => {
    throw new Error('A document here cannot read other files')
  },
  "throw new Error('Dummy Registry, please initialize compiler with withPackageRegistry()')": () => {
    throw new Error('Packages cannot be imported here')
  }
}

self.Function = new Proxy(Function, {
  construct(target, args) {
    const body = args[args.length - 1]
    if (!Object.hasOwn(STUBS, body)) throw new Error(`Refused to evaluate: ${body}`)
    return STUBS[body]
  }
})

async function get(path) {
  const response = await fetch(`${BASE}/${path}`)
  if (!response.ok) throw new Error(`Could not load ${path} (${response.status})`)
  return new Uint8Array(await response.arrayBuffer())
}

// The compiler is stored gzipped to fit the host's per-file limit. Some servers
// label a .gz file as gzip-encoded and the browser then unpacks it in transit,
// so look at the bytes rather than assume.
async function unpack(data) {
  if (data[0] !== 0x1f || data[1] !== 0x8b) return data
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function load() {
  const [wasm, ...fonts] = await Promise.all([
    get('compiler.wasm.gz').then(unpack),
    ...FONTS.map(name => get(`fonts/${name}`))
  ])

  await init({ module_or_path: wasm })

  const builder = new TypstCompilerBuilder()
  // No file system and no package registry: the only files a document can see
  // are the ones handed to it below.
  builder.set_dummy_access_model()
  for (const font of fonts) await builder.add_raw_font(font)
  return builder.build()
}

let loading

// Plain text is read back from a file rather than spliced into the source, so
// nothing in it can be taken as markup.
const PLAIN = '#raw(read("input.txt"), block: true)\n'

self.addEventListener('message', async ({ data: { text, format } }) => {
  try {
    loading ||= load()
    const compiler = await loading

    compiler.reset()
    compiler.reset_shadow()
    if (format === 'text') {
      compiler.add_source('/main.typ', PLAIN)
      compiler.map_shadow('/input.txt', new TextEncoder().encode(text))
    } else {
      compiler.add_source('/main.typ', text)
    }

    // 2 asks for diagnostics as "file:line:column: severity: message" strings.
    const { result, diagnostics: problems = [] } = compiler.compile('/main.typ', undefined, 'pdf', 2)

    self.postMessage({ pdf: result, problems }, result ? [result.buffer] : [])
  } catch (err) {
    // A panic leaves the WebAssembly instance unusable, so say so and let the
    // page start a fresh worker.
    self.postMessage({ failed: String(err?.message || err) })
  }
})
