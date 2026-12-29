import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { PROCESS_EXECUTE, buildWindowsZip, extractZip, patchWindowsIssContent, stripPortableAppJson, stripWindowsAppJson } from '../scripts/nsh.mjs'

const SAMPLE_APP_JSON = JSON.stringify({
  name: 'TypeDown',
  id: 'com.packr2.typedown',
  version: '0.2.8',
  singleInstance: true,
  fileTypes: [
    { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd'], mimeTypes: ['text/markdown', 'text/x-markdown'], role: 'editor' },
    { name: 'Folder', mimeTypes: ['inode/directory'], contentTypes: ['public.folder'] },
  ],
})

const SAMPLE_ISS = `; Made by \`nsh package --target windows\`; compile with Inno Setup 6 (ISCC.exe).\r
[Setup]\r
AppId=com.packr2.typedown\r
AppName=TypeDown\r
\r
[Tasks]\r
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked\r
\r
[Files]\r
Source: "TypeDown\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs\r
\r
[Icons]\r
Name: "{autoprograms}\\TypeDown"; Filename: "{app}\\TypeDown.exe"; AppUserModelID: "com.packr2.typedown"\r
\r
[Code]\r
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);\r
var\r
  Command, Exe: String;\r
begin\r
  if CurUninstallStep <> usUninstall then\r
    Exit;\r
  RegDeleteKeyIncludingSubkeys(HKEY_CURRENT_USER, 'Software\\Classes\\AppUserModelId\\com.packr2.typedown');\r
  if not RegQueryStringValue(HKEY_CURRENT_USER, 'Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'com.packr2.typedown', Command) then\r
    Exit;\r
  Exe := ExpandConstant('{app}') + '\\TypeDown.exe';\r
  if (CompareText(NshProgram(Command), Exe) = 0)\r
    or (CompareText(NshProgram(NshExpand(Command)), Exe) = 0) then\r
    RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'com.packr2.typedown');\r
end;\r
`

test('Linux AppImage AppRun desktop entry registers Markdown only (no inode/directory)', () => {
  const appRun = readFileSync(resolve('scripts/AppRun'), 'utf8')
  assert.ok(appRun.includes('MimeType=text/markdown;text/x-markdown;'))
  assert.ok(!appRun.includes('inode/directory'))
})

test('verifyPackage PROCESS_EXECUTE matches nsh.json allowlist, excludes picgo/piclist, and network.http allows only GET/POST/PUT', () => {
  const nshJson = JSON.parse(readFileSync(resolve('nsh.json'), 'utf8'))
  assert.deepEqual(nshJson.capabilities.process.execute, PROCESS_EXECUTE)
  assert.deepEqual(nshJson.capabilities.network.http, [{ host: '*', methods: ['GET', 'POST', 'PUT'], schemes: ['http', 'https'] }])
  assert.ok(!nshJson.capabilities.network.http[0].methods.includes('DELETE'))
  assert.ok(!nshJson.capabilities.network.http[0].methods.includes('PATCH'))
  assert.ok(PROCESS_EXECUTE.includes('pail'))
  assert.ok(PROCESS_EXECUTE.includes('/opt/homebrew/bin/pail'))
  assert.ok(PROCESS_EXECUTE.includes('/usr/local/bin/pail'))
  for (const removed of ['picgo', '/opt/homebrew/bin/picgo', '/usr/local/bin/picgo',
    'piclist', '/opt/homebrew/bin/piclist', '/usr/local/bin/piclist']) {
    assert.ok(!PROCESS_EXECUTE.includes(removed), `${removed} must not remain in PROCESS_EXECUTE`)
  }
  assert.deepEqual(nshJson.dependencies?.['typedown-secrets'], {
    path: 'ext/typedown-secrets',
    targets: ['windows', 'macos'],
  })
})

test('stripPortableAppJson removes fileTypes while preserving app identity and singleInstance', () => {
  const stripped = JSON.parse(stripPortableAppJson(SAMPLE_APP_JSON))
  assert.equal('fileTypes' in stripped, false)
  assert.deepEqual(stripped, {
    name: 'TypeDown',
    id: 'com.packr2.typedown',
    version: '0.2.8',
    singleInstance: true,
  })
})

test('patchWindowsIssContent adds default-checked tasks, [Registry] entries, legacy cleanup, and guarded uninstall cleanup', () => {
  const patched = patchWindowsIssContent(SAMPLE_ISS)
  // Idempotent on second call.
  assert.equal(patchWindowsIssContent(patched), patched)

  // Both tasks are present and default-checked (no `Flags: unchecked`), and Explorer refreshes associations immediately.
  assert.ok(patched.includes('[Setup]\r\nChangesAssociations=yes\r\n'))
  assert.match(patched, /Name: "assocmd"; Description: "Associate Markdown files \(\.md, \.markdown, \.mdown, \.mkd\)"; GroupDescription: "File associations:"\r\n/)
  assert.match(patched, /Name: "folderctx"; Description: "Add ""Open with TypeDown"" to folder context menu"; GroupDescription: "File associations:"\r\n/)
  assert.ok(!patched.includes('Name: "assocmd"; Flags: unchecked'))
  assert.ok(!patched.includes('Name: "folderctx"; Flags: unchecked'))

  // Inno Setup [Registry] section manages Markdown ProgID/OpenWithProgids and Directory\shell\TypeDown ("%V")
  // gated on `assocmd` / `folderctx` with uninsdelete flags, so NSH's linking.rs never deletes them on auto-updates.
  assert.ok(patched.includes('[Registry]'))
  assert.ok(patched.includes('Subkey: "Software\\Classes\\com.packr2.typedown.0\\shell\\open\\command"; ValueType: string; ValueName: ""; ValueData: """{app}\\TypeDown.exe"" ""%1"""; Flags: uninsdeletekey; Tasks: assocmd'))
  assert.ok(patched.includes('Subkey: "Software\\Classes\\com.packr2.typedown.0\\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\\TypeDown.exe"",0"; Flags: uninsdeletekey; Tasks: assocmd'))
  for (const ext of ['.md', '.markdown', '.mdown', '.mkd']) {
    assert.ok(patched.includes(`Subkey: "Software\\Classes\\${ext}\\OpenWithProgids"; ValueType: string; ValueName: "com.packr2.typedown.0"; ValueData: ""; Flags: uninsdeletevalue; Tasks: assocmd`))
  }
  assert.ok(patched.includes('Subkey: "Software\\Classes\\Directory\\shell\\TypeDown"; ValueType: string; ValueName: ""; ValueData: "Open with TypeDown"; Flags: uninsdeletekey; Tasks: folderctx'))
  assert.ok(patched.includes('Subkey: "Software\\Classes\\Directory\\shell\\TypeDown"; ValueType: string; ValueName: "Icon"; ValueData: """{app}\\TypeDown.exe"",0"; Flags: uninsdeletevalue; Tasks: folderctx'))
  assert.ok(patched.includes('Subkey: "Software\\Classes\\Directory\\shell\\TypeDown\\command"; ValueType: string; ValueName: ""; ValueData: """{app}\\TypeDown.exe"" ""%V"""; Flags: uninsdeletekey; Tasks: folderctx'))

  // CurStepChanged cleans legacy Directory\shell\com.packr2.typedown unconditionally on upgrade and cleans unchecked tasks.
  assert.ok(patched.includes('procedure CurStepChanged(CurStep: TSetupStep);'))
  assert.ok(patched.includes("TypeDownCleanFolderKey('com.packr2.typedown', Exe);"))
  assert.ok(patched.includes("if not WizardIsTaskSelected('assocmd') then"))
  assert.ok(patched.includes("if not WizardIsTaskSelected('folderctx') then"))
  assert.ok(patched.includes("TypeDownCleanFolderKey('TypeDown', Exe);"))

  // Uninstall cleanup runs BEFORE the Run-key early Exit and cleans both new and legacy keys.
  const uninstallStart = patched.indexOf('procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);')
  const uninstallBody = patched.slice(uninstallStart)
  const clean0 = uninstallBody.indexOf("TypeDownCleanProgId('com.packr2.typedown.0', Exe);")
  const clean1 = uninstallBody.indexOf("TypeDownCleanProgId('com.packr2.typedown.1', Exe);")
  const cleanNewFolder = uninstallBody.indexOf("TypeDownCleanFolderKey('TypeDown', Exe);")
  const cleanLegacyFolder = uninstallBody.indexOf("TypeDownCleanFolderKey('com.packr2.typedown', Exe);")
  const runCheck = uninstallBody.indexOf('Software\\Microsoft\\Windows\\CurrentVersion\\Run')
  assert.ok(clean0 > 0 && clean1 > clean0 && cleanNewFolder > clean1 && cleanLegacyFolder > cleanNewFolder && cleanLegacyFolder < runCheck)

  // Every registry deletion is guarded by TypeDownMatchesExe checking command against {app}\TypeDown.exe.
  assert.ok(patched.includes('if not TypeDownMatchesExe(Command, Exe) then'))
  assert.ok(patched.includes("RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Classes\\.md\\OpenWithProgids', ProgId);"))
  assert.ok(patched.includes("RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Classes\\.markdown\\OpenWithProgids', ProgId);"))
  assert.ok(patched.includes("RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Classes\\.mdown\\OpenWithProgids', ProgId);"))
  assert.ok(patched.includes("RegDeleteValue(HKEY_CURRENT_USER, 'Software\\Classes\\.mkd\\OpenWithProgids', ProgId);"))
  assert.ok(patched.includes("RegDeleteKeyIncludingSubkeys(HKEY_CURRENT_USER, 'Software\\Classes\\Directory\\shell\\' + VerbKey);"))

  // Throws loudly if NSH's template changes unexpectedly.
  assert.throws(() => patchWindowsIssContent('[Setup]\n'), /desktopicon/)
})

test('stripWindowsAppJson and buildWindowsZip remove fileTypes from both Setup staging dir and Portable ZIP', () => {
  mkdirSync(resolve('.tools'), { recursive: true })
  const dir = mkdtempSync(resolve('.tools/test-winzip-'))
  try {
    mkdirSync(resolve(dir, 'TypeDown/nsh/assets'), { recursive: true })
    writeFileSync(resolve(dir, 'TypeDown/TypeDown.exe'), Buffer.from('MZ-stub-exe'))
    const appJsonPath = resolve(dir, 'TypeDown/nsh/app.json')
    writeFileSync(appJsonPath, SAMPLE_APP_JSON)
    writeFileSync(resolve(dir, 'TypeDown/nsh/assets/info.txt'), 'hello')

    // Windows packaging strips fileTypes in-place before Inno Setup & ZIP build.
    stripWindowsAppJson(appJsonPath)
    const stagedMeta = JSON.parse(readFileSync(appJsonPath, 'utf8'))
    assert.equal('fileTypes' in stagedMeta, false)
    assert.equal(stagedMeta.singleInstance, true)

    const outZip = resolve(dir, 'TypeDown.zip')
    buildWindowsZip(dir, outZip)
    assert.ok(existsSync(outZip))

    // Unpacked portable ZIP also has zero fileTypes and matches every file.
    const unpack = resolve(dir, 'unpack')
    mkdirSync(unpack)
    extractZip(outZip, unpack)
    const zipMeta = JSON.parse(readFileSync(resolve(unpack, 'TypeDown/nsh/app.json'), 'utf8'))
    assert.equal('fileTypes' in zipMeta, false)
    assert.equal(zipMeta.id, 'com.packr2.typedown')
    assert.equal(zipMeta.singleInstance, true)
    assert.equal(readFileSync(resolve(unpack, 'TypeDown/nsh/assets/info.txt'), 'utf8'), 'hello')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
