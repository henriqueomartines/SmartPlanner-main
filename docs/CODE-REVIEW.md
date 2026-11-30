# Revisão de Código — Correções e Melhorias (v3.0)

Registro dos 20 achados da revisão de código e de como cada um foi resolvido. Todos têm teste automatizado.

**Testes:** `npm test` (unitários, servidor, migração) + `npm run test:e2e` (navegador real).

## 🔴 Bugs confirmados

| # | Problema | Correção | Teste |
| :- | :--- | :--- | :--- |
| 1 | "Estudar cálculo 1h30" virava horário fixo às 01:30 | Horário só com marcador ("às", "@", "das") ou `HH:MM`; o trecho do horário é removido antes de extrair a duração ("às 9h" ≠ 9 horas) | `improvements.test.js` (RN-06), E2E "Captura rápida" |
| 2 | ID malicioso em JSON importado executava código | IDs validados e regenerados (`validation.js`), validação estrita no servidor (400), eventos delegados por `data-action` (dados nunca viram código) e CSP sem `'unsafe-inline'` | `improvements.test.js`, `server.test.js`, E2E "JSON malicioso" |
| 3 | Agendamento colocava tarefa sobre atividade concluída | Concluídas com horário ocupam o dia (agendamento e conflito) | `improvements.test.js` (RN-02) |
| 4 | XP inflado ao editar tarefa concluída; ✓ do cronômetro dava 1 min grátis | Histórico de eventos de XP gravado na conclusão; foco só conta minutos inteiros | `improvements.test.js` (XP), E2E "editar NÃO altera o XP", "sessão < 1 min" |
| 5 | Palavra-chave casava no meio de outra ("contatos" → Pessoal) | Palavra inteira com plural opcional, frase mais longa primeiro, contagem por categoria | `improvements.test.js` (RN-06) |

## 🟠 Integridade de dados

| # | Problema | Correção | Teste |
| :- | :--- | :--- | :--- |
| 6 | Falha ao salvar aparecia como "Sincronizado" | `res.ok` conferido; selo com estados Salvando/Sincronizado/Offline/Falha/Conflito | E2E "Persistência", "Offline" |
| 7 | Alterações offline eram sobrescritas pelo servidor | Marcação de pendência + `decideSync`: envia as locais se o servidor não mudou, senão pergunta ao usuário | `improvements.test.js` (sincronização), E2E "Offline" |
| 8 | Duas abas: a última apagava a outra | Revisão otimista (HTTP 409) com diálogo de escolha + sincronização entre abas (evento `storage`) | `server.test.js` (409), E2E "entre abas", "Conflito" |
| 9 | "Restaurar Demo" e "Importar" sem confirmação | Diálogo de confirmação (com "Exportar e restaurar"; importar oferece Substituir ou Adicionar) | E2E "Restaurar Demo pede confirmação" |
| 10 | Slider gravava o banco a cada passo | Gravação só ao soltar (`change`) + envio ao servidor agrupado (debounce) e gravação incremental por tarefa | `server.test.js` (incremental) |

## 🟡 Funcionalidade e coerência com o artigo

| # | Problema | Correção | Teste |
| :- | :--- | :--- | :--- |
| 11 | Score exibido ≠ Equação (1) | Ajuste por foco desligado por padrão (migração inclusa); quando ligado, aparece separado: "RN-01: 24,00 (+0,58 ajuste de foco)" | `server.test.js` (padrão), `domain.test.js` (RN-01) |
| 12 | Sem conceito de data; "hoje" contava tudo | `scheduledDate` e `completedAt`; navegação por dia; "Concluídas Hoje", "concluída(s) hoje", "3 no mesmo dia" e "3 dias seguidos" reais | `improvements.test.js`, E2E "Agenda por dia" |
| 13 | Cronômetro atrasava em segundo plano e sumia ao recarregar | Contagem pelo horário de término; estado salvo; som e notificação ao fim | E2E "Cronômetro sobrevive a recarregar" |
| 14 | Transição só entre tarefas flexíveis | Aplicada também antes/depois de compromissos fixos e concluídas | `improvements.test.js` (transição) |
| 15 | IDs `Date.now()` podiam colidir | UUID v4 (`crypto.randomUUID`) | `improvements.test.js` (IDs) |

## 🔵 Qualidade e manutenção

| # | Problema | Correção |
| :- | :--- | :--- |
| 16 | `app.js` monolítico com 60+ `onclick` | Dividido em `core.js`, `views/*.js`, `modals.js`, `timer.js`, `app.js`; delegação de eventos; zero handlers inline (verificado por teste) |
| 17 | Dados de demonstração duplicados | Fonte única `src/domain/demoData.js` (servidor e navegador) |
| 18 | Tailwind em runtime (≈400 KB, aviso de produção) | CSS compilado (≈34 KB) em `vendor/tailwind/app.css`; o app continua sem `npm install` |
| 19 | Código morto e padrões inconsistentes | Tabela `focus_sessions` removida (foco vai para `xp_events`); padrões de urgência/importância unificados; `uid()` documentado |
| 20 | Faltavam testes nas camadas frágeis | De 15 para 45 testes unitários/servidor e 26 cenários E2E (consentimento, importação, XP, agenda, cronômetro, .ics, abas, conflito, offline, PWA, acessibilidade, responsivo, CSP) |

## Extras entregues junto

- **Exportação iCalendar (.ics)** do dia ou de toda a agenda (trabalho futuro do artigo).
- **PWA** instalável com ícones, funcionamento offline e notificação de fim de foco; o cache não guarda dados (LGPD).
- **Migração automática** de bancos antigos (colunas novas, chave composta em subtarefas, histórico de XP reconstruído).
- **Retenção automática** opcional na Central de Privacidade.
- Banco esvaziado pelo usuário **não** volta a receber a demonstração sozinho.
- Editar uma atividade flexível já agendada mantém o horário (antes ele era apagado).
- Sugestão de horário livre respeita o almoço configurado (antes era fixo em 12h–13h).
