import type { JSONContent } from '@tiptap/react';
import type { NotePage } from './types';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

export interface LegacyBlock {
  id?: string;
  type: string;
  content?: string;
  content2?: string;
  checked?: boolean;
  targetPageId?: string;
}

const BASE_STORAGE_KEY = 'enchiridion_notion_pages_v8';
const BACKUP_MIGRATION_KEY = 'enchiridion_pre_tiptap_backup_v8';

function isSafeLinkUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (/^(https?:|mailto:)/i.test(trimmed)) return true;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !trimmed.startsWith('//')) return true;
  return false;
}

export function getCurrentUserNamespace(): string {
  try {
    const raw = localStorage.getItem('pf_auth_user');
    if (!raw) return 'default';
    const parsed = JSON.parse(raw);
    const identifier = (parsed?.username || parsed?.name || parsed?.email || 'default')
      .toString()
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '_');
    return identifier || 'default';
  } catch {
    return 'default';
  }
}

export function getUserNotesStorageKey(): string {
  const ns = getCurrentUserNamespace();
  return `${ns}::${BASE_STORAGE_KEY}`;
}

function toCloudPageId(ns: string, localId: string): string {
  return `${ns}::${localId}`;
}

function fromCloudPageId(ns: string, cloudId: string | null | undefined): string | null {
  if (!cloudId) return null;
  const prefix = `${ns}::`;
  return cloudId.startsWith(prefix) ? cloudId.slice(prefix.length) : cloudId;
}

function createTextContent(text: string): JSONContent[] {
  return text ? [{ type: 'text', text }] : [];
}

function createParagraphNode(inlineContent?: JSONContent[]): JSONContent {
  return inlineContent && inlineContent.length > 0
    ? { type: 'paragraph', content: inlineContent }
    : { type: 'paragraph' };
}

export function parseHtmlToTiptapInline(html: string): JSONContent[] {
  if (!html || html === '<br>') return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const result: JSONContent[] = [];

  function traverse(node: Node, activeMarks: { type: string; attrs?: Record<string, any> }[]) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      if (text) {
        result.push({
          type: 'text',
          text,
          ...(activeMarks.length > 0 ? { marks: [...activeMarks] } : {}),
        });
      }
      return;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();

      if (tag === 'br') {
        result.push({ type: 'hardBreak' });
        return;
      }

      if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object') {
        return;
      }

      const nextMarks = [...activeMarks];
      if (
        tag === 'b' ||
        tag === 'strong' ||
        el.style.fontWeight === 'bold' ||
        Number(el.style.fontWeight) >= 600
      ) {
        nextMarks.push({ type: 'bold' });
      }
      if (tag === 'i' || tag === 'em' || el.style.fontStyle === 'italic') {
        nextMarks.push({ type: 'italic' });
      }
      if (tag === 'u' || el.style.textDecoration.includes('underline')) {
        nextMarks.push({ type: 'underline' });
      }
      if (tag === 's' || tag === 'strike' || el.style.textDecoration.includes('line-through')) {
        nextMarks.push({ type: 'strike' });
      }
      if (tag === 'code') {
        nextMarks.push({ type: 'code' });
      }
      if (tag === 'a') {
        const href = el.getAttribute('href');
        if (isSafeLinkUrl(href)) {
          nextMarks.push({ type: 'link', attrs: { href: href!.trim() } });
        }
      }
      if (el.style.color) {
        nextMarks.push({ type: 'textStyle', attrs: { color: el.style.color } });
      } else if (el.getAttribute('color')) {
        nextMarks.push({ type: 'textStyle', attrs: { color: el.getAttribute('color') } });
      }
      if (el.style.backgroundColor && el.style.backgroundColor !== 'transparent') {
        nextMarks.push({ type: 'highlight', attrs: { color: el.style.backgroundColor } });
      }

      el.childNodes.forEach((child) => traverse(child, nextMarks));
    }
  }

  doc.body.childNodes.forEach((child) => traverse(child, []));
  return result;
}

