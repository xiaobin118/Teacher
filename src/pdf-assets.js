// Resolve only these two browser modules. No directory route, source maps or
// PDF viewer (which includes separate scripting support) are served.
export function addPdfAssets(assets) {
  assets.set('/pdf.js', new URL('../web/pdf.js', import.meta.url))
  for (const name of ['pdf.mjs', 'pdf.worker.mjs']) {
    const url = import.meta.resolve('pdfjs-dist/build/' + name)
    assets.set('/pdfjs/' + name, new URL(url))
  }
}
