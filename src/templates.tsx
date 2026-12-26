import { Text, View } from 'nsh'
import { configure, prefs, t } from './commands'; import { ring } from './panels'
import { socialPalettes, swatches, templateIds, templates, type EditorialGround, type Look,
  type SocialPaletteId, type TemplateId } from './themes'
// Small sheets of paper drawn with views: what a theme or an export template looks like, before it is chosen.
const line = (ink: string | (() => string), width: number, opacity = 0.34, h = 'h-[3px]') =>
  <View class={`${h} rounded-full`} style={{ width: `${width}%`,
    backgroundColor: typeof ink === 'function' ? ink() : ink, opacity }} />
// One paper of a theme: its title, a sand rule, two lines of text and a quotation on its accent rail.
export function Paper(p: { look: Look }) { const s = () => swatches[p.look]
  return <View testID={'swatch-' + p.look} class="flex-1 gap-1.5 px-3 pt-3" style={{ backgroundColor: s().paper }}>
    <View class={s().serif ? 'h-2 rounded-[1px]' : 'h-1.5 rounded-full'} style={{ width: s().serif ? '58%' : '50%',
      backgroundColor: s().ink }} />
    <View class="h-px" style={{ backgroundColor: s().serif ? s().accent : s().rule, opacity: s().serif ? 0.55 : 1 }} />
    {[92, 80].map(width => line(() => s().ink, width))}
    <View class="flex-row gap-1.5 rounded-sm" style={{ backgroundColor: s().serif ? s().tint : 'transparent' }}>
      <View class="w-[2px] rounded-full" style={{ backgroundColor: s().accent, opacity: 0.8 }} />
      <View class="flex-1 gap-1 py-0.5">{line(() => s().ink, 70, 0.3)}{line(() => s().ink, 46, 0.3)}</View>
    </View>
  </View>
}
// Print-craft miniatures for all five built-in templates, reflecting live Editorial ground & Social Card palette.
function Page(p: { id: TemplateId; pageId?: string; ground?: EditorialGround; palette?: SocialPaletteId }) {
  const base = templates[p.id].swatch
  if (p.id === 'report') {
    return <View testID={p.pageId} class="flex-1 px-2.5 pb-2 pt-2.5" style={{ backgroundColor: base.paper }}>
      <View class="h-[2.5px] w-1/3 rounded-full" style={{ backgroundColor: base.accent, opacity: 0.85 }} />
      <View class="mt-1 h-[1.5px] w-3.5" style={{ backgroundColor: base.accent }} />
      <View class="mt-2.5 gap-1">
        <View class="h-2.5 w-[78%] rounded-[1px]" style={{ backgroundColor: base.ink }} />
        <View class="h-2.5 w-[54%] rounded-[1px]" style={{ backgroundColor: base.ink }} />
      </View>
      <View class="mt-1.5 gap-1">
        {line(base.ink, 74, 0.38, 'h-[2.5px]')}{line(base.ink, 52, 0.3, 'h-[2.5px]')}
      </View>
      <View class="flex-1" />
      <View class="h-px" style={{ backgroundColor: base.rule }} />
      <View class="mt-1.5 gap-1">
        <View class="flex-row items-center gap-1.5">
          <View class="h-[2.5px] w-3 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.28 }} />
          <View class="h-[2.5px] w-9 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.55 }} />
        </View>
        <View class="flex-row items-center justify-between">
          <View class="flex-row items-center gap-1">
            <View class="h-[2.5px] w-3 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.28 }} />
            <View class="h-[2.5px] w-6 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.45 }} />
          </View>
          <View class="h-1.5 w-4 rounded-[2px] border" style={{ backgroundColor: base.tint, borderColor: base.rule }} />
        </View>
      </View>
    </View>
  }
  if (p.id === 'social') {
    const pal = () => socialPalettes[p.palette ?? 'parchment']
    return <View testID={p.pageId} class="flex-1 px-3 pb-2 pt-2.5" style={{ backgroundColor: pal().paper }}>
      <View class="mb-2 flex-row items-center justify-between">
        <View class="h-[2.5px] w-7 rounded-full" style={{ backgroundColor: pal().muted, opacity: 0.7 }} />
        <View class="h-[2.5px] w-4 rounded-full" style={{ backgroundColor: pal().accent, opacity: 0.9 }} />
      </View>
      <View class="h-2 w-[72%] rounded-[1px]" style={{ backgroundColor: pal().ink }} />
      <View class="mt-2 gap-1.5">
        {line(() => pal().ink, 94, 0.42, 'h-[3px]')}{line(() => pal().ink, 82, 0.38, 'h-[3px]')}{line(() => pal().ink, 68, 0.34, 'h-[3px]')}
      </View>
      <View class="mt-2 rounded-[3px] px-1.5 py-1.5" style={{ backgroundColor: pal().surface }}>
        <View class="gap-1">
          {line(() => pal().ink, 84, 0.42, 'h-[2.5px]')}{line(() => pal().ink, 58, 0.32, 'h-[2.5px]')}
        </View>
      </View>
      <View class="flex-1" />
      <View class="h-px" style={{ backgroundColor: pal().rule }} />
      <View class="mt-1.5 flex-row items-center justify-between">
        <View class="h-[2.5px] w-10 rounded-full" style={{ backgroundColor: pal().muted, opacity: 0.65 }} />
        <View class="h-[2.5px] w-3.5 rounded-full" style={{ backgroundColor: pal().accent, opacity: 0.85 }} />
      </View>
    </View>
  }
  if (p.id === 'tech') {
    return <View testID={p.pageId} class="flex-1 gap-1 px-2.5 pb-1.5 pt-2" style={{ backgroundColor: base.paper }}>
      <View class="flex-row items-center justify-between">
        <View class="h-1.5 w-[56%] rounded-[1px]" style={{ backgroundColor: base.ink }} />
        <View class="h-2 w-5 rounded-[2px]" style={{ backgroundColor: '#E4ECF5' }} />
      </View>
      <View class="mt-0.5 gap-1">{line(base.ink, 95, 0.38, 'h-[2.5px]')}{line(base.ink, 82, 0.34, 'h-[2.5px]')}</View>
      <View class="mt-1">
        <View class="h-[0.8px]" style={{ backgroundColor: '#504E49' }} />
        <View class="flex-row justify-between py-0.5" style={{ backgroundColor: base.tint }}>
          <View class="h-[2.5px] w-6 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.65 }} />
          <View class="h-[2.5px] w-4 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.55 }} />
        </View>
        <View class="h-[0.8px]" style={{ backgroundColor: '#504E49' }} />
        <View class="flex-row justify-between py-0.5">
          <View class="h-[2px] w-7 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.32 }} />
          <View class="h-[2px] w-3.5 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.32 }} />
        </View>
        <View class="flex-row justify-between py-0.5" style={{ backgroundColor: base.tint }}>
          <View class="h-[2px] w-5 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.32 }} />
          <View class="h-[2px] w-4 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.32 }} />
        </View>
        <View class="h-[0.8px]" style={{ backgroundColor: '#504E49' }} />
      </View>
      <View class="mt-1 gap-1 rounded-[3px] px-1.5 py-1" style={{ backgroundColor: base.tint }}>
        <View class="items-end">
          <View class="h-[2px] w-4 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.25 }} />
        </View>
        <View class="h-[2.5px] w-[72%] rounded-full" style={{ backgroundColor: base.accent, opacity: 0.55 }} />
        <View class="h-[2.5px] w-[50%] rounded-full" style={{ backgroundColor: base.ink, opacity: 0.3 }} />
      </View>
      <View class="flex-1" />
      <View class="items-center">{line(base.ink, 24, 0.3, 'h-[2px]')}</View>
    </View>
  }
  if (p.id === 'minimal') {
    return <View testID={p.pageId} class="flex-1 gap-1 px-2.5 pb-1.5 pt-2.5" style={{ backgroundColor: base.paper }}>
      <View class="h-1.5 w-[58%] rounded-[1px]" style={{ backgroundColor: base.ink }} />
      <View class="mt-0.5 gap-1">{line(base.ink, 94, 0.36, 'h-[2.5px]')}{line(base.ink, 78, 0.32, 'h-[2.5px]')}</View>
      <View class="mt-1">
        <View class="h-[0.8px]" style={{ backgroundColor: base.ink }} />
        <View class="h-1.5" />
        <View class="h-[0.8px]" style={{ backgroundColor: base.ink }} />
        <View class="h-1.5" />
        <View class="h-[0.5px]" style={{ backgroundColor: base.rule }} />
        <View class="h-1.5" />
        <View class="h-[0.8px]" style={{ backgroundColor: base.ink }} />
      </View>
      <View class="mt-1 gap-1 rounded-[3px] border px-1.5 py-1" style={{ borderColor: base.rule }}>
        {line(base.ink, 66, 0.32, 'h-[2.5px]')}{line(base.ink, 48, 0.26, 'h-[2.5px]')}
      </View>
      <View class="flex-1" />
      <View class="items-center">{line(base.ink, 18, 0.28, 'h-[2px]')}</View>
    </View>
  }
  // Editorial: warm parchment (or crisp white ground), quiet top-right running header, 500 serif title,
  // magazine TOC hint, olive indented quote (no rail), flat ivory code block, bottom-center page · title.
  const paper = () => p.ground === 'white' ? '#FFFFFF' : base.paper
  return <View testID={p.pageId} class="flex-1 gap-1 px-2.5 pb-1.5 pt-2" style={{ backgroundColor: paper() }}>
    <View class="items-end">{line(base.ink, 28, 0.22, 'h-[2px]')}</View>
    <View class="mt-0.5 gap-1">
      <View class="h-[2px] w-5 rounded-full" style={{ backgroundColor: base.accent, opacity: 0.78 }} />
      <View class="h-2 w-[66%] rounded-[1px]" style={{ backgroundColor: base.ink }} />
    </View>
    <View class="mt-0.5 gap-1">{line(base.ink, 94, 0.36, 'h-[2.5px]')}{line(base.ink, 82, 0.34, 'h-[2.5px]')}</View>
    <View class="mt-0.5 gap-0.5 pl-2.5">
      {line('#4E5346', 76, 0.55, 'h-[2.5px]')}{line('#4E5346', 54, 0.45, 'h-[2.5px]')}
    </View>
    <View class="mt-1 gap-1">
      <View class="flex-row items-center gap-1">
        <View class="h-[2.5px] w-2.5 rounded-full" style={{ backgroundColor: base.accent, opacity: 0.85 }} />
        <View class="h-[2.5px] flex-1 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.35 }} />
        <View class="h-[2px] w-2 rounded-full" style={{ backgroundColor: base.ink, opacity: 0.25 }} />
      </View>
      <View class="h-3.5 rounded-[3px] px-1.5 py-1" style={{ backgroundColor: base.tint }}>
        {line(base.ink, 62, 0.3, 'h-[2px]')}
      </View>
    </View>
    <View class="flex-1" />
    <View class="items-center">{line(base.ink, 24, 0.3, 'h-[2px]')}</View>
  </View>
}
// The five publication templates, chosen with one press each. The last choice is kept for the next export.
export function TemplatePicker(p: { value: TemplateId; change: (id: TemplateId) => void; id?: string
  itemPrefix?: string; label?: string; editorialGround?: EditorialGround; socialPalette?: SocialPaletteId }) {
  const prefix = p.itemPrefix ?? 'template-'
  return <View testID={p.id ?? 'templates'} role="radiogroup"
    accessibilityLabel={p.label ?? t('导出模板', 'Export Template')} class="flex-row flex-wrap gap-2">
    {templateIds.map(id => { const template = templates[id], on = () => p.value === id
      return <View testID={prefix + id} role="radio" accessibilityLabel={t(template.zh, template.en)}
        accessibilityState={{ checked: on() }} onPress={() => p.change(id)}
        class={`min-w-[96px] flex-1 cursor-pointer gap-1.5 rounded-lg p-1.5 transition duration-[130ms]
          motion-reduce:transition-none ${on() ? 'bg-accent' : 'hover:bg-accent/50'} ${ring}`}>
        <View class={`h-[118px] overflow-hidden rounded-md border-2 ${on() ? 'border-foreground/70' :
          'border-border'}`}>
          <Page id={id} pageId={prefix + id + '-page'} ground={p.editorialGround} palette={p.socialPalette} />
        </View>
        <Text class={`text-center text-xs ${on() ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
          {t(template.zh, template.en)}</Text>
      </View> })}
  </View>
}
export const chooseTemplate = (id: TemplateId) => configure({ exportTemplate: id })
export const lastTemplate = () => prefs().exportTemplate
