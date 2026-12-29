// The site of TypeDown, https://typedown.wz.io: a page in each language and a mirror of the latest release.
//   node scripts/site.mjs <folder of the mirror's files> [<out>]   what the release workflow puts on the branch `site`
//   node scripts/site.mjs --preview [<folder>] [<out>]             the pages alone, to look at and to check in CI
// What a page says is in site/<language>.json. The pictures are read from docs/ and what changed from release/.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { escape, line } from '../site/marks.js'
import { palettes } from '../src/themes.ts'
const SITE = 'https://typedown.wz.io', REPO = 'https://github.com/DejavuMoe/TypeDown'
// Cloudflare Pages takes no file over 25 MiB.
const LIMIT = 25 * 1024 * 1024
const args = process.argv.slice(2), preview = args[0] === '--preview'; if (preview) args.shift()
const [folder, out = 'dist/site'] = args
if (!folder && !preview) throw Error('Usage: site.mjs <folder of the mirror> [<out>] | --preview [<folder>] [<out>]')
const project = JSON.parse(readFileSync('nsh.json', 'utf8')), root = resolve(out)
if (existsSync(root) && !existsSync(resolve(root, 'latest-version.txt')) && readdirSync(root).length)
  throw Error(`${root} holds something other than a site`)

// The files of the release. The manifest names the version; without one only a preview is made.
const files = folder ? readdirSync(folder).filter(name => statSync(resolve(folder, name)).isFile()) : []
const signed = files.includes('latest.json') && files.includes('latest.json.sig')
if (!signed && !preview) throw Error(`${folder} has no signed manifest`)
const latest = signed ? JSON.parse(readFileSync(resolve(folder, 'latest.json'), 'utf8')) : null
const version = latest?.version ?? files.map(name => /^TypeDown-([\d.]+)-windows-x86_64\.zip$/.exec(name)?.[1]).find(Boolean) ??
  project.version
const downloads = [['windows', `TypeDown-${version}-windows-x86_64-setup.exe`], ['portable', `TypeDown-${version}-windows-x86_64.zip`],
  ['macos', `TypeDown-${version}-macos-aarch64.tar.gz`], ['linux', `TypeDown-${version}-linux-x86_64.tar.gz`]]
// 0.1.21 and before have no build for Intel Macs, and site.yml makes the pages again around whichever release is out.
const intel = `TypeDown-${version}-macos-x86_64.tar.gz`
if (!folder || files.includes(intel)) downloads.splice(3, 0, ['intel', intel])
const lastMac = downloads.findLast(([kind]) => kind === 'macos' || kind === 'intel')[0]
// 0.1.18 and before have no AppImage, and up to 0.1.25 its name says `linux`. With a GTK of its own it is more than
// Cloudflare Pages takes, so the page leads to the one on GitHub.
const images = [`TypeDown-${version}-x86_64.AppImage`, `TypeDown-${version}-linux-x86_64.AppImage`]
const image = folder ? images.find(name => files.includes(name)) : images[0]
if (image) downloads.push(['appimage', image])
const large = name => files.includes(name) && statSync(resolve(folder, name)).size > LIMIT
const away = name => name === image && large(name), kept = files.filter(name => !away(name))
// Nor has 0.1.20 a Debian package.
const deb = `TypeDown-${version}-linux-x86_64.deb`
if (!folder || files.includes(deb)) downloads.push(['deb', deb])
const hash = name => createHash('sha256').update(readFileSync(resolve(folder, name))).digest('hex')
for (const name of kept) if (large(name))
  throw Error(`${name} is over the 25 MiB Cloudflare Pages takes: move the mirror's archives to R2`)
if (!preview) for (const [, name] of downloads) if (!files.includes(name)) throw Error(`Missing ${name}`)
// Every file the manifest sends an app to is here, and is the one that was signed for.
if (latest) for (const item of [...Object.values(latest.localizedNotes ?? {}), ...Object.values(latest.platforms),
  ...Object.values(latest.platforms).flatMap(p => p.deltas ?? [])]) {
  const name = basename(new URL(item.url).pathname)
  if (item.url !== `${SITE}/download/${name}`) throw Error(`${item.url} is not on the mirror`)
  if (!files.includes(name) || hash(name) !== item.sha256) throw Error(`${name} is not the file the manifest signs`)
}

