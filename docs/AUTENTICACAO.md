# SmartPlanner — Contas de Usuário (login e senha)

Disponível quando o app é aberto pelo servidor local (`iniciar.bat` / `npm start`). Cada pessoa tem a própria
conta e a própria agenda no mesmo banco SQLite. Abrindo o `index.html` direto (sem servidor), o app continua no
**modo local**, sem conta, como antes (RNF-03).

## Fluxos

| Fluxo | Como funciona |
| :--- | :--- |
| **Criar conta** | Usuário (3–32 caracteres, sem precisar de nome real), senha, confirmação e aceite da Política de Privacidade. Mostra **8 códigos de recuperação** (uma única vez), com opção de baixar ou copiar. |
| **Primeira conta** | Recebe os dados que já existiam no computador (versões sem login). As demais começam com os exemplos fictícios ou vazias. |
| **Entrar / Sair** | Login com usuário e senha; "Sair" encerra a sessão no servidor e avisa as outras abas. |
| **Esqueci a senha** | Usuário + um código de recuperação + nova senha. O código é consumido, as sessões antigas são encerradas e a pessoa já entra. |
| **Minha conta** | Trocar senha (exige a atual; encerra as outras sessões), gerar novos códigos (exige a senha), sair. |
| **Excluir conta** | Na Central de Privacidade, com confirmação da senha: apaga conta, sessões e todos os dados, com `secure_delete` + `VACUUM` (LGPD Art. 18, VI). |
| **Sessão expirada** | O app pede a senha de novo **sem perder** o que foi feito na aba; ao entrar, as alterações pendentes são enviadas. |

## Decisões de segurança

| Ameaça | Medida | Onde |
| :--- | :--- | :--- |
| Vazamento do arquivo `.db` | Senhas com **scrypt** (N=32768, r=8, p=1, sal de 16 bytes, chave de 64 bytes); tokens de sessão e códigos de recuperação guardados só como **SHA-256** | `server/auth.js` |
| Adivinhação de senha (força bruta) | Bloqueio de 15 min após 5 erros; regras mínimas (8+ caracteres, sem o usuário, recusa de senhas comuns); scrypt torna cada tentativa cara | `server/server.js` → `authenticate()` |
| Descobrir quais usuários existem | Mesma mensagem e mesmo tempo de resposta para usuário inexistente (hash "de mentira") e o mesmo bloqueio na 5ª tentativa | `server/server.js` |
| Roubo de sessão por script (XSS) | Cookie `HttpOnly` (JavaScript não lê) + CSP estrita sem scripts inline | `server/auth.js`, `server/server.js` |
| Ataque de outro site (CSRF) | Cookie `SameSite=Strict` + verificação de `Origin` + exigência de JSON | `server/server.js` |
| Fixação de sessão | Token novo a cada login; o anterior é encerrado | rota `POST /api/auth/login` |
| Sessão esquecida aberta | Expira após 7 dias sem uso e, no máximo, 30 dias | `getSessionUser()` |
| Senha trocada/recuperada | Todas as outras sessões são encerradas | rotas de troca e recuperação |
| Outra pessoa no mesmo computador | Com conta, **nenhum dado pessoal fica no navegador** (só em memória e no banco); o cronômetro em andamento é separado por conta | `src/storage/repository.js` |
| Acesso a dados de outra conta | Todas as tabelas têm `user_id` e todas as consultas filtram pela conta da sessão; chaves compostas `(user_id, id)` | `server/db.js`, `database/schema.sql` |

O cookie não usa a flag `Secure` porque o servidor roda em `http://localhost` (contexto local, sem rede). Se um
dia o app for publicado em rede, será preciso HTTPS e a flag `Secure`.

## API

| Método e rota | Login? | Descrição |
| :--- | :---: | :--- |
| `GET /api/auth/status` | não | Sessão atual, se há contas e se há dados antigos aguardando a primeira conta |
| `POST /api/auth/register` | não | `{ username, password, consent: true, withDemo }` → cria conta, sessão e códigos |
| `POST /api/auth/login` | não | `{ username, password }` |
| `POST /api/auth/recover` | não | `{ username, recoveryCode, newPassword }` |
| `POST /api/auth/logout` | — | Encerra a sessão |
| `POST /api/auth/change-password` | sim | `{ currentPassword, newPassword }` |
| `POST /api/auth/recovery-codes` | sim | `{ password }` → 8 novos códigos |
| `GET /api/account` | sim | Dados públicos da conta |
| `POST /api/account/consent` | sim | Renova o consentimento quando a política muda |
| `DELETE /api/account` | sim | `{ password }` → exclui conta e dados |
| `GET/PUT /api/state`, `POST /api/schedule`, `POST /api/reset-demo` | sim | Dados da agenda **da conta logada** |

## Migração

Bancos das versões anteriores (sem login) são convertidos automaticamente para o esquema multiusuário (v4).
Os dados existentes ficam reservados e passam para a **primeira conta criada** — a tela de cadastro avisa isso.

## Testes

- `tests/auth.test.js` (18 testes): validação, hash, cookies, mensagens iguais, bloqueio, isolamento, logout,
  troca e recuperação de senha, códigos, expiração, exclusão da conta sem resíduos e CSRF.
- `tests/server.test.js`: migração v1 e v3 → v4 (primeira conta assume os dados).
- `npm run test:e2e`: cadastro, códigos, sair/entrar, sessão expirada sem perder alterações, recuperação,
  isolamento entre duas contas em navegadores separados, nenhum dado no navegador, exclusão da conta e modo local.
