import {
    getServiceSupabase,
    extractBearerToken,
    verifySessionToken,
  } from './lib/server.js';
  
  const ALLOWED_FINANCIAL_KEYS = new Set([
    'pf_transactions',
    'pf_budgets',
    'pf_receivables',
    'pf_categories',
    'pf_investments',
  ]);
  
  export default async function handler(req: any, res: any) {
    const token = extractBearerToken(req);
    const session = verifySessionToken(token);
  
    if (!session) {
      return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    }
  
    const db = getServiceSupabase();
    if (!db) {
      return res.status(503).json({
        error: 'Variáveis de servidor SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY não configuradas.',
      });
    }
  
    const ns = session.username;
    const prefix = `${ns}::`;
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const scope = String(req.query?.scope || body.scope || 'all');
  
    try {
      if (req.method === 'GET') {
        const result: Record<string, any> = {};
  
        if (scope === 'all' || scope === 'finance') {
          const { data: finRows, error: finErr } = await db
            .from('financial_storage')
            .select('storage_key, data, updated_at')
            .like('storage_key', `${prefix}%`);
  
          if (finErr) {
            return res.status(500).json({ error: 'Erro ao ler dados financeiros.' });
          }
  
          result.finance = (finRows || []).map((r) => ({
            key: r.storage_key.slice(prefix.length),
            data: r.data,
            updatedAt: Number(r.updated_at) || 0,
          }));
        }
  
        if (scope === 'all' || scope === 'notes') {
          const { data: noteRows, error: noteErr } = await db
            .from('note_pages')
            .select('*')
            .like('id', `${prefix}%`)
            .order('created_at', { ascending: true });
  
          if (noteErr) {
            return res.status(500).json({ error: 'Erro ao ler páginas de notas.' });
          }
  
          result.notes = (noteRows || []).map((row) => ({
            id: String(row.id).startsWith(prefix) ? String(row.id).slice(prefix.length) : row.id,
            title: row.title ?? 'Sem título',
            icon: row.icon || '📝',
            cover: row.cover || undefined,
            parentId:
              row.parent_id && String(row.parent_id).startsWith(prefix)
                ? String(row.parent_id).slice(prefix.length)
                : row.parent_id || null,
            isFavorite: Boolean(row.is_favorite),
            isDeleted: Boolean(row.is_deleted),
            comments: Array.isArray(row.comments) ? row.comments : [],
            content: row.content || { type: 'doc', content: [{ type: 'paragraph' }] },
            createdAt: Number(row.created_at) || Date.now(),
            updatedAt: Number(row.updated_at) || Date.now(),
          }));
        }
  
        return res.status(200).json(result);
      }
  
      if (req.method === 'POST') {
        const action = String(body.action || 'upsert');
  
        if (action === 'reset_finance') {
          const keysToReset = ['pf_transactions', 'pf_receivables', 'pf_budgets', 'pf_investments'];
          const now = Date.now();
          const payload = keysToReset.map((k) => ({
            storage_key: `${prefix}${k}`,
            data: [],
            updated_at: now,
          }));
  
          const { error } = await db
            .from('financial_storage')
            .upsert(payload, { onConflict: 'storage_key' });
  
          if (error) {
            return res.status(500).json({ error: 'Erro ao zerar dados financeiros.' });
          }
          return res.status(200).json({ ok: true });
        }
  
        if (action === 'delete_note') {
          const noteId = String(body.noteId || '').trim();
          if (!noteId) {
            return res.status(400).json({ error: 'noteId obrigatório.' });
          }
          const { error } = await db
            .from('note_pages')
            .delete()
            .eq('id', `${prefix}${noteId}`);
  
          if (error) {
            return res.status(500).json({ error: 'Erro ao excluir nota.' });
          }
          return res.status(200).json({ ok: true });
        }
  
        if (Array.isArray(body.financeItems) && body.financeItems.length > 0) {
          const validRows = body.financeItems
            .filter((item: any) => ALLOWED_FINANCIAL_KEYS.has(String(item?.key || '')))
            .map((item: any) => ({
              storage_key: `${prefix}${String(item.key)}`,
              data: item.data ?? [],
              updated_at: Number(item.updatedAt) || Date.now(),
            }));
  
          if (validRows.length > 0) {
            const { error } = await db
              .from('financial_storage')
              .upsert(validRows, { onConflict: 'storage_key' });
  
            if (error) {
              return res.status(500).json({ error: 'Erro ao salvar dados financeiros.' });
            }
          }
        }
  
        if (Array.isArray(body.notes) && body.notes.length > 0) {
          const noteRows = body.notes.map((p: any) => ({
            id: `${prefix}${String(p.id)}`,
            title: String(p.title ?? 'Sem título'),
            icon: String(p.icon || '📝'),
            cover: p.cover ? String(p.cover) : null,
            parent_id: p.parentId ? `${prefix}${String(p.parentId)}` : null,
            is_favorite: Boolean(p.isFavorite),
            is_deleted: Boolean(p.isDeleted),
            comments: Array.isArray(p.comments) ? p.comments : [],
            content: p.content || { type: 'doc', content: [{ type: 'paragraph' }] },
            created_at: Number(p.createdAt) || Date.now(),
            updated_at: Number(p.updatedAt) || Date.now(),
          }));
  
          const { error } = await db
            .from('note_pages')
            .upsert(noteRows, { onConflict: 'id' });
  
          if (error) {
            return res.status(500).json({ error: 'Erro ao salvar páginas de notas.' });
          }
        }
  
        return res.status(200).json({ ok: true });
      }
  
      return res.status(405).json({ error: 'Método não permitido.' });
    } catch {
      return res.status(500).json({ error: 'Erro interno ao processar dados.' });
    }
  }
  