# SmartPlanner v3 — Agenda Inteligente de Produtividade (Determinística)

Implementação do projeto acadêmico **"Desenvolvimento de uma Agenda Inteligente Determinística para Gestão do
Tempo Acadêmico Baseada em Regras de Priorização e Time-Blocking"**: priorização por fórmula explícita (RN-01),
Matriz de Eisenhower, agendamento automático em blocos, planos de estudo e gamificação, **sem IA externa e
100% no computador do usuário**.

---

## Como executar

| Modo | Como | Persistência |
| :--- | :--- | :--- |
| **Com contas (recomendado)** | duplo clique em `iniciar.bat` ou `npm start` → <http://localhost:3000> → criar conta / entrar | SQLite (`smartplanner.db`), uma agenda por conta |
| **100% offline, sem conta (RNF-03)** | abrir `index.html` direto no navegador | Navegador (LocalStorage) |
| **Instalado (PWA)** | no modo com contas, use "Instalar app" no navegador | igual ao modo com contas |

Na primeira vez com o servidor, crie a sua conta: ela recebe automaticamente as atividades que já existiam no
computador. Guarde os **códigos de recuperação** mostrados no cadastro (são a única forma de redefinir a senha).
Detalhes: [`docs/AUTENTICACAO.md`](docs/AUTENTICACAO.md).

Requisito: **Node.js 22.13+** (usa o módulo nativo `node:sqlite`, disponível sem flags a partir dessa versão). Não é preciso `npm install` para usar o app:
o CSS já vem compilado em `vendor/`.

### Testes

```bash
npm test          # 64 testes: regras de negócio, contas, LGPD, servidor, migração e melhorias
npm run test:e2e  # 33 cenários no navegador real (Chrome/Edge headless)
npm run lint      # análise estática (ESLint)
npm run test:all  # lint + testes + E2E
```

Os testes usam **banco temporário** e nunca tocam no `smartplanner.db` com os seus dados.

### Desenvolvimento

```bash
npm install          # ferramentas de desenvolvimento (Tailwind CLI e ESLint)
npm run build:css    # gera vendor/tailwind/app.css a partir das classes usadas
npm run build:icons  # gera os ícones PNG do PWA a partir dos SVGs
npm run dev          # servidor com recarga automática
```

---

## Modelo Matemático e Regras de Negócio (RN-01 a RN-07)

| Código | Regra | Especificação implementada | Arquivo |
| :--- | :--- | :--- | :--- |
| **RN-01** | **Score de Prioridade** | $\text{Score} = (U \times 0,4) + (I \times 0,4) + \left(\frac{100}{\text{Dias} + 1} \times 0,2\right)$; vencido → fator 100. É exatamente a Equação (1) do artigo. Um ajuste opcional por nível de foco pode ser ligado na barra lateral (desligado por padrão) e é exibido separado. | `src/domain/scoring.js` |
| **RN-02** | **Time-Blocking** | *First-Fit Decreasing* por Score nos intervalos livres **do dia escolhido**, respeitando compromissos fixos, atividades concluídas, almoço e o tempo de transição entre atividades. | `src/domain/scheduler.js` |
| **RN-03** | **Matriz de Eisenhower** | Quadrantes Q1–Q4 com corte em **3,5** para urgência e importância. | `src/domain/scoring.js` |
| **RN-04** | **Progresso por Subtarefas** | Percentual = concluídas ÷ total; 100% conclui a atividade. | `src/domain/scoring.js`, `gamification.js` |
| **RN-05** | **Prevenção de Conflitos** | Interseção $[S_1, E_1) \cap [S_2, E_2) \neq \emptyset$ no mesmo dia (inclusive com atividades concluídas), com sugestão do próximo horário livre. | `src/domain/scheduler.js` |
| **RN-06** | **Categorização Heurística** | Palavras-chave como palavra inteira, frase mais longa tem precedência e vence a categoria com mais ocorrências. Duração ("90min", "1h30") e horário só com marcador ("às 14h", "@ 8:00") ou "HH:MM". | `src/domain/heuristics.js` |
| **RN-07** | **Planos de Estudo** | Pomodoro (4×25 + pausas), Feynman (45/30/30) e Intercalado (2 matérias, 40+10). | `src/domain/studyPlans.js` |

---

## Funcionalidades

- **Contas de usuário**: cada pessoa com usuário e senha e a própria agenda; senha com hash scrypt, bloqueio após
  tentativas erradas, recuperação por códigos de uso único (sem e-mail), troca de senha e exclusão da conta.
- **Modo Apresentação** (botão "Apresentação" ou tecla `P`): tour guiado em 16 passos que demonstra o sistema
  funcionando de verdade (captura rápida, Score, subtarefas, Matriz, organização do dia, conflito, acessibilidade
  e LGPD). Avança com `→`/`PageDown` (funciona com passador de slides) e, no final, oferece restaurar os dados
  exatamente como estavam.
