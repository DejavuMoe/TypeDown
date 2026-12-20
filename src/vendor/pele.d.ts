// The part of pele 1.13.0 (MIT, https://github.com/obsidianmd/pele) that TypeDown calls. pele.js beside it is
// the unmodified dist/pele.js of the npm package.
export type PeleErrorCode = 'unsupported-diagram' | 'syntax' | 'semantic' | 'limit'
export declare class PeleError extends Error {
  code: PeleErrorCode
  type: string | null
  line: number
  column: number
}
export interface TextMeasurer { width(text: string, size: number, style: number): number }
export interface RenderOptions {
  measurer?: TextMeasurer
  fontFamily?: string
  fontFamilyMono?: string
  fontSize?: number
  maxWidth?: number
  padding?: number
  limit?: number
  outputLimit?: number
  maxEdges?: number
  links?: boolean
  idPrefix?: string
  responsive?: boolean
  images?: boolean
  math?: (tex: string, size: number) => { svg: string; width: number; height: number } | null | undefined
  now?: number | Date
}
export interface RenderResult { svg: string; width: number; height: number; type: string; mermaidType: string }
export declare function render(source: string, options?: RenderOptions): RenderResult
export declare function detectType(text: string): string | null
