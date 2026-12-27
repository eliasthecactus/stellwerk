// The GitHub Pages site. The same Markdown files are shown inside the web app (web/src/pages/Docs.tsx).
// Sections and page order come from ../nav.json, a page's title from its first heading.
// No import from 'vitepress' on purpose: the site is built with `npx vitepress`, without installing it into the repository.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const nav = JSON.parse(fs.readFileSync(path.join(root, 'nav.json'), 'utf8'));
const titleOf = (page) =>
  /^#\s+(.+)$/m.exec(fs.readFileSync(path.join(root, `${page}.md`), 'utf8'))?.[1].trim() ?? page;
const link = (page) => (page === 'index' ? '/' : `/${page}`);

export default {
  title: 'Stellwerk',
  description: 'Documentation of Stellwerk, a self-hosted information security management system (ISMS)',
  lang: 'en',
  base: process.env.DOCS_BASE || '/stellwerk/',
  cleanUrls: true,
  lastUpdated: true,
  markdown: {
    // Placeholders such as {{record.title}} appear in inline code. Without this, Vue would try to evaluate them.
    config(md) {
      md.renderer.rules.code_inline = (tokens, idx, _options, _env, self) =>
        `<code v-pre${self.renderAttrs(tokens[idx])}>${md.utils.escapeHtml(tokens[idx].content)}</code>`;
    },
  },
  themeConfig: {
    nav: nav
      .filter((s) => s.pages[0] !== 'index')
      .map((s) => ({ text: s.title, link: link(s.pages[0]), activeMatch: `^/${s.pages[0].split('/')[0]}/` })),
    sidebar: nav.map((s) => ({ text: s.title, items: s.pages.map((p) => ({ text: titleOf(p), link: link(p) })) })),
    outline: [2, 3],
    search: { provider: 'local' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/eliasthecactus/stellwerk' }],
    editLink: {
      pattern: 'https://github.com/eliasthecactus/stellwerk/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },
    footer: { message: 'Released under the MIT License.' },
  },
};
