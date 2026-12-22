import {useCallback,useEffect,useState} from 'react'
export function useFolio(mobile:boolean) {
  const [hidden,setHidden]=useState({files:false,chat:false})
  const [focus,setFocus]=useState(false)
  const open=useCallback((key:'files'|'chat')=>{
    setFocus(false)
    setHidden(old=>old[key]?{...old,[key]:false}:old)
  },[])
  useEffect(()=>{
    if(mobile)return
    const toggle=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||event.isComposing||event.repeat||document.querySelector('[role="dialog"],dialog[open]'))return
      if(event.key==='F8'){event.preventDefault();setFocus(value=>!value)}
      if(event.key==='Escape')setFocus(false)
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k')open('files')
    }
    const toggleFocusFromEditor = () => setFocus(value => !value)
    window.addEventListener('keydown',toggle)
    window.addEventListener('folio:toggle-focus', toggleFocusFromEditor)
    return ()=>{
      window.removeEventListener('keydown',toggle)
      window.removeEventListener('folio:toggle-focus', toggleFocusFromEditor)
    }
  },[mobile,open])
  return {focus:!mobile&&focus,files:!mobile&&(focus||hidden.files),chat:!mobile&&(focus||hidden.chat),open,
    toggle(key:'files'|'chat'|'focus'){
      if(key==='focus')return setFocus(!focus)
      if(focus)return open(key)
      setHidden(old=>({...old,[key]:!old[key]}))
    }}
}