- **Agenda por dia**: navegação entre dias, "Organizar" só afeta o dia escolhido, compromissos fixos com data.
- **Gamificação justa**: XP registrado em um histórico de eventos no momento da conquista (editar uma
  atividade concluída não altera o XP); conquistas por dia reais ("3 no mesmo dia", "3 dias seguidos").
- **Cronômetro de foco confiável**: conta pelo horário real (não atrasa em segundo plano), sobrevive à recarga,
  avisa com som e notificação e só conta minutos inteiros.
- **Exportação iCalendar (.ics)** para Google Agenda, Outlook ou Apple Calendário (trabalho futuro do artigo).
- **PWA** instalável, com funcionamento offline.
- **Sincronização robusta**: gravação local imediata, envio ao servidor confirmado, controle de revisão (409),
  alterações offline enviadas quando o servidor volta e sincronização entre abas.
- **Importar/Exportar JSON** com validação completa e opção de substituir ou adicionar; ações destrutivas pedem confirmação.

---

## Arquitetura

```
index.html                  Interface (sem JavaScript/CSS inline — CSP estrita)
src/domain/                 Regras puras, testáveis, usadas no navegador e no Node (UMD)
  scoring.js                RN-01, RN-03, RN-04
  scheduler.js              RN-02, RN-05 (modelo por dia)
  heuristics.js             RN-06
  studyPlans.js             RN-07
  gamification.js           XP, histórico de eventos, conquistas, ranking
  calendar.js               iCalendar e política de retenção
  validation.js             saneamento de dados externos (importação, servidor)
  ids.js / demoData.js      UUIDs e dados de demonstração (fonte única)
src/storage/repository.js   LocalStorage + sincronização com o servidor
src/ui/                     Interface modular
  core.js                   estado, ciclo de alteração (commit), delegação de eventos
  views/*.js                Atividades, Horários, Matriz, Ranking, Estudo/Estatísticas
  modals.js, timer.js       diálogos e cronômetro
  accessibility.js          painel de acessibilidade (carregado no <head>)
  auth.js                   tela de entrada, códigos de recuperação, "Minha conta"
  tour.js                   modo Apresentação (tour guiado com demonstração e restauração)
server/                     HTTP nativo + SQLite multiusuário (migração automática de bancos antigos)
  auth.js                   scrypt, sessões, códigos de recuperação, validações
  db.js                     contas, sessões e dados por conta
sw.js, manifest.webmanifest PWA
```

**Fluxo de uma alteração:** ação do usuário → `commit()` (desfazer) → mutação → reconciliação (RN-04 + XP) →
recálculo → renderização → gravação local imediata → envio ao servidor com *debounce*.

---

## Privacidade e LGPD (Lei nº 13.709/2018)

| Exigência | Implementação |
| :--- | :--- |
| Consentimento (Art. 7º, I e 8º) | Aceite obrigatório no cadastro da conta (ou no 1º acesso, no modo local); registro com versão e data; nada é gravado sem ele. |
| Transparência (Art. 9º) | `privacidade.html` e painel **Privacidade (LGPD)**. |
| Direitos do titular (Art. 18) | Acesso, correção, portabilidade (JSON), exclusão da conta com eliminação definitiva e revogação. |
| Contas (Art. 46) | Senha com hash scrypt, sessão em cookie HttpOnly/SameSite=Strict, bloqueio após 5 erros, isolamento por conta e nenhum dado pessoal no navegador. |
| Necessidade (Art. 6º, III) | Sem dados de identificação; histórico de XP sem títulos; retenção automática opcional; o cache do PWA não guarda dados. |
| Sem transferência internacional (Art. 33) | Todas as bibliotecas e fontes são locais: zero requisições externas. |
| Segurança (Art. 46) | Servidor só em `127.0.0.1`; validação de Host/Origin; sem CORS; `.db` nunca servido; CSP estrita; validação de dados importados; `secure_delete`. |

Detalhes: [`docs/LGPD.md`](docs/LGPD.md).

## Acessibilidade (WCAG 2.2 AA + eMAG 3.1)

Painel **Acessibilidade** (`Alt+4`): tamanho do texto até 200% com reorganização do layout, alto contraste,
modos para daltonismo (vermelho-verde, azul-amarelo, monocromático, inclusive nos gráficos), fonte de alta
legibilidade, sublinhar links e reduzir animações. Navegação completa por teclado, leitores de tela e modo noturno.

Detalhes: [`docs/ACESSIBILIDADE.md`](docs/ACESSIBILIDADE.md).

## Histórico de revisão

As correções e melhorias da revisão de código estão registradas em [`docs/CODE-REVIEW.md`](docs/CODE-REVIEW.md).