// The languages: the page's path, its `lang`, and the release notes it reads, the first that is there.
const languages = [['en', '', 'en', ['']], ['zh-hans', 'zh-hans/', 'zh-Hans', ['.zh']],
  ['zh-hant', 'zh-hant/', 'zh-Hant', ['.zh-Hant', '.zh']], ['ja', 'ja/', 'ja', ['.ja', '']],
  ['ko', 'ko/', 'ko', ['.ko', '']]]
const locales = { en: 'en_US', 'zh-hans': 'zh_CN', 'zh-hant': 'zh_TW', ja: 'ja_JP', ko: 'ko_KR' }
const names = { en: 'English', 'zh-hans': '简体中文', 'zh-hant': '繁體中文', ja: '日本語', ko: '한국어' }
const parts = text => text.split('.').map(Number)
const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; return y[0] - x[0] || y[1] - x[1] || y[2] - x[2] }
const versions = readdirSync('release').map(name => /^(\d+\.\d+\.\d+)\.md$/.exec(name)?.[1]).filter(Boolean)
  .filter(one => newer(one, version) >= 0).sort(newer)
// The version on the page has its notes in every language (Korean starting in 0.2.11); older ones fall back gracefully.
const requiredNotes = newer('0.2.11', version) >= 0 ? ['', '.zh', '.zh-Hant', '.ja', '.ko'] : ['', '.zh', '.zh-Hant', '.ja']
for (const suffix of requiredNotes) if (!existsSync(`release/${version}${suffix}.md`))
  throw Error(`Write release/${version}${suffix}.md first`)
const notesOf = (one, suffixes) => { const file = suffixes.map(s => `release/${one}${s}.md`).concat(`release/${one}.md`).find(existsSync)
  return readFileSync(file, 'utf8').replaceAll('\r', '').trim() }