function appendListItem(
  content: JSONContent[],
  listType: 'taskList' | 'bulletList' | 'orderedList',
  itemNode: JSONContent
) {
  const prev = content[content.length - 1];
  if (prev && prev.type === listType && Array.isArray(prev.content)) {
    prev.content.push(itemNode);
  } else {
    content.push({
      type: listType,
      content: [itemNode],
    });
  }
}

export function migrateLegacyBlocksToTiptap(blocks: LegacyBlock[]): JSONContent {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }

  const content: JSONContent[] = [];

  for (const b of blocks) {
    const inlineContent = parseHtmlToTiptapInline(b.content || '');

    switch (b.type) {
      case 'h1':
      case 'h2':
      case 'h3': {
        const level = b.type === 'h1' ? 1 : b.type === 'h2' ? 2 : 3;
        content.push({
          type: 'heading',
          attrs: { level },
          ...(inlineContent.length > 0 ? { content: inlineContent } : {}),
        });
        break;
      }
      case 'todo':
        appendListItem(content, 'taskList', {
          type: 'taskItem',
          attrs: { checked: Boolean(b.checked) },
          content: [createParagraphNode(inlineContent)],
        });
        break;
      case 'bullet':
        appendListItem(content, 'bulletList', {
          type: 'listItem',
          content: [createParagraphNode(inlineContent)],
        });
        break;
      case 'number':
        appendListItem(content, 'orderedList', {
          type: 'listItem',
          content: [createParagraphNode(inlineContent)],
        });
        break;
      case 'quote':
        content.push({
          type: 'blockquote',
          content: [createParagraphNode(inlineContent)],
        });
        break;
      case 'divider':
        content.push({ type: 'horizontalRule' });
        break;
      case 'page':
        content.push({
          type: 'pageLink',
          attrs: {
            pageId: b.targetPageId || '',
            title: (b.content || 'Subpágina').replace(/<[^>]*>?/gm, '').trim() || 'Subpágina',
          },
        });
        break;
      case '2-col': {
        const col1Inline = parseHtmlToTiptapInline(b.content || '');
        const col2Inline = parseHtmlToTiptapInline(b.content2 || '');
        content.push({
          type: 'columnList',
          attrs: { columns: 2 },
          content: [
            { type: 'column', content: [createParagraphNode(col1Inline)] },
            { type: 'column', content: [createParagraphNode(col2Inline)] },
          ],
        });
        break;
      }
      default:
        content.push(createParagraphNode(inlineContent));
        break;
    }
  }

  if (content.length === 0) {
    content.push({ type: 'paragraph' });
  }

  return { type: 'doc', content };
}

