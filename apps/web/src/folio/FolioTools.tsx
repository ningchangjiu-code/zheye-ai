import { PanelLeft, PanelRight, Scan, Minimize, Moon, Sun } from 'lucide-react'
import {useTheme} from '../contexts/ThemeContext'
import type {useFolio} from './useFolio'
type Props={state:ReturnType<typeof useFolio>,en?:boolean,readingTheme?: "paper" | "white" | "dark" | "eye",onCycleTheme?:()=>void}
export function FolioTools(props:Props){
  return <FolioToolbar {...props} themeOverride={useTheme()}/>
}
export function FolioToolbar({state:s,en=false,themeOverride,readingTheme="paper",onCycleTheme}:{themeOverride:Pick<ReturnType<typeof useTheme>,'theme'|'setTheme'>}&Props){
  const {theme,setTheme}=themeOverride
  const dark=theme==='dark'
  const mode=dark?(en?'Day':'浅色模式'):(en?'Night':'深色模式')
  const focus=s.focus?(en?'Exit focus':'退出专注'):(en?'Focus':'专注')
  const files=en?'Manuscripts':'作品目录', chat=en?'Assistant':'AI 对话'
  const themeLabel = ({paper: en ? "Warm paper" : "暖白纸张", white: en ? "Pure white" : "纯白纸张", dark: en ? "Dark reading" : "深色阅读", eye: en ? "Eye comfort" : "护眼阅读"})[readingTheme];
  return <div className="fy-tools">
    <button type="button" data-testid="folio-files" aria-pressed={!s.files} aria-label={files} title={files} onClick={()=>s.toggle('files')}><PanelLeft/></button>
    <button type="button" className="fy-focus" data-testid="folio-focus" title={focus+' · F8'} aria-pressed={s.focus} onClick={()=>s.toggle('focus')}>{s.focus?<Minimize/>:<Scan/>}{focus}</button>
    <button type="button" data-testid="folio-chat" aria-pressed={!s.chat} aria-label={chat} title={chat} onClick={()=>s.toggle('chat')}><PanelRight/></button>
    <button type="button" data-testid="folio-theme" aria-label={themeLabel} title={`${themeLabel} · ${mode}`} onClick={()=>onCycleTheme ? onCycleTheme() : setTheme(dark?'light':'dark')}>{dark?<Sun/>:<Moon/>}</button>
  </div>
}