const used = new Set()
// The small Markdown of release notes and of the strings: lists, code, bold and links.
function inline(text) { const codes = []
  return escape(text.replace(/`([^`]+)`/g, (_, code) => `\0${codes.push(code) - 1}\0`))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\0(\d+)\0/g, (_, i) => `<code>${escape(codes[i])}</code>`) }
const list = notes => `<ul>${notes.split('\n').filter(Boolean).map(l => { if (!l.startsWith('- ')) throw Error(`Release notes are lists: ${l}`)
  return `<li>${inline(l.slice(2))}</li>` }).join('')}</ul>`
const strings = id => JSON.parse(readFileSync(`site/${id}.json`, 'utf8'))
const keys = JSON.stringify(Object.keys(strings('en')))
const shot = name => { used.add(name); return name }
// The same few lines twice: as they are typed, and as they are set.
const turned = say => [`## ${say.docTitle}

${say.docText}

$$
V \\approx \\frac{h}{3}\\left(A_1 + A_2 + \\sqrt{A_1 A_2}\\right)
$$

| ${say.docPlace} | ${say.docWarm} | ${say.docDeep} |
|:---|---:|---:|
| ${say.docEast} | 18 °C | 3.2 m |
| ${say.docSouth} | 17 °C | 5.7 m |

${'```'}mermaid
flowchart LR
 A[${say.docSample}] --> B{${say.docValid}}
 B -->|${say.docYes}| C[(${say.docRecord})]
 B -->|${say.docNo}| D[${say.docAgain}]
${'```'}`, `<div class="h2">${say.docTitle}</div><p>${say.docText}</p>
<math display="block"><mi>V</mi><mo>≈</mo><mfrac><mi>h</mi><mn>3</mn></mfrac><mrow><mo>(</mo><msub><mi>A</mi><mn>1</mn></msub><mo>+</mo><msub><mi>A</mi><mn>2</mn></msub><mo>+</mo><msqrt><msub><mi>A</mi><mn>1</mn></msub><msub><mi>A</mi><mn>2</mn></msub></msqrt><mo>)</mo></mrow></math>
<table><tr><th>${say.docPlace}</th><th>${say.docWarm}</th><th>${say.docDeep}</th></tr><tr><td>${say.docEast}</td><td>18 °C</td><td>3.2 m</td></tr><tr><td>${say.docSouth}</td><td>17 °C</td><td>5.7 m</td></tr></table>
<svg class="chart" viewBox="0 0 640 150" role="img" aria-label="${say.docSample}, ${say.docValid}, ${say.docRecord}, ${say.docAgain}">
<g class="wire"><path d="M116 75h52"/><path d="M320 75c34 0 40-41 76-41h52"/><path d="M320 75c34 0 40 41 76 41h36"/></g>
<g class="tip"><path d="m162 70 8 5-8 5z"/><path d="m444 29 8 5-8 5z"/><path d="m428 111 8 5-8 5z"/></g>
<g class="shape"><rect x="8" y="53" width="108" height="44" rx="6"/><path d="m245 27 75 48-75 48-75-48z"/><path d="M454 18c0-10 116-10 116 0v32c0 10-116 10-116 0zM454 18c0 10 116 10 116 0"/><rect x="438" y="94" width="148" height="44" rx="6"/></g>
<g class="word"><text x="62" y="80">${say.docSample}</text><text x="245" y="80">${say.docValid}</text><text x="512" y="44">${say.docRecord}</text><text x="512" y="121">${say.docAgain}</text></g>
<g class="word small"><text x="386" y="28">${say.docYes}</text><text x="386" y="133">${say.docNo}</text></g></svg>`]
// The icons are the application's. One it has no use for lies in site/lucide, from the same version of Lucide.
const drawing = name => [`resources/lucide/${name}.svg`, `site/lucide/${name}.svg`].find(existsSync)
const icon = name => readFileSync(drawing(name), 'utf8').trim().replace(/^<svg[^>]*>/, '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">')
// The papers of the application as CSS, and round the window a page a shade off the paper, so its edge is seen.
const shades = { light: '#F3F1EB', dark: '#101215', kami: '#ECEAE0' }
// Colors seen through, written out for the browsers without `color-mix`.
const thin = t => Object.entries({ 'primary-14': t.primary + '24', 'primary-25': t.primary + '40', 'primary-40': t.primary + '66',
  'accent-70': t.accent + 'B3', 'quiet-60': t['muted-foreground'] + '99',
  'warning-35': t.warning + '59', 'popover-72': t.popover + 'B8' }).map(([key, color]) => `--${key}: ${color};`).join(' ')
const papers = Object.entries(palettes).map(([name, tokens]) => `${name === 'light' ? ':root, ' : ''}[data-paper=${name}] { color-scheme: ${
  name === 'dark' ? 'dark' : 'light'}; --page: ${shades[name]}; ${thin(tokens)} ${Object.entries(tokens).map(([key, color]) => `--${key}: ${color};`).join(' ')} }`).join('\n')
// The Mac app is not notarized: this takes off the mark that keeps macOS from opening a downloaded copy.
const commandBox = (say, code, label = '') => `<div class="command">${label ? `<p>${label}</p>` : ''}<div><code>${escape(code)}</code><button type="button" data-copied="${say.copied}" title="${say.copy}" aria-label="${say.copy}">${icon('copy')}${icon('check')}</button></div></div>`
const quarantine = say => commandBox(say, 'xattr -dr com.apple.quarantine /Applications/TypeDown.app', say.macRun)
const guides = say => `<div class="guides">${say.imageExamples.map(([head, text, rows, code], i) => `<details${i ? '' : ' open'}><summary>${escape(head)}</summary><div class="guide-body"><p>${inline(text)}</p><ul>${rows.map(row => `<li>${inline(row)}</li>`).join('')}</ul>${code ? commandBox(say, code) : ''}</div></details>`).join('\n')}</div>`
// What search engines read about the program. Nothing here that the page does not say.
const facts = (say, url, lang) => ({ '@context': 'https://schema.org', '@graph': [
  { '@type': 'WebSite', '@id': `${SITE}/#site`, name: 'TypeDown', url: `${SITE}/` },
  { '@type': 'SoftwareApplication', '@id': `${SITE}/#app`, name: 'TypeDown', description: say.description, url, inLanguage: lang,
    applicationCategory: 'UtilitiesApplication', operatingSystem: 'Windows, macOS, Linux', softwareVersion: version,
    downloadUrl: `${url}#download`, image: `${SITE}/icon-192.png`, screenshot: `${SITE}/images/${shot(`hero-${say.image}.png`)}`,
    license: `${REPO}/blob/master/LICENSE`, sameAs: REPO, isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } }] })