export function loadAndMigratePages(): NotePage[] {
  const ns = getCurrentUserNamespace();
  const userKey = getUserNotesStorageKey();
  const legacyOwner = localStorage.getItem('pf_notes_legacy_migrated_owner');
  const canInheritLegacy = !legacyOwner || legacyOwner === 'admin' || legacyOwner === ns;

  const keys = [
    userKey,
    ...(canInheritLegacy
      ? [
          'enchiridion_notion_pages_v8',
          'enchiridion_notion_pages_v7',
          'enchiridion_notion_pages_v6',
        ]
      : []),
  ];

  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed) || parsed.length === 0) continue;

      if (!localStorage.getItem(BACKUP_MIGRATION_KEY)) {
        localStorage.setItem(BACKUP_MIGRATION_KEY, raw);
      }

      const now = Date.now();
      const migrated: NotePage[] = parsed.map((p: any, idx: number) => {
        const hasValidTiptapContent =
          p.content && typeof p.content === 'object' && p.content.type === 'doc';

        return {
          id: p.id || `page-${now}-${idx}`,
          title: p.title ?? 'Sem título',
          icon: p.icon || (p.parentId ? '📄' : '💰'),
          cover: p.cover || undefined,
          parentId: p.parentId || null,
          isFavorite: Boolean(p.isFavorite),
          isDeleted: Boolean(p.isDeleted),
          content: hasValidTiptapContent
            ? p.content
            : migrateLegacyBlocksToTiptap(p.blocks || []),
          comments: Array.isArray(p.comments) ? p.comments : [],
          createdAt: p.createdAt || now,
          updatedAt: p.updatedAt || now,
        };
      });

      localStorage.setItem(userKey, JSON.stringify(migrated));
      if (!legacyOwner || legacyOwner === 'admin') {
        localStorage.setItem('pf_notes_legacy_migrated_owner', ns);
      }
      return migrated;
    } catch (err) {
      console.error('Erro ao ler/migrar chave:', key, err);
    }
  }

  const defaultPage: NotePage = {
    id: 'root-1',
    title: 'CONTAS',
    icon: '💰',
    parentId: null,
    isFavorite: false,
    isDeleted: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    comments: [],
    content: {
      type: 'doc',
      content: [{ type: 'paragraph' }],
    },
  };

  return [defaultPage];
}

export function savePagesToStorage(pages: NotePage[]): boolean {
  try {
    const userKey = getUserNotesStorageKey();
    localStorage.setItem(userKey, JSON.stringify(pages));
    return true;
  } catch (err) {
    console.error('Erro ao salvar páginas no localStorage:', err);
    return false;
  }
}

export async function syncPagesWithSupabase(localPages: NotePage[]): Promise<NotePage[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const ns = getCurrentUserNamespace();
  const prefix = `${ns}::`;

  try {
    const { data: remoteRows, error } = await supabase
      .from('note_pages')
      .select('*')
      .like('id', `${prefix}%`)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Erro ao buscar note_pages no Supabase:', error.message);
      return null;
    }

    const remoteMap = new Map<string, NotePage>();
    for (const row of remoteRows || []) {
      const localId = fromCloudPageId(ns, row.id) || row.id;
      const localParentId = fromCloudPageId(ns, row.parent_id);

      remoteMap.set(localId, {
        id: localId,
        title: row.title ?? 'Sem título',
        icon: row.icon || '📝',
        cover: row.cover || undefined,
        parentId: localParentId,
        isFavorite: Boolean(row.is_favorite),
        isDeleted: Boolean(row.is_deleted),
        comments: Array.isArray(row.comments) ? row.comments : [],
        content: row.content || { type: 'doc', content: [{ type: 'paragraph' }] },
        createdAt: Number(row.created_at) || Date.now(),
        updatedAt: Number(row.updated_at) || Date.now(),
      });
    }

    if (remoteMap.size === 0 && localPages.length > 0) {
      await pushPagesToSupabase(localPages);
      return localPages;
    }

    const mergedMap = new Map<string, NotePage>(remoteMap);
    const toPush: NotePage[] = [];

    for (const local of localPages) {
      const remote = remoteMap.get(local.id);
      if (!remote || local.updatedAt > remote.updatedAt) {
        mergedMap.set(local.id, local);
        toPush.push(local);
      }
    }

    if (toPush.length > 0) {
      await pushPagesToSupabase(toPush);
    }

    const mergedList = Array.from(mergedMap.values()).sort((a, b) => a.createdAt - b.createdAt);
    savePagesToStorage(mergedList);
    return mergedList;
  } catch (err) {
    console.error('Falha na sincronização com Supabase:', err);
    return null;
  }
}

