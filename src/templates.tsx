import { Text, View } from 'nsh'
import { configure, prefs, t } from './commands'; import { ring } from './panels'
import { swatches, templateIds, templates, type Look, type Swatch, type TemplateId } from './themes'
// Small sheets of paper drawn with views: what a theme or an export template looks like, before it is chosen.
// A row of lines stands for text, a rail for a quotation, a tinted bar for a table head or a block of code.
const line = (s: Swatch, width: number, opacity = 0.34) => <View class="h-1 rounded-full"
  style={{ width: `${width}%`, backgroundColor: s.ink, opacity }} />
// One paper of a theme: its title (a serif one is a little bolder, ruled in the accent), a sand rule, three lines
// of text and a quotation on its accent rail.
export function Paper(p: { look: Look }) { const s = swatches[p.look]
  return <View testID={'swatch-' + p.look} class="flex-1 gap-1.5 px-3 pt-3" style={{ backgroundColor: s.paper }}>
    <View class={s.serif ? 'h-2 rounded-[1px]' : 'h-1.5 rounded-full'} style={{ width: s.serif ? '58%' : '50%',
      backgroundColor: s.ink }} />
    <View class="h-px" style={{ backgroundColor: s.serif ? s.accent : s.rule, opacity: s.serif ? 0.55 : 1 }} />
    {[0.92, 0.8].map(width => line(s, width * 100))}
    <View class="flex-row gap-1.5 rounded-sm" style={{ backgroundColor: s.serif ? s.tint : 'transparent' }}>
      <View class="w-[2px] rounded-full" style={{ backgroundColor: s.accent, opacity: 0.8 }} />
      <View class="flex-1 gap-1 py-0.5">{line(s, 70, 0.3)}{line(s, 46, 0.3)}</View>
    </View>
  </View>
}
// The page of a template as an export lays it out, in the proportion of a sheet.
function Page(p: { id: TemplateId }) { const template = templates[p.id], s = template.swatch
  const outer = template.frame
  const body = <View class="flex-1 gap-1 px-2.5 pt-2.5" style={{ backgroundColor: s.paper }}>
    <If when={p.id === 'editorial'}>
      <View class="h-px w-1/3" style={{ backgroundColor: s.rule }} />
    </If>
    <View class="mt-0.5 gap-1">
      <View class={p.id === 'editorial' || p.id === 'social' ? 'h-2 rounded-[1px]' : 'h-1.5 rounded-sm'}
        style={{ width: '62%', backgroundColor: s.ink }} />
      <View class={p.id === 'tech' ? 'h-[2px] rounded-full' : 'h-px'} style={{ width: '100%',
        backgroundColor: p.id === 'minimal' ? s.ink : p.id === 'tech' ? s.accent : s.rule }} />
    </View>
    {line(s, 94)}{line(s, 80)}
    <If when={p.id === 'tech'}>
      <View class="overflow-hidden rounded-sm border" style={{ borderColor: s.rule }}>
        <View class="h-1.5" style={{ backgroundColor: s.tint }} />
        <View class="h-1" /><View class="h-px" style={{ backgroundColor: s.rule }} /><View class="h-1" />
      </View>
      <View class="h-4 rounded-sm px-1 pt-0.5" style={{ backgroundColor: s.tint }}>
        <View class="h-1.5 w-1/4 rounded-sm" style={{ backgroundColor: s.accent }} />
      </View>
    </If>
    <If when={p.id === 'editorial' || p.id === 'social'}>
      <View class="flex-row gap-1.5">
        <View class="w-[2px] rounded-full" style={{ backgroundColor: s.accent, opacity: 0.85 }} />
        <View class="flex-1 gap-1 py-0.5">{line(s, 66, 0.3)}{line(s, 44, 0.3)}</View>
      </View>
      {line(s, 88)}
    </If>
    <If when={p.id === 'minimal'}>
      <View class="h-4 rounded-sm border" style={{ borderColor: s.ink }} />
      {line(s, 88)}
    </If>
    <View class="flex-1" />
    <If when={p.id === 'social'}>
      <View class="h-px" style={{ backgroundColor: s.rule }} />
      <View class="mb-1.5 items-center">{line(s, 42, 0.5)}</View>
    </If>
    <If when={p.id === 'editorial'}>
      <View class="mb-1.5 items-center">{line(s, 14, 0.4)}</View>
    </If>
  </View>
  // A social card stands raised on a textured frame; the others are a sheet of their own.
  return <If when={outer} else={body}>
    <View class="flex-1 p-2.5" style={{ backgroundColor: outer }}>
      <View class="flex-1 overflow-hidden rounded-lg shadow-md">{body}</View>
    </View>
  </If>
}
// The four templates, chosen with one press each. The last choice is kept as the default of the next export.
export function TemplatePicker(p: { value: TemplateId; change: (id: TemplateId) => void; id?: string }) {
  return <View testID={p.id ?? 'templates'} role="radiogroup" accessibilityLabel={t('导出模板', 'Export Template')}
    class="flex-row flex-wrap gap-3">
    {templateIds.map(id => { const template = templates[id], on = () => p.value === id
      return <View testID={'template-' + id} role="radio" accessibilityLabel={t(template.zh, template.en)}
        accessibilityState={{ checked: on() }} onPress={() => p.change(id)}
        class={`min-w-[112px] flex-1 cursor-pointer gap-1.5 rounded-lg p-1.5 transition duration-[130ms]
          motion-reduce:transition-none ${on() ?
          'bg-accent' : 'hover:bg-accent/50'} ${ring}`}>
        <View class={`h-[116px] overflow-hidden rounded-md border-2 ${on() ? 'border-foreground/70' :
          'border-border'}`}>
          <Page id={id} />
        </View>
        <Text class={`text-center text-xs ${on() ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
          {t(template.zh, template.en)}</Text>
      </View> })}
  </View>
}
// The template exports start from, kept in Preferences as the person picks it.
export const chooseTemplate = (id: TemplateId) => configure({ exportTemplate: id })
export const lastTemplate = () => prefs().exportTemplate
