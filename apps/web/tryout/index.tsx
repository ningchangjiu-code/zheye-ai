import {createRoot} from 'react-dom/client'
import {useState,useRef,useEffect,useLayoutEffect} from 'react'
import {BookOpen,Plus,Check,Copy,Download,Upload,Search,Feather,PanelLeft,NotebookPen,Bookmark,Moon,Sun,Undo2,SlidersHorizontal,Trash2} from 'lucide-react'
import {Logo} from '../src/components/Logo'
import {FolioToolbar as FolioTools} from '../src/folio/FolioTools'
import {Landscape} from '../src/folio/Landscape'
import {useFolio} from '../src/folio/useFolio'
import {countWords} from '../src/lib/documentChunker'

const examples=[
 {title:'第一章　明日来信',body:`我爸死后的第三年，开始给我寄明信片。

第一张从苏州寄来，背面印着一座桥。他说这边雨大，问我妈的膝盖还疼不疼。

第二张从成都寄来。他说熊猫没电视上那么白。

我妈把两张明信片都贴在了冰箱上，用一对从没出过远门的磁铁压着。每天早上，她一边煎蛋，一边念叨我爸那个没良心的，活着的时候说好带她去，死了倒知道一个人到处跑。

今天，第三张到了。

上面是我家楼下的早点铺。照片里，我正低头扫码付钱，穿着一件从没见过的红毛衣。

我把明信片翻过来。

「明早别吃他家的包子。」

我盯着那行字看了半天，身后传来钥匙拧动的声音。

我妈拎着两个购物袋进了门，满脸喜气。

“儿子，你猜妈今天在商场给你买了件什么？”`},
 {title:'第二章　两笼包子',body:'第二天早上七点，我穿着那件红毛衣，站在早点铺门口。\n\n“老板，今天的包子我全买了。”\n\n“来晚了，”老板眼皮都没抬，“你爸买走了。”'},
 {title:'第三章　回信地址',body:'我在寄件地址那一栏，端端正正写下了我家的门牌号。'},
 {title:'第四章　旅途愉快',body:'母亲买了两张去苏州的票。'},
]
const seed={book:'远方邮局',docs:examples.map((x,i)=>({...x,id:'first'+i,notes:[] as string[]})),id:'first0'}
const key='folio.tryout.1'
function load(){try{return JSON.parse(localStorage.getItem(key)||'null')||seed}catch{return seed}}
function save(text:string,filename:string){
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'text/plain;charset=utf-8'}))
 a.download=filename+'.txt';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)
}
export function App(){
 const [state,set]=useState<typeof seed>(load),[query,search]=useState(''),[temporary,temp]=useState(false)
 const [mobile,resize]=useState(innerWidth<850),[tab,view]=useState('editor'),[size,font]=useState(19),[night,dark]=useState(false)
 const [quotes,quote]=useState<Record<string,string>>({}),[ideas,draft]=useState<Record<string,string>>({}),[msg,say]=useState('')
 const [removed,restore]=useState<typeof seed.docs[number]|null>(null)
 const [opts,expand]=useState(false)
 const s=useFolio(mobile)
 const d=state.docs.find(x=>x.id===state.id)||state.docs[0], idea=ideas[d.id]||'', cited=quotes[d.id]||''
 const editor=useRef<HTMLTextAreaElement>(null),title=useRef<HTMLInputElement>(null),attach=useRef<HTMLInputElement>(null),note=useRef<HTMLTextAreaElement>(null),find=useRef<HTMLInputElement>(null)
 function download(){save([state.book,...state.docs.map(x=>x.title+'\n\n'+x.body)].join('\n\n'),state.book||'折页书稿')}
 useEffect(()=>{const f=()=>resize(innerWidth<850);window.addEventListener('resize',f);return()=>window.removeEventListener('resize',f)},[])
 useLayoutEffect(()=>{document.documentElement.classList.toggle('dark',night)},[night])
 useEffect(()=>{
  let failed=false
  try{localStorage.setItem(key,JSON.stringify(state))}catch{failed=true}
  const timer=setTimeout(()=>temp(failed),0)
  return()=>clearTimeout(timer)
 },[state])
 useEffect(()=>{if(!msg)return;const t=setTimeout(()=>say(''),2400);return()=>clearTimeout(t)},[msg])
 useEffect(()=>{
  const f=(e:KeyboardEvent)=>{
    if(e.isComposing||!(e.ctrlKey||e.metaKey))return
    if(e.key.toLowerCase()==='k'){e.preventDefault();s.open('files');view('files');requestAnimationFrame(()=>find.current?.focus())}
    if(e.key.toLowerCase()==='s'){e.preventDefault();download()}
  }
  window.addEventListener('keydown',f);return()=>window.removeEventListener('keydown',f)
 })
 function patch(change:Partial<typeof d>){set(old=>({...old,docs:old.docs.map(x=>x.id===d.id?{...x,...change}:x)}))}
 function openDoc(id:string){set(old=>({...old,id}));view('editor');requestAnimationFrame(()=>{if(editor.current)editor.current.scrollTop=0})}
 function add(name='',body=''){
   const id=crypto.randomUUID()
   set(old=>({...old,docs:[...old.docs,{id,title:name||'第'+(old.docs.length+1)+'章',body,notes:[]}],id}))
   view('editor');search('');requestAnimationFrame(()=>title.current?.select())
 }
 function drop(){
   if(state.docs.length<2||!confirm('移除「'+d.title+'」及本章笔记？可以撤销最近一次移除。'))return
   restore(d);const docs=state.docs.filter(x=>x.id!==d.id);set({...state,docs,id:docs[0].id});view('editor')
 }
 function collect(){const a=editor.current;if(!a)return
  const text=d.body.slice(a.selectionStart,a.selectionEnd)
  if(!text){say('先选中正文里想讨论的一段');return}
  quote({...quotes,[d.id]:text});s.open('chat');view('chat');requestAnimationFrame(()=>note.current?.focus())
 }
 function capture(){
   if(!idea.trim())return
   patch({notes:[(cited?'「'+cited+'」\n':'')+idea.trim(),...d.notes]})
   draft({...ideas,[d.id]:''});quote({...quotes,[d.id]:''})
 }
 async function copy(text:string){
  try{await navigator.clipboard.writeText(text);say('已复制，可以粘贴到对话中')}catch{save(text,'讨论稿')}
 }
 return <div className="fy-app" data-files={s.files?'off':'on'} data-chat={s.chat?'off':'on'} data-focus={s.focus} data-tab={tab}>
  <header><Logo/><i/><input aria-label="书名" className="book" value={state.book} onChange={e=>set({...state,book:e.target.value})}/><small>离线试写</small>
   <div className="space"/>
   {!mobile&&<FolioTools state={s} themeOverride={{theme:night?'dark':'light',setTheme:v=>dark(v==='dark')}}/>}
   {mobile&&<button onClick={()=>dark(!night)} aria-label="切换主题">{night?<Sun/>:<Moon/>}</button>}
   <button title="调整字号" aria-label="调整字号" onClick={()=>expand(!opts)}><SlidersHorizontal/></button>
   <button title="导出整本正文 Ctrl+S" aria-label="导出整本正文" onClick={download}><Download/></button>
   {opts&&<div className="popover"><button disabled={size<=15} onClick={()=>font(size-1)}>A−</button>{size} px<button disabled={size>=30} onClick={()=>font(size+1)}>A+</button><button onClick={()=>expand(false)}>完成</button></div>}
  </header>
  <main>
   <aside id="workbench-sidebar">
    <h3>书稿目录<span className="space"/><button aria-label="导入章节" title="导入 TXT 或 Markdown" onClick={()=>attach.current?.click()}><Upload/></button>
    <input ref={attach} hidden type="file" accept=".txt,.md" onChange={async e=>{const file=e.target.files?.[0];if(file){try{add(file.name.replace(/\.(txt|md)$/i,''),await file.text())}catch{say('读取失败，请重试')}e.target.value=''}}}/>
    <button title="新建章节" aria-label="新建章节" onClick={()=>add()}><Plus/></button></h3>
    <label><Search/><input ref={find} placeholder="搜索书稿" value={query} onChange={e=>search(e.target.value)}/><small>Ctrl K</small></label>
    <div className="files">
    {state.docs.filter(x=>(x.title+x.body).includes(query)).map(x=><button key={x.id} className={d.id===x.id?'row active':'row'} onClick={()=>openDoc(x.id)}><BookOpen/><span>{x.title||'未命名'}</span></button>)}
    {query&&!state.docs.some(x=>(x.title+x.body).includes(query))&&<p>没有匹配的章节</p>}
    {removed&&<button className="row" onClick={()=>{set({...state,docs:[...state.docs,removed],id:removed.id});restore(null)}}><Undo2/>撤销移除</button>}
    </div><Landscape/>
   </aside>
   <article id="workbench-editor">
    <div className="fy-title"><input aria-label="章节标题" ref={title} value={d.title} onChange={e=>patch({title:e.target.value})} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)editor.current?.focus()}}/></div>
    <div className="fy-copy"><textarea aria-label="正文" spellCheck={false} ref={editor} className="editor-content" placeholder="写下第一句话…" style={{fontSize:size}} value={d.body} onChange={e=>patch({body:e.target.value})}/></div>
    <footer><span>{countWords(d.body)} 字</span>{!mobile&&<i/>}<span>{temporary?'请导出备份':'已存本机'}</span><div className="space"/>
    <button onMouseDown={e=>e.preventDefault()} onClick={collect}><Bookmark/>摘录</button>
    <button disabled={state.docs.length<2} title="移除本章" aria-label="移除本章" onClick={drop}><Trash2/></button></footer>
   </article>
   <aside id="workbench-chat">
    <h3><Feather/>创作手记<span className="space"/><button title="导出全部手记" aria-label="导出全部手记" onClick={()=>save(state.docs.map(x=>x.title+'\n'+[...x.notes,ideas[x.id]||''].join('\n\n')).join('\n\n'),state.book+'·手记')}><Download/></button></h3>
    <section>{d.notes.map((x,i)=><div className="entry" key={i}><p>{x}</p><button onClick={()=>copy(x)}><Copy/>复制</button></div>)}
    {d.id==='first0'&&<div className="entry sample"><small>讨论示例</small><p>父亲都已经死了，怎么还会知道儿子明天穿什么？</p><p>先别急着解释。让母亲拆开购物袋，拿出来一件蓝毛衣。</p><p>儿子终于松了口气。</p><p>母亲说，“这是给你爸的。”</p><button onClick={()=>draft({...ideas,[d.id]:idea+'再往下想一步，如果母亲一直知道回信地址呢？'})}><Plus/>接着想</button></div>}
    </section>
     <div className="pad">{cited&&<button className="quote" title="移除摘录" onClick={()=>quote({...quotes,[d.id]:''})}>× {cited.slice(0,42)}</button>}
    <textarea ref={note} placeholder="写下一个想法…" aria-label="手记" value={idea} onChange={e=>draft({...ideas,[d.id]:e.target.value})}/>
    <div><button onClick={()=>copy([state.book,d.title,cited||d.body,idea].join('\n\n'))} title="复制选段或本章正文与想法"><Copy/>复制给 AI</button><span className="space"/><button className="send" disabled={!idea.trim()} onClick={capture} aria-label="保存手记"><Check/></button></div></div>
    <small className="offline">手记保存在本机，试写版未连接模型</small>
   </aside>
  </main>
  {mobile&&<nav>{[['files','目录',PanelLeft],['editor','正文',BookOpen],['chat','手记',NotebookPen]].map(([id,label,Icon])=><button className={tab===id?'active':''} key={id} onClick={()=>view(id)}><Icon/>{label}</button>)}</nav>}
  {msg&&<output>{msg}</output>}
 </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
