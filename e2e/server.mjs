/**
 * Sobe o SyncTasks para os roteiros de tela: apaga o banco de teste, liga a equipe de exemplo
 * (senha nerus2026) e inicia o servidor já compilado (rode "npm run build" antes).
 */
import pg from 'pg';

const url = process.env.E2E_DATABASE_URL ?? 'postgres://nerus:nerus@localhost:5432/nerus_e2e';
const admin = new pg.Client({ connectionString: url.replace(/\/[^/]+$/, '/postgres') });
await admin.connect();
const name = new URL(url).pathname.slice(1);
const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
if (!exists.rowCount) await admin.query(`CREATE DATABASE "${name}"`);
await admin.end();

const db = new pg.Client({ connectionString: url });
await db.connect();
await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
await db.end();

process.env.DATABASE_URL = url;
process.env.SEED_DEMO = 'true';
// Item 132: o bloco “Tarefas parecidas” aparece para a Renata (sem chave da Anthropic, só avisa que falta ligar).
process.env.TAREFAS_PARECIDAS_EMAILS ??= 'renata@nerus.com.br';
// Item 134: o chat aparece para a Marina; os roteiros trocam a resposta do Claude por uma falsa (page.route).
process.env.CHAT_EMAILS ??= 'marina@nerus.com.br';
delete process.env.ANTHROPIC_API_KEY;
process.env.PORT = process.env.E2E_PORT ?? '3100';
process.env.HOST = '127.0.0.1';
process.env.APP_URL = `http://127.0.0.1:${process.env.PORT}`;
await import('../apps/api/dist/src/server.js');
