# SmartPlanner — Conformidade com a LGPD (Lei nº 13.709/2018)

> Documento técnico de adequação. A versão voltada ao usuário está em [`privacidade.html`](../privacidade.html).

## 1. Contexto

O SmartPlanner é uma agenda **local** (RNF-03: privacidade integral na camada cliente). Não há contas, nuvem ou
integração com IA externa. Os dados ficam no `localStorage` do navegador e, opcionalmente, em `smartplanner.db`
(SQLite) no mesmo computador.

Quem usa o aplicativo só para si, de forma particular e sem fins econômicos, está fora do escopo da LGPD (Art. 4º, I).
Ainda assim, o sistema foi adequado para que possa ser oferecido por uma **instituição de ensino**, que nesse caso
seria a controladora.

**Responsável pelo software / encarregado (Art. 41):** Henrique de Lima — henrique.omartines@gmail.com.

## 2. Inventário de dados (Art. 37: registro das operações de tratamento)

| Dado | Categoria | Finalidade | Base legal | Local | Retenção |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Nome de usuário | Pessoal (escolhido pelo titular; não precisa ser o nome real) | Identificar a conta | Consentimento | SQLite local | Até a exclusão da conta |
| Senha (hash scrypt com sal), hashes dos códigos de recuperação | Credencial — nunca armazenada em texto | Autenticação e recuperação sem e-mail | Consentimento | SQLite local | Até a exclusão da conta |
| Sessões (hash do token, datas) e tentativas malsucedidas | Segurança | Manter o login; bloquear força bruta | Consentimento / segurança (Art. 46) | SQLite local + cookie HttpOnly | 7 dias sem uso, máx. 30 dias; apagadas ao sair |
| Título, descrição, categoria, prazo, duração, urgência, importância | Pessoal (texto livre pode conter qualquer informação) | Agenda, Score RN-01, Matriz RN-03 | Consentimento (Art. 7º, I) | localStorage + SQLite local | Até exclusão pelo titular ou retenção automática |
| Subtarefas, dia/horário agendados, minutos de foco, conclusão e data de conclusão | Pessoal (hábitos e rotina) | Time-blocking RN-02, progresso RN-04, estatísticas do dia | Consentimento | localStorage + SQLite local | Idem |
| Histórico de XP (ID do evento, tipo, ID da tarefa, pontos, data/hora) | Pseudonimizado: **sem títulos** | Pontuação, conquistas, sequência de dias | Consentimento | localStorage + SQLite local | Até exclusão total |
| Preferências de agenda (expediente, almoço, energia, retenção) | Pessoal | Agendamento automático e retenção | Consentimento | localStorage + SQLite local | Até exclusão total |
| Preferências de tema/acessibilidade e cronômetro em andamento | Não identificável | Exibir a interface | Necessário ao funcionamento | localStorage | Até limpeza do navegador |
| Registro de consentimento | Prova do consentimento | Art. 8º, §2º | Obrigação legal (Art. 7º, II) | localStorage | Até revogação |

**Não são coletados:** nome, e-mail, CPF, IP, geolocalização, cookies de rastreamento ou identificadores de dispositivo.

**Dados sensíveis (Art. 11):** o sistema não pede dados sensíveis. Como a descrição é texto livre, a interface avisa
o usuário para não registrar informações de saúde, religião, opinião política etc. (aviso de consentimento e dica no
campo de descrição).

## 3. Mapeamento artigo → implementação

