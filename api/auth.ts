import {
    getServiceSupabase,
    normalizeUsername,
    hashPassword,
    verifyPassword,
    signSessionToken,
  } from './lib/server.js';
  
  export default async function handler(req: any, res: any) {
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método não permitido.' });
    }
  
    const db = getServiceSupabase();
    if (!db) {
      return res.status(503).json({
        error: 'Variáveis de servidor SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY não configuradas.',
      });
    }
  
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const mode = body.mode === 'register' ? 'register' : 'login';
    const rawUsername = String(body.username || '').trim();
    const normalizedUser = normalizeUsername(rawUsername);
    const password = String(body.password || '');
  
    if (!normalizedUser || !password) {
      return res.status(400).json({ error: 'Preencha usuário e senha.' });
    }
  
    if (normalizedUser.length < 2 || normalizedUser.length > 40) {
      return res.status(400).json({ error: 'Nome de usuário inválido.' });
    }
  
    if (password.length < 4) {
      return res.status(400).json({ error: 'A senha deve ter pelo menos 4 caracteres.' });
    }
  
    try {
      if (mode === 'register') {
        const { data: existing, error: lookupErr } = await db
          .from('app_users')
          .select('username')
          .eq('username', normalizedUser)
          .maybeSingle();
  
        if (lookupErr) {
          return res.status(500).json({ error: 'Erro ao consultar usuários.' });
        }
  
        if (existing) {
          return res.status(409).json({
            error: 'Este nome de usuário já está em uso. Escolha outro ou faça login.',
          });
        }
  
        const passwordHash = hashPassword(password);
        const { error: insertErr } = await db.from('app_users').insert({
          username: normalizedUser,
          display_name: rawUsername,
          password: passwordHash,
          created_at: Date.now(),
        });
  
        if (insertErr) {
          return res.status(500).json({ error: 'Erro ao cadastrar usuário.' });
        }
  
        const token = signSessionToken(normalizedUser, rawUsername);
        return res.status(201).json({
          token,
          user: { username: normalizedUser, name: rawUsername },
        });
      }
  
      const { data: remoteUser, error: userErr } = await db
        .from('app_users')
        .select('username, display_name, password')
        .eq('username', normalizedUser)
        .maybeSingle();
  
      if (userErr) {
        return res.status(500).json({ error: 'Erro ao verificar credenciais.' });
      }
  
      if (!remoteUser) {
        return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
      }
  
      const check = verifyPassword(password, String(remoteUser.password || ''));
      if (!check.valid) {
        return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
      }
  
      if (check.needsUpgrade) {
        await db
          .from('app_users')
          .update({ password: hashPassword(password) })
          .eq('username', normalizedUser);
      }
  
      const displayName = String(remoteUser.display_name || remoteUser.username);
      const token = signSessionToken(remoteUser.username, displayName);
  
      return res.status(200).json({
        token,
        user: { username: remoteUser.username, name: displayName },
      });
    } catch {
      return res.status(500).json({ error: 'Erro interno na autenticação.' });
    }
  }
  