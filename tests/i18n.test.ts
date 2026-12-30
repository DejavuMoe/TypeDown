import { readdir, readFile } from 'fs/promises'
import { resolve } from 'path'
import { describe, expect, test } from 'nsh/test'
import { commands, configure, exportPreferencesJson, friendlyError, loadPreferences, menuGroups,
  parsePreferencesJson, prefs, slashBlocks } from '../src/commands'
import { EXTERNAL_PRESETS } from '../src/external'
import { BANNED_BITMAP_FACE_RE, canvasFontList, cjkSansFor, cjkSerifCandidatesFor, cleanFont, fontFor,
  fontPlaceholder, fontPresets, fontSubtitle, monoStackFor, normalizeFontChoice, presetOf, sansStackFor,
  serifStackFor, systemStackFor, type DesktopOs, type FontKind } from '../src/fonts'
import { LANGUAGE_AUTONYMS, LOCALES, PATTERNS, hasTranslation, matchLocaleTag, normalizeLanguagePreference,
  resolveLocale, resolveSystemLocale, translateFor, type Locale } from '../src/i18n'
import { templateMono, templateSans, templateSerif } from '../src/pages'
import { alertKinds, alertMeta, socialPaletteIds, socialPalettes, templateIds, templates } from '../src/themes'
import { UPLOAD_HTTP_PRESETS } from '../src/upload'

type ExtractedCall = { file: string; line: number; fn: string; zh?: string; en?: string; rawZh: string; rawEn: string }

