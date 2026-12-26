import type { Plugin } from 'vite'
import { LOCALE_LANGUAGES } from '../src/lib/localeNamespaces'

// React discovers the provider, page, nested route and translations one Suspense
// boundary at a time. Hint the static dependencies of the initial route together.
export function startupPreloads(): Plugin {
  return {
    name: 'startup-preloads',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle, chunk }) {
        if (!bundle || !chunk) return
        const modules = new Map<string, string>()
        for (const output of Object.values(bundle)) {
          if (output.type !== 'chunk') continue
          for (const id of output.moduleIds) {
            const page = id.match(/\/src\/(?:pages|providers)\/([^/]+)\.tsx$/)
            if (page) modules.set(page[1], output.fileName)
            const locale = id.match(/^\0virtual:zenstory-locale-(.+)$/)
            if (locale) modules.set(locale[1], output.fileName)
          }
        }

        const entryFiles = new Set([chunk.fileName, ...chunk.imports])
        function filesFor(...pages: string[]) {
          const files = new Set<string>()
          function visit(name: string) {
            if (files.has(name) || entryFiles.has(name)) return
            const output = bundle?.[name]
            if (output?.type !== 'chunk') return
            files.add(name)
            output.imports.forEach(visit)
            output.viteMetadata?.importedCss.forEach(css => files.add(css))
          }
          for (const page of pages) {
            const file = modules.get(page)
            if (file) visit(file)
          }
          return [...files]
        }

        const routes = {
          home: filesFor('HomePage'),
          login: filesFor('Login'),
          register: filesFor('Register'),
          dashboard: filesFor('ProtectedProviders', 'Dashboard', 'DashboardHome'),
          projects: filesFor('ProtectedProviders', 'Dashboard', 'DashboardProjects'),
          project: filesFor('ProtectedProviders', 'ProjectEditor'),
        }
        const namespaces = ['core', 'auth', 'privacy', 'settings', 'chat', 'materials', 'editor', 'versions']
        const locales = Object.fromEntries(LOCALE_LANGUAGES.map(lang => [
          lang, Object.fromEntries(namespaces.map(ns => [ns, modules.get(lang + '-' + ns)])),
        ]))

        // Only static assets are hinted. Session checks and data requests stay in the app.
        const hints = `<script>(() => {
            const routes = ${JSON.stringify(routes)};
            const locales = ${JSON.stringify(locales)};
            const path = location.pathname.replace(/\\/+$|^\\//g, '');
            let signedIn = false;
            let language = new URLSearchParams(location.search).get('lang');
            try {
              signedIn = !!localStorage.getItem('user');
              language = language || localStorage.getItem('zenstory-language');
            } catch {}
            const tag = (language || navigator.language || 'en').toLowerCase().replace(/_/g, '-');
            const lang = /^zh-(tw|hk|mo|hant)(-|$)/.test(tag) ? 'zh-TW' : tag.split('-')[0];
            const words = Object.prototype.hasOwnProperty.call(locales, lang) ? locales[lang] : locales.en;
            const files = [words.core];
            if (signedIn && path.startsWith('project/')) {
              files.push(...routes.project, words.editor, words.chat, words.versions);
            } else if (signedIn && path === 'dashboard/projects') {
              files.push(...routes.projects, words.settings);
            } else if (signedIn && ['', 'login', 'register', 'dashboard'].includes(path)) {
              files.push(...routes.dashboard, words.settings, words.chat, words.materials, words.editor);
            } else if (path === '') {
              files.push(...routes.home, words.privacy);
            } else if (path === 'login' || (!signedIn && /^(project|dashboard)(\\/|$)/.test(path))) {
              files.push(...routes.login, words.auth, words.privacy);
            } else if (path === 'register') {
              files.push(...routes.register, words.auth);
            }
            for (const file of files) {
              if (!file) continue;
              const link = document.createElement('link');
              link.href = '/' + file;
              link.crossOrigin = '';
              link.fetchPriority = 'low';
              if (file.endsWith('.css')) {
                link.rel = 'preload';
                link.as = 'style';
              } else {
                link.rel = 'modulepreload';
              }
              document.head.appendChild(link);
            }
          })();</script>`
        return html.replace('<!-- startup-preloads -->', () => hints)
      },
    },
  }
}