export async function pushPagesToSupabase(pages: NotePage[]): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase || pages.length === 0) return false;

  const ns = getCurrentUserNamespace();

  try {
    const payload = pages.map((p) => ({
      id: toCloudPageId(ns, p.id),
      title: p.title,
      icon: p.icon || '📝',
      cover: p.cover || null,
      parent_id: p.parentId ? toCloudPageId(ns, p.parentId) : null,
      is_favorite: Boolean(p.isFavorite),
      is_deleted: Boolean(p.isDeleted),
      comments: p.comments || [],
      content: p.content,
      created_at: p.createdAt,
      updated_at: p.updatedAt,
    }));

    const { error } = await supabase
      .from('note_pages')
      .upsert(payload, { onConflict: 'id' });

    if (error) {
      console.error('Erro ao enviar note_pages para Supabase:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('Erro inesperado ao salvar no Supabase:', err);
    return false;
  }
}

export async function deletePageFromSupabase(pageId: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const ns = getCurrentUserNamespace();
  try {
    await supabase.from('note_pages').delete().eq('id', toCloudPageId(ns, pageId));
  } catch (err) {
    console.error('Erro ao excluir página permanentemente no Supabase:', err);
  }
}

export function extractPlainTextFromJSON(node?: JSONContent): string {
  if (!node) return '';
  const parts: string[] = [];

  if (node.text) parts.push(node.text);
  if (node.attrs?.title) parts.push(String(node.attrs.title));
  if (node.attrs?.summary) parts.push(String(node.attrs.summary));
  if (node.attrs?.latex) parts.push(String(node.attrs.latex));
  if (node.attrs?.url) parts.push(String(node.attrs.url));

  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      const childText = extractPlainTextFromJSON(child);
      if (childText) parts.push(childText);
    }
  }

  return parts.join(' ').trim();
}

export function jsonToMarkdown(doc: JSONContent, pageTitle: string): string {
  const lines: string[] = [`# ${pageTitle || 'Sem título'}\n`];

  function serializeInline(nodes?: JSONContent[]): string {
    if (!nodes) return '';
    return nodes
      .map((n) => {
        if (n.type === 'hardBreak') return '\n';
        let t = n.text || '';
        if (n.marks && t) {
          for (const m of n.marks) {
            if (m.type === 'code') t = `\`${t}\``;
            if (m.type === 'bold') t = `**${t}**`;
            if (m.type === 'italic') t = `*${t}*`;
            if (m.type === 'strike') t = `~~${t}~~`;
            if (m.type === 'link' && isSafeLinkUrl(m.attrs?.href)) {
              t = `[${t}](${m.attrs!.href.trim()})`;
            }
          }
        }
        return t;
      })
      .join('');
  }

  function serializeBlockChildrenInline(block?: JSONContent): string {
    if (!block?.content) return '';
    return block.content
      .map((child) =>
        child.type === 'paragraph' || child.type === 'heading'
          ? serializeInline(child.content)
          : extractPlainTextFromJSON(child)
      )
      .filter(Boolean)
      .join(' ');
  }

  function walkBlock(b: JSONContent) {
    switch (b.type) {
      case 'heading': {
        const hashes = '#'.repeat(b.attrs?.level || 1);
        lines.push(`${hashes} ${serializeInline(b.content)}\n`);
        break;
      }
      case 'paragraph':
        lines.push(`${serializeInline(b.content)}\n`);
        break;
      case 'bulletList':
        b.content?.forEach((li) => {
          lines.push(`- ${serializeBlockChildrenInline(li)}`);
        });
        lines.push('');
        break;
      case 'orderedList':
        b.content?.forEach((li, i) => {
          lines.push(`${i + 1}. ${serializeBlockChildrenInline(li)}`);
        });
        lines.push('');
        break;
      case 'taskList':
        b.content?.forEach((ti) => {
          const mark = ti.attrs?.checked ? 'x' : ' ';
          lines.push(`- [${mark}] ${serializeBlockChildrenInline(ti)}`);
        });
        lines.push('');
        break;
      case 'blockquote':
        lines.push(`> ${serializeBlockChildrenInline(b)}\n`);
        break;
      case 'calloutBlock':
        lines.push(`> ${b.attrs?.icon || '💡'} ${serializeBlockChildrenInline(b)}\n`);
        break;
      case 'toggleBlock':
        lines.push(`▸ **${b.attrs?.summary || 'Alternante'}**`);
        b.content?.forEach(walkBlock);
        break;
      case 'codeBlock': {
        const rawCode = b.content?.map((n) => n.text || '').join('\n') || '';
        lines.push(`\`\`\`${b.attrs?.language || ''}\n${rawCode}\n\`\`\`\n`);
        break;
      }
      case 'mathBlock':
        lines.push(`$$\n${b.attrs?.latex || ''}\n$$\n`);
        break;
      case 'bookmarkBlock':
        lines.push(
          `🔗 [${b.attrs?.title || b.attrs?.url || 'Link'}](${b.attrs?.url || ''})\n`
        );
        break;
      case 'horizontalRule':
        lines.push(`---\n`);
        break;
      case 'pageLink':
        lines.push(`📄 **[${b.attrs?.title || 'Subpágina'}]**\n`);
        break;
      default:
        if (b.content) b.content.forEach(walkBlock);
    }
  }

  doc.content?.forEach(walkBlock);
  return lines.join('\n');
}