// Lexical scanner over TypeScript / TSX source files that extracts every t(...), say(...), fail(...),
// expect(tok, zh, en), and row(id, zh, en) call site without confusing JSX </Tag> with regex literals.
function scanI18nCalls(src: string, relFile: string): ExtractedCall[] {
  const n = src.length
  const lineAt = (idx: number) => {
    let ln = 1
    for (let k = 0; k < idx; k++) if (src.charCodeAt(k) === 10) ln++
    return ln
  }
  const tokens: { type: 'id' | 'str' | 'tpl' | 'punc'; val: string; pos: number; raw?: string }[] = []

  const isRegexContext = () => {
    if (!tokens.length) return true
    const prev = tokens[tokens.length - 1]
    if (prev.type === 'punc') {
      return ['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';'].includes(prev.val)
    }
    if (prev.type === 'id') {
      return ['return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'of'].includes(prev.val)
    }
    return false
  }

  let i = 0
  const scanRange = (stopBrace: boolean) => {
    while (i < n) {
      const c = src[i]
      if (stopBrace && c === '}') { i++; return }
      if (/\s/.test(c)) { i++; continue }
      if (c === '/' && src[i + 1] === '/') {
        i += 2; while (i < n && src[i] !== '\n') i++; continue
      }
      if (c === '/' && src[i + 1] === '*') {
        i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue
      }
      if (c === '\'' || c === '"') {
        const q = c, start = i++; let val = ''
        while (i < n && src[i] !== q) {
          if (src[i] === '\\') {
            const nx = src[i + 1]; i += 2
            val += nx === 'n' ? '\n' : nx === 'r' ? '\r' : nx === 't' ? '\t' : nx === '0' ? '\0' : nx
          } else val += src[i++]
        }
        i++
        tokens.push({ type: 'str', val, pos: start, raw: src.slice(start, i) })
        continue
      }
      if (c === '`') {
        const start = i++; let val = '', dynamic = false
        while (i < n && src[i] !== '`') {
          if (src[i] === '\\') {
            const nx = src[i + 1]; i += 2
            val += nx === 'n' ? '\n' : nx === 'r' ? '\r' : nx === 't' ? '\t' : nx
          } else if (src[i] === '$' && src[i + 1] === '{') {
            dynamic = true
            tokens.push({ type: 'tpl', val: '', pos: start })
            i += 2
            scanRange(true)
          } else val += src[i++]
        }
        const end = ++i
        if (!dynamic) tokens.push({ type: 'str', val, pos: start, raw: src.slice(start, end) })
        else tokens.push({ type: 'punc', val: '`', pos: end - 1 })
        continue
      }
      if (c === '/' && src[i + 1] !== '=' && isRegexContext()) {
        i++; let inClass = false
        while (i < n) {
          if (src[i] === '\\') { i += 2; continue }
          if (src[i] === '[') inClass = true
          else if (src[i] === ']') inClass = false
          else if (src[i] === '/' && !inClass) { i++; break }
          else if (src[i] === '\n') break
          i++
        }
        while (i < n && /[a-z]/i.test(src[i])) i++
        tokens.push({ type: 'id', val: '__REGEX__', pos: i })
        continue
      }
      if (/[A-Za-z_$]/.test(c)) {
        const start = i++
        while (i < n && /[A-Za-z0-9_$]/.test(src[i])) i++
        tokens.push({ type: 'id', val: src.slice(start, i), pos: start })
        continue
      }
      if (/[0-9]/.test(c)) {
        const start = i++
        while (i < n && /[0-9a-fA-FxXoObB._eE]/.test(src[i])) i++
        tokens.push({ type: 'id', val: src.slice(start, i), pos: start })
        continue
      }
      tokens.push({ type: 'punc', val: c, pos: i++ })
    }
  }
  scanRange(false)

  const evalStaticStr = (toks: typeof tokens): string | undefined => {
    if (!toks.length) return undefined
    let out = '', expectPlus = false
    for (const tk of toks) {
      if (!expectPlus) {
        if (tk.type !== 'str') return undefined
        out += tk.val; expectPlus = true
      } else {
        if (tk.type !== 'punc' || tk.val !== '+') return undefined
        expectPlus = false
      }
    }
    return expectPlus ? out : undefined
  }

  const out: ExtractedCall[] = []
  const targets = new Set(['t', 'say', 'fail', 'expect', 'row'])
  for (let idx = 0; idx < tokens.length - 3; idx++) {
    const tk = tokens[idx]
    if (tk.type !== 'id' || !targets.has(tk.val)) continue
    if (tk.val === 'fail' && relFile === 'src/disk.ts') continue
    const prev = idx > 0 ? tokens[idx - 1] : null
    if (prev?.type === 'punc' && prev.val === '.') continue
    if (prev?.type === 'id' && (prev.val === 'function' || prev.val === 'const' || prev.val === 'let')) continue
    if (tokens[idx + 1]?.type !== 'punc' || tokens[idx + 1].val !== '(') continue
    let depth = 1, cur = idx + 2, argStart = cur
    const args: (typeof tokens)[] = []
    while (cur < tokens.length && depth > 0) {
      const tcur = tokens[cur]
      if (tcur.type === 'punc') {
        if (tcur.val === '(' || tcur.val === '[' || tcur.val === '{') depth++
        else if (tcur.val === ')' || tcur.val === ']' || tcur.val === '}') {
          depth--
          if (depth === 0) { args.push(tokens.slice(argStart, cur)); break }
        } else if (tcur.val === ',' && depth === 1) {
          args.push(tokens.slice(argStart, cur)); argStart = cur + 1
        }
      }
      cur++
    }
    let zhArg: typeof tokens | undefined, enArg: typeof tokens | undefined
    if (tk.val === 't' || tk.val === 'say' || tk.val === 'fail') {
      if (args.length !== 2) continue
      if (args[0].some(x => x.type === 'punc' && x.val === ':')) continue
      zhArg = args[0]; enArg = args[1]
    } else if ((tk.val === 'expect' || tk.val === 'row') && args.length === 3) {
      if (args[1].some(x => x.type === 'punc' && x.val === ':')) continue
      zhArg = args[1]; enArg = args[2]
    } else continue
    const rawZh = src.slice(zhArg[0].pos, zhArg.at(-1)!.pos + ((zhArg.at(-1)!.raw?.length ?? zhArg.at(-1)!.val.length) || 1))
    const rawEn = src.slice(enArg[0].pos, enArg.at(-1)!.pos + ((enArg.at(-1)!.raw?.length ?? enArg.at(-1)!.val.length) || 1))
    out.push({ file: relFile, line: lineAt(tk.pos), fn: tk.val, zh: evalStaticStr(zhArg), en: evalStaticStr(enArg), rawZh, rawEn })
  }
  return out
}

describe('#164 five-locale i18n coverage & BCP 47 resolution', () => {
  test('every static t/say/fail/expect/row call site and UI data table across src/ has 100% 5-locale coverage', async () => {
    const srcRoot = resolve('src')
    const files = (await readdir(srcRoot))
      .filter(name => /\.(ts|tsx)$/.test(name) && name !== 'i18n.ts')
      .sort()
    expect(files.length).toBeGreaterThan(20)

    const missing: string[] = []
    let staticChecked = 0
    const checkPair = (zh: string, en: string, origin: string) => {
      staticChecked++
      if (!hasTranslation(zh, en)) {
        missing.push(`${origin}: (${JSON.stringify(zh)}, ${JSON.stringify(en)})`)
        return
      }
      expect(translateFor('zh-Hans', zh, en)).toBe(zh)
      expect(translateFor('en', zh, en)).toBe(en)
      for (const loc of LOCALES) {
        const val = translateFor(loc, zh, en)
        expect(typeof val === 'string' && val.length > 0).toBe(true)
      }
    }

    for (const name of files) {
      const content = await readFile(resolve(srcRoot, name), 'utf8')
      const calls = scanI18nCalls(content, `src/${name}`)
      for (const call of calls) {
        if (call.zh !== undefined && call.en !== undefined) {
          checkPair(call.zh, call.en, `${call.file}:${call.line}`)
        } else if (call.zh === '回车键') {
          checkPair('回车键', 'Return Key', `${call.file}:${call.line}`)
          checkPair('回车键', 'Enter Key', `${call.file}:${call.line}`)
        }
      }
    }

    // Command table, menu groups, slash blocks, presets, templates, palettes, alerts, and friendlyError codes.
    for (const row of commands) checkPair(row[2], row[3], `commands:${row[1]}`)
    for (const b of slashBlocks) checkPair(b.zh, b.en, `slashBlocks:${b.id}`)
    for (const p of EXTERNAL_PRESETS) checkPair(p.nameZh, p.nameEn, `EXTERNAL_PRESETS:${p.id}`)
    for (const p of UPLOAD_HTTP_PRESETS) {
      checkPair(p.nameZh, p.nameEn, `UPLOAD_HTTP_PRESETS:${p.id}:name`)
      checkPair(p.noteZh, p.noteEn, `UPLOAD_HTTP_PRESETS:${p.id}:note`)
    }
    for (const k of alertKinds) checkPair(alertMeta[k].zh, alertMeta[k].en, `alertMeta:${k}`)
    for (const id of socialPaletteIds) checkPair(socialPalettes[id].zh, socialPalettes[id].en, `socialPalettes:${id}`)
    for (const id of templateIds) {
      checkPair(templates[id].zh, templates[id].en, `templates:${id}:name`)
      checkPair(templates[id].aboutZh, templates[id].aboutEn, `templates:${id}:about`)
    }
    for (const kind of ['ui', 'body', 'mono'] as FontKind[]) {
      for (const p of fontPresets[kind]) checkPair(p.zh, p.en, `fontPresets:${kind}:${p.id}`)
    }
    for (let lv = 1; lv <= 6; lv++) {
      const names = ['一', '二', '三', '四', '五', '六']
      checkPair(`只显示到${names[lv - 1]}级标题`, `Show to Heading ${lv}`, `outline:level-${lv}`)
    }

    expect(missing).toEqual([])
    expect(staticChecked).toBeGreaterThan(600)

    // Verify friendlyError and menuGroups produce localized non-empty strings in every locale.
    const errorCodes = ['ERR_NAME', 'ERR_CONFLICT', 'ERR_OUT_OF_RANGE', 'ERR_TOO_MUCH', 'ERR_BINARY', 'ERR_UNSAVED',
      'ESTALE', 'ENOENT', 'EACCES', 'EBUSY', 'EEXIST', 'EXDEV', 'EISDIR', 'ENOTEMPTY', 'ENOSPC', 'ENAMETOOLONG',
      'EINVAL', 'EIO', 'ETIMEDOUT', 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM', 'EPROTO']
    const outputsByLocale = new Map<Locale, string[]>()
    for (const loc of LOCALES) {
      configure({ language: loc }, false)
      expect(menuGroups().map(g => g.label).every(Boolean)).toBe(true)
      outputsByLocale.set(loc, errorCodes.map(code => friendlyError(Object.assign(Error('os fail'), { code }))))
    }
    expect(outputsByLocale.get('zh-Hant')).not.toEqual(outputsByLocale.get('zh-Hans'))
    expect(outputsByLocale.get('ja')).not.toEqual(outputsByLocale.get('en'))
    expect(outputsByLocale.get('ko')).not.toEqual(outputsByLocale.get('en'))
    configure({ language: 'system' }, false)
  })

  test('every parameterized pattern translates dynamic messages across zh-Hans, zh-Hant, en, ja and ko', () => {
    const samples: [string, string, Record<'zh-Hant' | 'ja' | 'ko', string>][] = [
      ['（EPROTO）', ' (EPROTO)', { 'zh-Hant': '（EPROTO）', ja: '（EPROTO）', ko: ' (EPROTO)' }],
      ['第 12 行：構文エラー', 'Line 12: 構文エラー', { 'zh-Hant': '第 12 行：構文エラー', ja: '12 行目：構文エラー', ko: '12행: 構文エラー' }],
      ['正在导出 PDF…', 'Exporting PDF…', { 'zh-Hant': '正在匯出 PDF…', ja: 'PDF を書き出しています…', ko: 'PDF 내보내는 중…' }],
      ['正在渲染社媒卡片（2 / 5 张）…', 'Rendering social cards (2 / 5)…', {
        'zh-Hant': '正在算繪社群卡片（2 / 5 張）…', ja: 'SNS カードを描画しています（2 / 5 枚）…', ko: '소셜 카드 렌더링 중 (2 / 5장)…' }],
      ['仅导出前 40 张卡片', 'first 40 cards only', {
        'zh-Hant': '僅匯出前 40 張卡片', ja: '先頭の 40 枚のみ書き出し', ko: '처음 40장의 카드만 내보냄' }],
      ['仅导出前 40 张卡片', 'First 40 cards only', {
        'zh-Hant': '僅匯出前 40 張卡片', ja: '先頭の 40 枚のみ書き出し', ko: '처음 40장의 카드만 내보냄' }],
      ['3 张图表保留为源码', '3 diagrams kept as source', {
        'zh-Hant': '3 張圖表保留為原始碼', ja: '3 個の図をソースのまま保持', ko: '다이어그램 3개를 소스로 유지함' }],
      ['正在渲染 PDF（1 / 4 页）…', 'Rendering PDF (1 / 4)…', {
        'zh-Hant': '正在算繪 PDF（1 / 4 頁）…', ja: 'PDF を描画しています（1 / 4 ページ）…', ko: 'PDF 렌더링 중 (1 / 4페이지)…' }],
      ['正在组装 PDF（3 / 4 页）…', 'Building PDF (3 / 4)…', {
        'zh-Hant': '正在組裝 PDF（3 / 4 頁）…', ja: 'PDF を組み立てています（3 / 4 ページ）…', ko: 'PDF 생성 중 (3 / 4페이지)…' }],
      ['1 页', '1 page', { 'zh-Hant': '1 頁', ja: '1 ページ', ko: '1페이지' }],
      ['8 页', '8 pages', { 'zh-Hant': '8 頁', ja: '8 ページ', ko: '8페이지' }],
      ['仅导出前 60 页', 'first 60 pages only', {
        'zh-Hant': '僅匯出前 60 頁', ja: '先頭の 60 ページのみ書き出し', ko: '처음 60페이지만 내보냄' }],
      ['60 · 仅导出前 60 页', '60 · first 60 pages only', {
        'zh-Hant': '60 · 僅匯出前 60 頁', ja: '60 · 先頭の 60 ページのみ', ko: '60 · 처음 60페이지만 내보냄' }],
      ['2 张图片未能嵌入', '2 pictures not embedded', {
        'zh-Hant': '2 張圖片未能嵌入', ja: '2 枚の画像を埋め込めませんでした', ko: '이미지 2개를 포함하지 못함' }],
      ['已导出 3 张卡片（a-1.png … a-3.png）', 'Exported 3 cards (a-1.png … a-3.png)', {
        'zh-Hant': '已匯出 3 張卡片（a-1.png … a-3.png）', ja: '3 枚のカードを書き出しました（a-1.png … a-3.png）', ko: '카드 3장을 내보냈습니다 (a-1.png … a-3.png)' }],
      ['1 字', '1 word', { 'zh-Hant': '1 字', ja: '1 字', ko: '1자' }],
      ['1,280 字', '1,280 words', { 'zh-Hant': '1,280 字', ja: '1,280 字', ko: '1,280자' }],
      ['选中 1 字', '1 word selected', { 'zh-Hant': '選取 1 字', ja: '1 字を選択中', ko: '1자 선택됨' }],
      ['1,280자 · 4 分钟', '1,280자 · 4 min', { 'zh-Hant': '1,280자 · 4 分鐘', ja: '1,280자 · 4 分', ko: '1,280자 · 4분' }],
      ['1 个本地版本', '1 local version', { 'zh-Hant': '1 個本機版本', ja: 'ローカル履歴 1 件', ko: '로컬 버전 1개' }],
      ['5 个本地版本', '5 local versions', { 'zh-Hant': '5 個本機版本', ja: 'ローカル履歴 5 件', ko: '로컬 버전 5개' }],
      ['Pandoc 导出失败', 'Pandoc export failed', {
        'zh-Hant': 'Pandoc 匯出失敗', ja: 'Pandoc での書き出しに失敗しました', ko: 'Pandoc 내보내기에 실패했습니다' }],
      ['Pandoc 导出失败：exit 2', 'Pandoc export failed: exit 2', {
        'zh-Hant': 'Pandoc 匯出失敗：exit 2', ja: 'Pandoc での書き出しに失敗しました：exit 2', ko: 'Pandoc 내보내기 실패: exit 2' }],
      ['上传请求失败：网络错误', 'Upload request failed: network error', {
        'zh-Hant': '上傳請求失敗：網路錯誤', ja: 'アップロード要求に失敗しました：ネットワークエラー', ko: '업로드 요청 실패: 네트워크 오류' }],
      ['已复制 AI 上下文：1 个文件，约 420 tokens', 'Copied AI context: 1 file, ~420 tokens', {
        'zh-Hant': '已複製 AI 上下文：1 個檔案，約 420 tokens', ja: 'AI コンテキストをコピーしました：1 件のファイル、約 420 トークン', ko: 'AI 컨텍스트 복사됨: 파일 1개, 약 420 토큰' }],
      ['将「note.md」移到휴지통？', 'Move “note.md” to the 휴지통?', {
        'zh-Hant': '將「note.md」移到휴지통？', ja: '「note.md」を휴지통に入れますか？', ko: '“note.md” 항목을 휴지통(으)로 이동할까요?' }],
      ['当前系统缺少 HEIC 解码器', 'System HEIC decoder unavailable', {
        'zh-Hant': '目前系統缺少 HEIC 解碼器', ja: 'このシステムには HEIC デコーダーがありません', ko: '시스템에 HEIC 디코더가 없습니다' }],
      ['当前系统缺少 AVIF 解码器', 'System AVIF decoder unavailable', {
        'zh-Hant': '目前系統缺少 AVIF 解碼器', ja: 'このシステムには AVIF デコーダーがありません', ko: '시스템에 AVIF 디코더가 없습니다' }],
    ]
    expect(PATTERNS.length).toBeGreaterThanOrEqual(45)
    for (const [zh, en, expected] of samples) {
      expect(hasTranslation(zh, en)).toBe(true)
      expect(translateFor('zh-Hant', zh, en)).toBe(expected['zh-Hant'])
      expect(translateFor('ja', zh, en)).toBe(expected.ja)
      expect(translateFor('ko', zh, en)).toBe(expected.ko)
    }
  })

  test('matches system preferred languages via BCP 47 subtags and migrates legacy language: zh to zh-Hans', () => {
    expect(Object.values(LANGUAGE_AUTONYMS)).toEqual(['简体中文', '繁體中文', 'English', '日本語', '한국어'])
    for (const tag of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW', 'zh-Hant-HK', 'zh_TW.UTF-8']) {
      expect([tag, matchLocaleTag(tag)]).toEqual([tag, 'zh-Hant'])
    }
    for (const tag of ['zh', 'zh-CN', 'zh-SG', 'zh-Hans', 'zh-Hans-CN', 'zh-Hans-HK', 'zh_CN.UTF-8']) {
      expect([tag, matchLocaleTag(tag)]).toEqual([tag, 'zh-Hans'])
    }
    for (const tag of ['ja', 'ja-JP', 'ja_JP.UTF-8']) expect([tag, matchLocaleTag(tag)]).toEqual([tag, 'ja'])
    for (const tag of ['ko', 'ko-KR', 'ko_KR.UTF-8']) expect([tag, matchLocaleTag(tag)]).toEqual([tag, 'ko'])
    for (const tag of ['en', 'en-US', 'en-GB']) expect([tag, matchLocaleTag(tag)]).toEqual([tag, 'en'])
    expect(matchLocaleTag('fr-FR')).toBeUndefined()

    // Walks localeSettings().languages in order, falling back to fallbackTag and finally 'en'.
    expect(resolveSystemLocale(['fr-FR', 'de-DE', 'ko-KR', 'en-US'], 'en-US')).toBe('ko')
    expect(resolveSystemLocale(['es-ES', 'zh-HK', 'zh-CN'], 'en-US')).toBe('zh-Hant')
    expect(resolveSystemLocale(['pt-BR', 'ja-JP'], 'en-US')).toBe('ja')
    expect(resolveSystemLocale(['fr-FR', 'de-DE'], 'it-IT')).toBe('en')
    expect(resolveSystemLocale([], 'zh-TW')).toBe('zh-Hant')
    expect(resolveLocale('system', ['fr-FR', 'ko-KR'])).toBe('ko')
    expect(resolveLocale('zh', ['en-US'])).toBe('zh-Hans')
    expect(resolveLocale('ja', ['zh-CN'])).toBe('ja')

    // Legacy stored `language: 'zh'` migrates to `'zh-Hans'` across normalize, loadPreferences, configure, and backup import.
    expect([normalizeLanguagePreference('zh'), normalizeLanguagePreference('zh-Hans'),
      normalizeLanguagePreference('zh-Hant'), normalizeLanguagePreference('ja'),
      normalizeLanguagePreference('ko'), normalizeLanguagePreference('unknown')])
      .toEqual(['zh-Hans', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'system'])

    loadPreferences('{"language":"zh"}')
    expect(prefs().language).toBe('zh-Hans')
    expect(JSON.parse(exportPreferencesJson()).preferences.language).toBe('zh-Hans')
    const imported = parsePreferencesJson(JSON.stringify({ app: 'TypeDown', schema: 1, preferences: { language: 'zh' } }))
    expect(imported.language).toBe('zh-Hans')
    configure({ language: 'system' }, false)
  })
})

describe('#165 OS- and locale-aware built-in font presets across 5 locales × 3 desktop platforms', () => {
  const platforms: DesktopOs[] = ['macos', 'windows', 'linux']
  const bitmapOrGeorgia = /simsun|nsimsun|songti|stsong|宋体|新宋体|pmingliu|mingliu|细明体|新细明体|細明體|新細明體|batang|dotum|gulim|ms mincho|ms pmincho|ms gothic|ms pgothic|georgia/i

  test('all 5 locales × 3 desktop OSes prioritize platform built-in native fonts with zero bitmap Song/Ming or Georgia faces', () => {
    for (const os of platforms) {
      for (const loc of LOCALES) {
        const stacks = [
          sansStackFor(os, loc),
          serifStackFor(os, loc),
          monoStackFor(os, loc),
          systemStackFor('ui', os, loc),
          systemStackFor('body', os, loc),
          systemStackFor('mono', os, loc),
          fontFor('ui', { uiFont: '' }, os, loc),
          fontFor('body', { bodyFont: 'serif' }, os, loc),
          fontFor('body', { bodyFont: 'system' }, os, loc),
          fontFor('mono', { monoFont: '' }, os, loc),
          fontFor('mono', { monoFont: 'system' }, os, loc),
          canvasFontList(sansStackFor(os, loc), os, false, true, loc),
          canvasFontList(systemStackFor('ui', os, loc), os, false, true, loc),
          canvasFontList(systemStackFor('mono', os, loc), os, true, false, loc),
          templateSans(os, loc),
          templateSerif(os, loc),
          templateMono(os, loc),
        ]
        for (const stack of stacks) {
          expect([os, loc, stack, bitmapOrGeorgia.test(stack)]).toEqual([os, loc, stack, false])
          const parts = stack.split(',').map(p => p.trim())
          expect(parts.every(p => !BANNED_BITMAP_FACE_RE.test(p))).toBe(true)
        }

        // Verify platform built-in priority and zero Simplified Chinese glyph hijacking in zh-Hant / ja / ko.
        const sans = sansStackFor(os, loc), serif = serifStackFor(os, loc), mono = monoStackFor(os, loc)
        const subSans = fontSubtitle('body', 'default', os, loc)
        const subSerif = fontSubtitle('body', 'serif', os, loc)
        const subMono = fontSubtitle('mono', 'default', os, loc)

        if (os === 'macos') {
          expect(sans.startsWith('-apple-system, BlinkMacSystemFont, "SF Pro"')).toBe(true)
          expect(mono.startsWith('"SF Mono", Menlo')).toBe(true)
          expect(/Segoe UI|YaHei|JhengHei|Malgun|Cascadia|Noto Sans CJK/.test(subSans + subMono)).toBe(false)
          if (loc === 'zh-Hans') expect(sans).toContain('"PingFang SC"')
          if (loc === 'zh-Hant') { expect(sans).toContain('"PingFang TC"'); expect(sans).not.toContain('"PingFang SC"') }
          if (loc === 'ja') {
            expect(sans).toContain('"Hiragino Sans"'); expect(sans).not.toContain('"PingFang SC"')
            expect(serif.startsWith('"Hiragino Mincho ProN"')).toBe(true); expect(subSerif).toContain('Hiragino Mincho ProN')
          }
          if (loc === 'ko') {
            expect(sans).toContain('"Apple SD Gothic Neo"'); expect(sans).not.toContain('"PingFang SC"')
            expect(serif.startsWith('AppleMyungjo')).toBe(true); expect(subSerif).toContain('AppleMyungjo')
          }
        } else if (os === 'windows') {
          expect(sans.startsWith('"Segoe UI"')).toBe(true)
          expect(mono.startsWith('"Cascadia Mono", Consolas')).toBe(true)
          expect(/SF Pro|PingFang|Hiragino|Apple SD|AppleMyungjo|SF Mono/.test(subSans + subMono)).toBe(false)
          if (loc === 'zh-Hans') expect(sans).toContain('"Microsoft YaHei UI"')
          if (loc === 'zh-Hant') { expect(sans).toContain('"Microsoft JhengHei UI"'); expect(sans).not.toContain('"Microsoft YaHei UI"') }
          if (loc === 'ja') {
            expect(sans).toContain('"Yu Gothic UI"'); expect(sans).not.toContain('"Microsoft YaHei UI"')
            expect(serif.startsWith('"Yu Mincho"')).toBe(true); expect(subSerif).toContain('Yu Mincho')
          }
          if (loc === 'ko') {
            expect(sans).toContain('"Malgun Gothic"'); expect(sans).not.toContain('"Microsoft YaHei UI"')
          }
        } else {
          expect(sans.startsWith('"Noto Sans"')).toBe(true)
          expect(mono.startsWith('"Noto Sans Mono", "DejaVu Sans Mono"')).toBe(true)
          expect(/SF Pro|Segoe UI|PingFang|YaHei|Malgun|Cascadia/.test(subSans + subMono)).toBe(false)
          if (loc === 'zh-Hans') { expect(sans).toContain('"Noto Sans CJK SC"'); expect(serif).toContain('"Noto Serif CJK SC"') }
          if (loc === 'zh-Hant') { expect(sans).toContain('"Noto Sans CJK TC"'); expect(sans).not.toContain('"Noto Sans CJK SC"') }
          if (loc === 'ja') { expect(sans).toContain('"Noto Sans CJK JP"'); expect(sans).not.toContain('"Noto Sans CJK SC"') }
          if (loc === 'ko') { expect(sans).toContain('"Noto Sans CJK KR"'); expect(sans).not.toContain('"Noto Sans CJK SC"') }
        }

        expect(cjkSansFor(os, loc).length).toBeGreaterThan(0)
        expect(cjkSerifCandidatesFor(os, loc).length).toBeGreaterThan(0)
        expect(fontPlaceholder('body', os, loc).length).toBeGreaterThan(5)
      }
    }
  })

  test('migrates legacy saved font strings seamlessly and blocks all legacy bitmap CJK faces in cleanFont', () => {
    const oldSerifV2 = '"Source Han Serif SC", "Noto Serif CJK SC", "Noto Serif SC", "Source Serif 4", Cambria, "Iowan Old Style", "Palatino Linotype", "PingFang SC", "Microsoft YaHei UI", serif'
    const oldSerifV1 = 'Georgia, "Noto Serif CJK SC", "Source Han Serif SC", "Noto Serif SC", serif'
    const oldBody = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "MiSans", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif'
    const oldMono = '"JetBrains Mono", "Cascadia Mono", "SF Mono", Menlo, Consolas, "PingFang SC", "Microsoft YaHei UI", monospace'

    expect([normalizeFontChoice('ui', oldSerifV2), normalizeFontChoice('body', oldSerifV1)]).toEqual(['serif', 'serif'])
    expect([normalizeFontChoice('ui', 'system-ui, sans-serif'), normalizeFontChoice('mono', 'ui-monospace, monospace')])
      .toEqual(['system', 'system'])
    expect([normalizeFontChoice('body', oldBody), normalizeFontChoice('body', 'sans'), normalizeFontChoice('mono', oldMono)])
      .toEqual(['', '', ''])
    expect([presetOf('body', oldSerifV2), presetOf('ui', 'system-ui, sans-serif'), presetOf('mono', 'ui-monospace, monospace'),
      presetOf('body', 'Lora, serif')]).toEqual(['serif', 'system', 'system', 'custom'])

    loadPreferences(JSON.stringify({
      language: 'zh',
      uiFont: oldSerifV2,
      bodyFont: 'system-ui, sans-serif',
      monoFont: 'ui-monospace, monospace',
    }))
    expect([prefs().language, prefs().uiFont, prefs().bodyFont, prefs().monoFont])
      .toEqual(['zh-Hans', 'serif', 'system', 'system'])
    configure({ language: 'system', uiFont: '', bodyFont: '', monoFont: '' }, false)

    for (const bad of ['SimSun', 'NSimSun', 'Songti SC', 'Songti TC', 'STSong', '宋体', '新宋体',
      'PMingLiU', 'MingLiU', '新細明體', '細明體', 'Batang', 'BatangChe', 'Dotum', 'Gulim', 'MS Mincho', 'MS Gothic']) {
      expect([bad, cleanFont(bad)]).toEqual([bad, ''])
    }
  })
})