function page([id, path, lang, suffixes]) { const say = strings(id), url = `${SITE}/${path}`
  if (JSON.stringify(Object.keys(say)) !== keys) throw Error(`site/${id}.json does not have the strings of site/en.json`)
  for (const key of ['steps', 'facts', 'doc', 'imageModes', 'imageExamples']) if (say[key].length !== strings('en')[key].length) throw Error(`site/${id}.json: ${key} is not as long as in site/en.json`)
  const size = name => files.includes(name) ? `${(statSync(resolve(folder, name)).size / 1e6).toFixed(1)} MB` : ''
  const [typed, set] = turned(say), gets = { windows: say.getWindows, macos: say.getMacos, intel: say.getMacos, linux: say.getLinux }
  const tool = (name, picture, label) => `<button type="button" data-tool="${name}" title="${label}" aria-label="${label}">${icon(picture)}</button>`
  return [path, `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(say.title)}</title>
<meta name="description" content="${escape(say.description)}">
<link rel="canonical" href="${url}">
${languages.map(([, p, l]) => `<link rel="alternate" hreflang="${l}" href="${SITE}/${p}">`).join('\n')}
<link rel="alternate" hreflang="x-default" href="${SITE}/">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="application-name" content="TypeDown">
<meta name="theme-color" content="${shades.light}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${shades.dark}" media="(prefers-color-scheme: dark)">
<meta property="og:type" content="website">
<meta property="og:site_name" content="TypeDown">
<meta property="og:title" content="${escape(say.title)}">
<meta property="og:description" content="${escape(say.description)}">
<meta property="og:url" content="${url}">
<meta property="og:locale" content="${locales[id]}">
${languages.filter(([other]) => other !== id).map(([other]) => `<meta property="og:locale:alternate" content="${locales[other]}">`).join('\n')}
<meta property="og:image" content="${SITE}/cards/${id}.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escape(say.headline)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<script type="application/ld+json">${JSON.stringify(facts(say, url, lang)).replaceAll('<', '\\u003c')}</script>
<script src="/language.js"></script>
<link rel="stylesheet" href="/site.css">
<script type="module" src="/site.js"></script>
</head>
<body>
<header class="top">
<a class="home" href="/${path}"><img src="/icon-192.png" alt="" width="26" height="26">TypeDown</a>
<nav><a href="${REPO}">${say.source}</a><details class="languages"><summary aria-label="${say.languages}">${names[id]}</summary><div>${
    languages.map(([other, p, l]) => `<a href="/${p}" lang="${l}" hreflang="${l}"${other === id ? ' aria-current="page"' : ''}>${names[other]}</a>`).join('')}</div></details></nav>
</header>
<main>
<section class="hero"><h1>${say.headline}</h1><p>${say.lead.replace(/^.+?(?:。|\.(?= ))/, '<span>$&</span>')}</p>
<div class="go"><a class="get" href="#download">${say.get}</a><a href="#download">${say.others}</a></div></section>
<section class="stage"><div class="hold">
<div class="says">${say.steps.map(([head, text]) => `<div><h2>${head}</h2><p>${text}</p></div>`).join('')}</div>
<div class="window" role="group" aria-label="${say.window}">
<div class="bar" aria-hidden="true"><span>${icon('menu')}</span><span class="name">${say.file}</span><span>${icon('minus')}${icon('square')}${icon('x')}</span></div>
<div class="side" aria-hidden="true"><div><p>${say.openFiles}${icon('plus')}</p><ul>${[say.file, ...say.fileMore].map((name, i) => `<li${i ? '' : ' class="on"'}><i></i>${icon('file-text')}<span>${name}</span></li>`).join('')}</ul></div></div>
<div class="paper"><div class="page">
<div class="sheet" role="textbox" aria-multiline="true" aria-label="${say.window}" spellcheck="false" autocapitalize="off">${say.doc.map(one => { const { kind, html } = line(one); return `<div class="${kind}">${html}</div>` }).join('')}</div>
<div class="rest"><div class="set">${set}</div><pre class="typed" aria-hidden="true">${typed.split('\n\n').map(part =>
  /^[$|`]/.test(part) ? `<span>${escape(part)}</span>` : escape(part)).join('\n\n')}</pre></div>
</div></div>
<div class="rail" aria-hidden="true"><ul></ul></div>
<div class="switch">${tool('files', 'sidebar', say.toolFiles)}</div>
<div class="turn" style="display:flex;gap:2px">${tool('paper', 'settings', say.toolPaper)}${tool('outline', 'indent', say.toolOutline)}</div>
<div class="dock" role="toolbar">${[tool('read', 'book-open', say.toolRead), tool('source', 'code', say.toolSource),
  '<i class="sep" aria-hidden="true"></i>', tool('focus', 'lamp-desk', say.toolFocus), tool('roll', 'signature', say.toolRoll)].join('')}</div>