| Artigo | Requisito | Implementação | Arquivo |
| :--- | :--- | :--- | :--- |
| 6º, I–III | Finalidade, adequação, necessidade | Nenhum campo de identificação; histórico de XP sem títulos; retenção automática opcional | `validation.js`, `gamification.js`, `calendar.js` |
| 6º, VI / 9º | Transparência | Aviso no 1º acesso, Política de Privacidade, painel com o que é armazenado | `index.html`, `privacidade.html` |
| 7º, I / 8º | Consentimento livre, informado, inequívoco | Caixa obrigatória no cadastro da conta (registrada na conta, com versão e data); no modo local, aviso "Li e aceito" / "Não aceito"; sem aceite, nada é gravado | `server/server.js`, `src/ui/core.js` |
| 8º, §2º | Prova do consentimento | `smartplanner_lgpd_consent` com versão, data/hora e finalidades | `repository.js` → `saveConsent()` |
| 8º, §5º | Revogação | "Revogar consentimento e apagar tudo" (também revoga em outras abas abertas) | `modals.js`, `repository.js` |
| 8º, §6º | Mudança de finalidade | `PRIVACY_POLICY_VERSION`: se mudar, o consentimento é pedido de novo | `repository.js` |
| 15 / 16 | Término do tratamento | Exclusão automática de concluídas após 30/90/180/365 dias (escolha do titular) | `calendar.js` → `purgeExpiredTasks()` |
| 18, I–II | Confirmação e acesso | Painel com contagens (atividades, subtarefas, eventos de XP) e locais | `modals.js` → `openPrivacyCenter()` |
| 18, III | Correção | Edição de qualquer atividade | interface |
| 18, V | Portabilidade | JSON v3 com atividades, configurações, histórico de XP e consentimento | `repository.js` → `exportToJson()` |
| 18, VI | Eliminação | `DELETE /api/account` (exige a senha): conta, sessões e dados apagados com `secure_delete` + `VACUUM` + `wal_checkpoint(TRUNCATE)`; no modo local, limpeza do localStorage | `server/db.js` → `deleteUser()` |
| 46 (contas) | Segurança das credenciais | scrypt, cookie HttpOnly/SameSite=Strict, bloqueio após 5 erros, sessões com expiração, isolamento por `user_id`, nenhum dado pessoal no navegador com conta | `server/auth.js`, `docs/AUTENTICACAO.md` |
| 18, VII | Informação sobre compartilhamento | Não há compartilhamento (painel e política) | `privacidade.html` |
| 33 | Transferência internacional | Nenhuma: bibliotecas e fontes servidas de `vendor/`; o cache do PWA guarda só arquivos do programa | `index.html`, `sw.js` |
| 46 | Segurança | Ver seção 4 | `server/server.js`, `validation.js` |
| 48 | Comunicação de incidente | Procedimento na seção 5 | este documento |

## 4. Medidas de segurança (Art. 46)

| Ameaça | Medida |
| :--- | :--- |
| Acesso pela rede local (Wi-Fi da faculdade) | Servidor escuta apenas em `127.0.0.1` (`HOST` configurável) |
| Download do banco pelo navegador | Lista de arquivos públicos (`index.html`, `privacidade.html`, `manifest`, `sw.js`, `src/`, `vendor/`, `icons/`), com normalização do caminho antes da checagem |
| Outro site lendo a agenda | Sem CORS: o navegador bloqueia a leitura por outras origens |
| Outro site alterando/apagando (CSRF) | Verificação de `Origin` e exigência de `Content-Type: application/json` |
| DNS rebinding | Cabeçalho `Host` precisa ser `localhost`, `127.0.0.1` ou `[::1]` (421 caso contrário) |
| **Injeção de código (XSS)** via arquivo importado | IDs validados (`^[A-Za-z0-9_-]{1,64}$`) e regenerados se inválidos; horários e datas validados; textos sempre escapados; **CSP estrita** `script-src 'self'; style-src 'self'` — nenhum handler, script ou estilo inline existe no app |
| Dados adulterados chegando ao banco | Validação estrita no servidor (HTTP 400) antes de gravar |
| Clickjacking, vazamento de referer | `frame-ancestors 'none'`, `X-Frame-Options`, `Referrer-Policy: no-referrer`, `nosniff`, `Permissions-Policy` |
| Perda de dados por concorrência | Revisão otimista (HTTP 409) e escolha explícita do usuário; sincronização entre abas |
| Vazamento de detalhes internos | Mensagem genérica; detalhe só no terminal local |
| Recuperação forense de dados apagados | `secure_delete` + `VACUUM` + truncamento do WAL (coberto por teste) |
| Testes apagando dados reais | Testes usam banco temporário (`SMARTPLANNER_DB_PATH`) |
| Banco versionado no Git | `*.db`, `*.db-wal`, `*.db-shm` e exportações no `.gitignore` |

## 5. Incidentes de segurança (Art. 48)

Como os dados não saem do computador do usuário, um incidente tem origem local (computador perdido, malware ou
arquivo exportado compartilhado por engano). Se uma instituição atuar como controladora:

1. Registrar data, hora, natureza dos dados e titulares afetados.
2. Avaliar o risco (dados sensíveis na descrição livre aumentam a gravidade).
3. Comunicar a ANPD e os titulares em prazo razoável (referência da Resolução CD/ANPD nº 15/2024: 3 dias úteis).
4. Orientar o titular a usar "Apagar todos os meus dados" e a trocar as credenciais do computador.

## 6. Pendências do controlador

- [x] Identificar o responsável e o contato do encarregado (Art. 41).
- [x] CSP sem `'unsafe-inline'` (Tailwind compilado e eventos delegados).
- [ ] Se for distribuído por uma instituição, revisar a base legal e incluir a política institucional.

## 7. Como verificar

```bash
npm test          # tests/lgpd.test.js e tests/server.test.js: eliminação, arquivos protegidos, cabeçalhos,
                  # CSRF, DNS rebinding, CSP estrita, validação, ausência de CDNs
npm run test:e2e  # no navegador: consentimento, importação maliciosa, eliminação, PWA sem dados em cache
```