export function markdownToTiptapJSON(md: string): { title: string; content: JSONContent } {
  const rawLines = md.split(/\r?\n/);
  let title = 'Documento Importado';
  const content: JSONContent[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];

    if (i === 0 && line.startsWith('# ')) {
      title = line.replace(/^#\s+/, '').trim() || 'Documento Importado';
      continue;
    }

    if (line.startsWith('#### ')) {
      const textContent = createTextContent(line.slice(5).trim());
      content.push({
        type: 'heading',
        attrs: { level: 4 },
        ...(textContent.length > 0 ? { content: textContent } : {}),
      });
    } else if (line.startsWith('### ')) {
      const textContent = createTextContent(line.slice(4).trim());
      content.push({
        type: 'heading',
        attrs: { level: 3 },
        ...(textContent.length > 0 ? { content: textContent } : {}),
      });
    } else if (line.startsWith('## ')) {
      const textContent = createTextContent(line.slice(3).trim());
      content.push({
        type: 'heading',
        attrs: { level: 2 },
        ...(textContent.length > 0 ? { content: textContent } : {}),
      });
    } else if (line.startsWith('# ')) {
      const textContent = createTextContent(line.slice(2).trim());
      content.push({
        type: 'heading',
        attrs: { level: 1 },
        ...(textContent.length > 0 ? { content: textContent } : {}),
      });
    } else if (/^-\s\[([ xX])\](\s|$)/.test(line)) {
      const checked = /^-\s\[[xX]\]/.test(line);
      const text = line.replace(/^-\s\[[ xX]\]\s?/, '');
      appendListItem(content, 'taskList', {
        type: 'taskItem',
        attrs: { checked },
        content: [createParagraphNode(createTextContent(text))],
      });
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      const text = line.slice(2);
      appendListItem(content, 'bulletList', {
        type: 'listItem',
        content: [createParagraphNode(createTextContent(text))],
      });
    } else if (/^\d+\.\s/.test(line)) {
      const text = line.replace(/^\d+\.\s/, '');
      appendListItem(content, 'orderedList', {
        type: 'listItem',
        content: [createParagraphNode(createTextContent(text))],
      });
    } else if (line.trim() === '---') {
      content.push({ type: 'horizontalRule' });
    } else if (line.startsWith('> ')) {
      const text = line.slice(2);
      content.push({
        type: 'blockquote',
        content: [createParagraphNode(createTextContent(text))],
      });
    } else if (line.trim() !== '') {
      content.push(createParagraphNode(createTextContent(line)));
    }
  }

  if (content.length === 0) {
    content.push({ type: 'paragraph' });
  }

  return { title, content: { type: 'doc', content } };
}
