import {
  $, live, pasteButton, clearButton, clearField, setField, download, status,
  clearStatus, bytes, dropZone, filePicker, readFileText, remember, prefill,
  receive, shortcuts
} from '../lib/ui.js'

const input = $('#input')
const format = $('#format')
const inputLabel = $('#input-label')
const problems = $('#problems')
const convert = $('#convert')
const save = $('#download')

// A document that never finishes compiling would otherwise hang the worker.
const TIMEOUT = 60000

const SAMPLE = `#set page(paper: "a4", margin: 2.5cm)
#set heading(numbering: "1.")

= Release notes

This PDF was made *in your browser* with _Typst_.

== Changes
- Faster builds
- Fewer surprises

== A table and some maths
#table(
  columns: 2,
  [*Tool*], [*Runs*],
  [Typst], [Locally],
)

$ sum_(k=1)^n k = (n(n+1)) / 2 $
`

let worker
let timer
let pdf = null

function stopWorker() {
  worker?.terminate()
  worker = null
}

function finish() {
  clearTimeout(timer)
  convert.disabled = false
}

// An old PDF must not be downloadable once the text it came from has changed.
function discard() {
  pdf = null
  save.disabled = true
  problems.value = ''
}

function fail(message) {
  finish()
  stopWorker()
  status(message, 'err')
}

// "/main.typ:2:2: error: …" reads better without the file name, there being
// only the one file. A failed file or package load otherwise talks about
// command-line flags and JavaScript values, neither of which means much here.
const describe = problem => problem
  .replace(/^\/main\.typ:(\d+):(\d+): /, 'line $1, column $2: ')
  .replace(/failed to load file [\s\S]*/, 'images and other files cannot be included here')
  .replace(/failed to load package [\s\S]*/, 'packages cannot be imported here')

function reply({ data }) {
  finish()
  if (data.failed) return fail(data.failed)

  problems.value = data.problems.map(describe).join('\n')

  if (!data.pdf) return status('That did not compile — see the messages below', 'err')

  pdf = data.pdf
  save.disabled = false
  status(`PDF ready, ${bytes(pdf.length)}`, 'ok')
}

function run() {
  if (convert.disabled) return
  discard()
  if (!input.value.trim()) return clearStatus()

  if (!worker) {
    worker = new Worker('/assets/js/lib/typst-worker.js', { type: 'module' })
    worker.addEventListener('message', reply)
    worker.addEventListener('error', () => fail('Could not start the compiler'))
    status('Loading the compiler (about 14 MB, first time only)…', 'info')
  } else {
    status('Converting…', 'info')
  }

  convert.disabled = true
  timer = setTimeout(() => fail('Gave up after 60 seconds'), TIMEOUT)
  worker.postMessage({ text: input.value, format: format.value })
}

function relabel() {
  inputLabel.textContent = format.value === 'text' ? 'Plain text' : 'Typst'
}

function reset() {
  if (convert.disabled) {
    finish()
    stopWorker()
  }
  discard()
  clearStatus()
}

async function load(file) {
  setField(input, await readFileText(file))
  format.value = file.name.toLowerCase().endsWith('.typ') ? 'typst' : 'text'
  relabel()
  reset()
}

convert.addEventListener('click', run)
save.addEventListener('click', () => pdf && download('document.pdf', pdf, 'application/pdf'))

$('#sample').addEventListener('click', () => {
  format.value = 'typst'
  setField(input, SAMPLE)
  relabel()
  run()
})

dropZone($('#input-pane'), load)
filePicker($('#open'), load, '.typ,.txt,.md,.log')

live([input, format], () => { relabel(); reset() }, 0)
pasteButton($('#paste'), input, reset)
clearButton($('#clear'), input, reset)
shortcuts({ run, clear: () => { clearField(input); reset() } })

remember('devtools.typst', [format])
prefill([input, format])
relabel()
receive(input, reset)
