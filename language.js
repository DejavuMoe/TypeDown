// The language of the reader's browser, English for any other. It is asked at the front door only: a link to a page
// in some language opens that page, and a language picked by hand is kept.
{ const languageOf = tag => { const t = tag.toLowerCase()
    return /^zh\b.*(hant|tw|hk|mo)/.test(t) ? 'zh-hant' : /^zh\b/.test(t) ? 'zh-hans' :
      /^ja\b/.test(t) ? 'ja' : /^ko\b/.test(t) ? 'ko' : /^en\b/.test(t) ? 'en' : '' }
  let kept = null; try { kept = localStorage.getItem('language') } catch { /* Storage is closed: the browser says. */ }
  if (location.pathname === '/') { const wanted = kept ?? navigator.languages.map(languageOf).find(Boolean) ?? 'en'
    if (['zh-hans', 'zh-hant', 'ja', 'ko'].includes(wanted)) location.replace(`/${wanted}/${location.hash}`) }
  document.documentElement.classList.add('js')
  // The paper of the system, before anything is drawn.
  if (matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.dataset.paper = 'dark' }
