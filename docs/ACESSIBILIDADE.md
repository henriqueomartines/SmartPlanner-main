# SmartPlanner — Acessibilidade

**Referências:** WCAG 2.2 (nível AA), eMAG 3.1 (Modelo de Acessibilidade em Governo Eletrônico), Lei Brasileira de
Inclusão (Lei nº 13.146/2015, Art. 63) e, como modelo de interface, a barra de acessibilidade dos portais gov.br.

## Painel de Acessibilidade

Fica no botão **Acessibilidade** do cabeçalho, no atalho `Alt+4` e também dentro do aviso de privacidade, para que
a pessoa consiga ajustar a tela antes de ler o termo. As preferências ficam salvas apenas no navegador
(`smartplanner_a11y`) e são aplicadas antes da primeira pintura da tela, sem "piscar".

| Recurso | Para quem | Como funciona | WCAG |
| :--- | :--- | :--- | :--- |
| Tamanho do texto (90–200%) | Baixa visão, presbiopia | Escala no `html` e nas classes em px; grades de 3 colunas viram 1 coluna e títulos deixam de ser cortados | 1.4.4, 1.4.10 |
| Alto contraste | Baixa visão, fotossensibilidade | Fundo preto, texto branco, ações em amarelo (padrão gov.br); gráficos com paleta própria | 1.4.3, 1.4.6, 1.4.11 |
| Vermelho-verde | Protanopia e deuteranopia (~8% dos homens) | Paleta Okabe-Ito: vermelho→vermelhão, verde→verde-azulado, âmbar→amarelo, índigo→púrpura | 1.4.1 |
| Azul-amarelo | Tritanopia | Paleta "Vibrant" de Paul Tol | 1.4.1 |
| Monocromático | Acromatopsia | Interface em tons de cinza | 1.4.1 |
| Fonte legível | Dislexia, baixa visão | Atkinson Hyperlegible (Braille Institute) + espaçamento de letras, palavras e linhas | 1.4.12 |
| Sublinhar links | Daltonismo, baixa visão | Links e botões de texto sublinhados | 1.4.1 |
| Reduzir animações | Distúrbios vestibulares, TDAH | Remove transições, brilho da barra de XP e partículas; automático com `prefers-reduced-motion` | 2.3.3 |

### Como os modos de cor funcionam

As cores semânticas do Tailwind (`rose`, `emerald`, `amber`, `indigo`) são definidas em `tailwind.config` como
variáveis CSS (`rgb(var(--c-rose-500) / <alpha-value>)`). Cada modo redefine as variáveis em
`src/styles/accessibility.css`, então fundos, textos, bordas, gradientes e opacidades mudam juntos, sem alterar o
HTML. Os gráficos (Chart.js) leem a paleta equivalente em `SmartPlannerA11y.getChartPalette()` e são recriados
quando ela muda.

**A cor nunca é a única pista (WCAG 1.4.1):** quadrantes aparecem como "Q1–Q4" em texto, categorias pelo nome, a
linha de corte 3,5 da matriz é mais grossa e as tarefas concluídas são riscadas.

## Teclado e leitores de tela

| Recurso | Detalhe | WCAG / eMAG |
| :--- | :--- | :--- |
| Link "Pular para o conteúdo" | Primeiro item do Tab | 2.4.1 / eMAG 1.5 |
| Atalhos | `Alt+1` conteúdo · `Alt+2` menu · `Alt+3` busca · `Alt+4` acessibilidade · `Esc` fecha | eMAG 1.5 |
| Foco visível | Contorno de 3px em todos os elementos focados | 2.4.7, 2.4.11 |
| Diálogos | `role="dialog"`/`alertdialog`, `aria-modal`, foco inicial no diálogo, Tab preso no diálogo do topo (por `z-index`), foco devolvido ao fechar, Esc fecha só o diálogo do topo | 2.4.3, 4.1.2 |
| Atividades e matriz | Cada linha é `role="button"` com `tabindex="0"`, `aria-expanded` e `aria-controls`; Enter/Espaço expandem; o foco permanece na linha após atualizar | 2.1.1, 4.1.2 |
| Confirmações | Ações destrutivas usam um diálogo próprio (`alertdialog`), não `confirm()` | 3.3.4 |
| Barras de progresso | `role="progressbar"` com `aria-valuenow` (XP, subtarefas, cronômetro) | 1.3.1, 4.1.2 |
| Rótulos | Todo campo tem `<label for>` ou `aria-label`; botões só com ícone têm `aria-label` | 1.3.1, 3.3.2, 4.1.2 |
| Ícones decorativos | `aria-hidden="true"` automático, inclusive nos criados dinamicamente | 1.1.1 |
| Anúncios | Região `aria-live`: XP ganho, troca de seção, notificações; erros com `role="alert"` | 4.1.3 |
| Navegação | `aria-current="page"` na aba ativa; landmarks `header`, `nav`, `main` | 1.3.1, 2.4.8 |
| Gráficos | `role="img"` com descrição textual dos dados (ex.: "Acadêmico 240 minutos (64%)…") | 1.1.1 |
| Idioma | `lang="pt-BR"` | 3.1.1 |

## Modo noturno

Tema escuro completo (`src/styles/dark.css`) com superfícies em camadas, tons coloridos translúcidos e contraste
de texto ≥ 4,5:1. Ele funciona junto com os modos de daltonismo (usa as mesmas variáveis de cor) e é aplicado antes
da primeira pintura da tela. O alto contraste continua tendo prioridade.

## Verificação automatizada (`npm run test:e2e`)

Executada a cada mudança, no Chrome headless via DevTools Protocol:

- nenhum controle visível sem nome acessível (campos, seletores e botões);
- nenhum atributo `on*=` no DOM e nenhuma violação de CSP;
- sem rolagem horizontal em **nenhuma das 7 abas** a 400px e com texto a **200%**;
- linha da atividade operável só pelo teclado (Enter expande);
- foco entra no aviso de privacidade, no painel e nos diálogos;
- tema escuro, alto contraste e daltonismo sem erros de console.

**Recomendado antes da entrega:** testar com um leitor de tela real (NVDA no Windows, gratuito) e com o
navegador em 200% de zoom.
