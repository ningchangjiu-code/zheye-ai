import {build} from 'vite'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
const output=await build({configFile:false,esbuild:{jsx:'automatic'},define:{'process.env.NODE_ENV':'"production"'},build:{write:false,lib:{entry:'tryout/index.tsx',name:'Folio',formats:['iife']},minify:'esbuild'}})
const js=[output].flat()[0].output[0].code.replaceAll('</script','<\\/script')
const css=['src/folio/folio.css','tryout/sheet.css'].map(f=>read(f,'utf8')).join('\n')
const credits=['react','react-dom','lucide-react'].map(m=>read('node_modules/'+m+'/LICENSE','utf8')).join('\n')
write(process.argv[2]||'折页-离线试写.html',`<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>折页 · 离线试写</title><style>${css}</style></head><body><!-- 折页 2026-12-22，基于 ZenStory © 2024-2026, AGPL-3.0，配套源码见同发的折页源码包 apps/web/tryout。上游 https://github.com/zenstory-ai/zenstory 。\n${credits} --><div id="root"></div><script>${js}</script></body></html>`)
