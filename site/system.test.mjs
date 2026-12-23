import assert from 'node:assert/strict'
import test from 'node:test'
import { systemOf } from './system.js'
const chrome = '(KHTML, like Gecko) Chrome/148.0.0.0', web = 'AppleWebKit/537.36'
const cases = [
  ['Chrome, Windows', 'windows', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${web} ${chrome} Safari/537.36`],
  ['Edge, Windows with a touch screen', 'windows', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${web} ${chrome} Safari/537.36 Edg/148.0.0.0`, 10],
  ['Edge, Windows on Arm', 'windows', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${web} ${chrome} Safari/537.36 Edg/148.0.0.0`, 10, { architecture: 'arm' }],
  ['Firefox, Windows', 'windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:148.0) Gecko/20100101 Firefox/148.0'],
  ['Safari, Mac', 'macos', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'],
  ['Firefox, Mac', 'macos', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:148.0) Gecko/20100101 Firefox/148.0'],
  ['Chrome, Apple silicon', 'macos', `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${web} ${chrome} Safari/537.36`, 0, { architecture: 'arm' }],
  ['Chrome, Intel Mac', 'intel', `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${web} ${chrome} Safari/537.36`, 0, { architecture: 'x86' }],
  ['Chrome, Linux', 'linux', `Mozilla/5.0 (X11; Linux x86_64) ${web} ${chrome} Safari/537.36`],
  ['Firefox, Ubuntu', 'linux', 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:148.0) Gecko/20100101 Firefox/148.0'],
  ['Chrome, Linux on Arm', '', `Mozilla/5.0 (X11; Linux x86_64) ${web} ${chrome} Safari/537.36`, 0, { architecture: 'arm' }],
  ['Firefox, Linux on Arm', '', 'Mozilla/5.0 (X11; Linux aarch64; rv:148.0) Gecko/20100101 Firefox/148.0'],
  ['Safari, iPhone', '', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', 5],
  ['Safari, iPad that asks for desktop pages', '', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', 5],
  ['Chrome, Android phone', '', `Mozilla/5.0 (Linux; Android 10; K) ${web} ${chrome} Mobile Safari/537.36`, 5],
  ['Chrome, Android tablet', '', `Mozilla/5.0 (Linux; Android 10; K) ${web} ${chrome} Safari/537.36`, 5],
  ['Chrome, Android asking for desktop pages', '', `Mozilla/5.0 (X11; Linux x86_64) ${web} ${chrome} Safari/537.36`, 5, { mobile: true, architecture: '' }],
  ['Chromebook', '', `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${web} ${chrome} Safari/537.36`],
  ['Samsung television', '', `Mozilla/5.0 (SMART-TV; LINUX; Tizen 8.0) ${web} ${chrome} TV Safari/537.36`],
  ['FreeBSD', '', 'Mozilla/5.0 (X11; FreeBSD amd64; rv:148.0) Gecko/20100101 Firefox/148.0'],
  ['nothing', '', '']]
for (const [name, system, agent, touch, hints] of cases) test(name, () => assert.equal(systemOf(agent, touch, hints), system))