<div class="papers" hidden style="left:auto;right:128px;top:40px;bottom:auto;transform-origin:top right">${['light', 'dark', 'kami'].map((name, i) => `<button type="button" data-paper="${name}"><i data-paper="${name}"></i>${say['paper' + [1, 3, 2][i]]}</button>`).join('')}</div>
<div class="count" data-words="${say.words}" aria-hidden="true"></div>
</div></div></section>
<section class="part"><h2>${say.factsTitle}</h2><dl class="facts">${say.facts.map(([head, text]) => `<div><dt>${head}</dt><dd>${text}</dd></div>`).join('')}</dl></section>
<section class="part" id="images"><div><h2>${say.imagesTitle}</h2><p class="quiet">${say.imagesLead}</p></div>
<div><dl class="facts">${say.imageModes.map(([head, text]) => `<div><dt>${head}</dt><dd>${inline(text)}</dd></div>`).join('')}</dl>
${guides(say)}
<p class="fine">${inline(say.imagesNote)}</p></div></section>
<section class="part" id="download"><div><h2>${say.downloadTitle}</h2><p class="quiet">${say.version} ${version}</p></div>
<div><ul class="files">${downloads.map(([kind, name]) => `<li${kind === lastMac ? ' class="told"' : ''}><a href="${away(name) ? `${REPO}/releases/download/v${version}` : '/download'}/${name}" data-file="${kind}"${gets[kind] ? ` data-get="${gets[kind]}"` : ''}>${icon('download')}${say[kind]}<span>${size(name)}</span></a>${kind === lastMac ? quarantine(say) : ''}</li>`).join('')}</ul>
<p class="fine">${say.macNote} ${inline(say.sumsNote)}</p></div></section>
<section class="part changes" id="changes"><h2>${say.changes}</h2><div>
${versions.map((one, i) => `<details${i ? '' : ' open'}><summary>${one}</summary>${list(notesOf(one, suffixes))}</details>`).join('\n')}
</div></section>
</main>
<footer><a href="${REPO}">GitHub</a><a href="${REPO}/releases">${say.older}</a><a href="${REPO}/issues">${say.issues}</a><a href="${REPO}/blob/master/LICENSE">${say.license}</a></footer>
</body>
</html>
`] }

const pages = languages.map(page)
rmSync(root, { recursive: true, force: true }); mkdirSync(resolve(root, 'images'), { recursive: true })
for (const [path, html] of pages) { mkdirSync(resolve(root, path), { recursive: true }); writeFileSync(resolve(root, path, 'index.html'), html) }
for (const file of used) cpSync(`docs/${file}`, resolve(root, 'images', file))
for (const name of readdirSync('site/icons')) cpSync(`site/icons/${name}`, resolve(root, name))
for (const [id] of languages) { const card = readFileSync(`site/cards/${id}.png`)
  if (card.readUInt32BE(16) !== 1200 || card.readUInt32BE(20) !== 630) throw Error(`site/cards/${id}.png is not 1200 by 630`) }
cpSync('site/cards', resolve(root, 'cards'), { recursive: true })
const alternates = [...languages.map(([, path, lang]) => [lang, path]), ['x-default', '']].map(([lang, path]) =>
  `<xhtml:link rel="alternate" hreflang="${lang}" href="${SITE}/${path}"/>`).join('')
writeFileSync(resolve(root, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${languages.map(([, path]) => `<url><loc>${SITE}/${path}</loc>${alternates}</url>`).join('\n')}
</urlset>
`)
writeFileSync(resolve(root, 'robots.txt'), `User-agent: *\nDisallow: /download/\n\nSitemap: ${SITE}/sitemap.xml\n`)
for (const name of ['site.js', 'marks.js', 'system.js', 'language.js', '_headers', '404.html']) cpSync(`site/${name}`, resolve(root, name))
const sheet = readFileSync('site/site.css', 'utf8'), slot = '/* papers */'; if (!sheet.includes(slot)) throw Error('site/site.css has no place for the papers')
writeFileSync(resolve(root, 'site.css'), sheet.replace(slot, papers))
writeFileSync(resolve(root, 'latest-version.txt'), version + '\n')
if (files.length) { mkdirSync(resolve(root, 'download'))
  for (const name of kept) cpSync(resolve(folder, name), resolve(root, 'download', name))
  // The archives a person takes by hand. Those of the release's own page list its manifest, which is not this one.
  writeFileSync(resolve(root, 'download/SHA256SUMS.txt'), downloads.filter(([, name]) => files.includes(name))
    .map(([, name]) => `${hash(name)}  ${name}\n`).join('')) }
console.log(`Site of TypeDown ${version}: ${pages.length} pages, ${kept.length} files to download, in ${root}`)
