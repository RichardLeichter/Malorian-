# Maloria

Jogo de estratégia de governar um reino em estações: mapa animado de blocos visto de cima, aldeões que executam suas ordens (plantar, colher, construir, patrulhar), campos que crescem estágio a estágio, clima, diplomacia e comércio. A tela inicial traz um card breve de como o mundo de Maloria funciona.

O jogo se chamava Malorian e foi renomeado para **Maloria**; as chaves antigas de save (`malorian-*` no localStorage e o banco `malorian-web` no IndexedDB) foram mantidas de propósito para não apagar mundos já salvos.

Esta é a **versão web standalone**: roda em qualquer host estático (GitHub Pages, por exemplo), sem servidor. Os mundos salvos ficam no navegador do jogador (IndexedDB).

## Como rodar

Pré-requisito: Node.js 20+ (desenvolvido com Node 24).

```bash
npm install     # instala as dependências públicas
npm run dev     # desenvolvimento (Vite)
npm run build   # typecheck + build de produção em dist/
npm run preview # serve o build de produção localmente
npm test        # testes do motor (Vitest, 61 testes)
npm run smoke   # boot test do bundle em happy-dom (após o build)
```

Para publicar no GitHub Pages: crie o arquivo `.github/workflows/pages.yml` no repositório com o conteúdo abaixo (ele não pôde ser enviado pelo app de integração, que não tem permissão de workflows) e ative Pages com fonte "GitHub Actions" nas configurações do repositório. O workflow instala, builda e publica a cada push na `main`. O `base: "./"` do Vite faz o jogo funcionar em subpasta (`usuario.github.io/repositorio/`).

```yaml
name: Publicar no GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run build
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

## Arquitetura

- `src/App.tsx` — interface React (menu, HUD, painéis, configurações).
- `src/game/engine.ts` — regras do reino (economia, população, eventos, forja, diplomacia). Puro e testável.
- `src/game/data.ts` — mundo procedural por seed (biomas, rios, regiões, vizinhos).
- `src/game/pathfinding.ts` — navegação do povo em chunks (pontes, cercas, margem seca).
- `src/game/sim-core.ts` + `sim-worker.ts` + `sim-client.ts` — a virada do dia, as rotas dos aldeões e os pixels de terreno dos chunks rodam num **Web Worker** de verdade; se o navegador bloquear, o mesmo código roda na thread principal como fallback declarado no medidor.
- `src/game/render.ts` — cena em Canvas 2D em camadas (terreno em chunks com culling e LOD, entidades ordenadas por Y, clima, dia/noite) e a ponte de dados que o renderizador Pixi consome.
- `src/game/pixi-renderer.ts` — renderizador **PixiJS 8 (WebGL)**.
- `rust/` + `src/game/wasm-core.ts` — **núcleo Rust compilado para WebAssembly** (worldgen por chunk, A* de navegação, coleta/ordenação da cena, partículas e passo de agentes em lote), sem dependências e sem wasm-pack: ABI crua sobre memória linear, buffers reutilizáveis. O `.wasm` (55 KB) vai embutido em base64 em `src/game/wasm-bytes.ts` porque o push pelo conector rejeita binário; regenerar com `npm run build:wasm` (precisa de Rust com target `wasm32-unknown-unknown`). Se o WASM não instanciar, os kernels TypeScript idênticos assumem — o medidor de desempenho diz qual núcleo está ativo. Regras do reino (economia/eventos) e apresentação (Pixi/WebGL, menus React) continuam em TypeScript; o caminho quente de cálculo é o Rust, na thread principal e no Worker de simulação.
- `src/game/sound.ts` — sons do reino sintetizados (WebAudio, sem arquivos): ambiente por clima, sino de carta, forja e música por estação.
- `src/api.ts` — saves locais em IndexedDB (ver abaixo).
- `tests/engine.test.ts` — testes do motor.

## PixiJS × Canvas 2D

O mapa pode ser desenhado de dois jeitos. A troca fica em **Configurações do mundo (aba Menu) → Renderizador do mapa**, fica salva no aparelho e também aceita `?render=pixi` ou `?render=canvas` na URL. O padrão é PixiJS; se o WebGL não abrir no aparelho, o jogo volta sozinho para o Canvas e avisa.

A simulação, a câmera, os agentes e as regras são exatamente os mesmos nos dois modos — só muda como a cena vira pixel:

| Camada | Canvas 2D | PixiJS |
| --- | --- | --- |
| Terreno | chunks assados + `drawImage` | os mesmos chunks como textura de sprite |
| Estradas/campos/zonas/território/aldeias/pontes | redesenhados por quadro | assados por chunk, só reassam quando o estado muda |
| Árvores, obras, povo, rebanho | desenho procedural por quadro | cada variante assada uma vez e reutilizada como sprite em lote, ordenada por Y |
| Sombras | elipse procedural por quadro | sprite de elipse seguindo o sol |
| Partículas, clima, água, rótulos, noite/tochas | Canvas 2D | sprites, `Graphics` e `Text` do Pixi |
| Ameaça, caravanas, frotas, desastre, festival | desenho procedural | sprite assado a ~6 fps enquanto dura o evento |
| Carroças/cervos/cachorros ambientes, fumaça animada | sim | não (só no Canvas) |

O ganho de performance **não é automático**: o Canvas já era otimizado (chunks, culling, Worker). O Pixi ganha ao compor milhares de sprites na GPU em poucos draw calls, em vez de redesenhar formas procedurais na CPU a cada quadro. Para comparar de verdade, abra **Configurações → Medidor de desempenho** nos dois modos, no mesmo mundo e zoom (de preferência grande, com chuva ou noite), e compare FPS e "desenho por quadro". O medidor diz honestamente qual renderizador está ativo, quantos sprites estão na tela e qual camada é o gargalo.

Detalhe de CSP: o PixiJS usa `new Function` internamente na sincronização de shaders. O import `pixi.js/unsafe-eval` (antes da inicialização) troca isso por versões estáticas, então o jogo funciona também sob CSP estrita sem `unsafe-eval`.

## Saves locais

Sem servidor: os mundos vivem no **IndexedDB** do navegador (`src/api.ts`), com a mesma interface que o jogo usava nas server actions da versão original:

- listar, criar, carregar, renomear, duplicar e excluir mundos;
- miniatura do mundo na lista de saves;
- **backups rotativos**: antes de sobrescrever, a cópia anterior é guardada (no máximo uma a cada 10 minutos de relógio ou 5 dias de jogo, mantendo as 5 últimas); restaurar um backup guarda antes o estado atual;
- save inválido/corrompido é recusado sem tocar no mundo guardado;
- cópia de emergência em `localStorage` para recuperar progresso se algo falhar no meio do salvamento.

Consequência honesta: os mundos são **deste navegador/aparelho**. Limpar os dados do site apaga os mundos, e não há sincronização entre aparelhos. Use exportar/importar mundo no menu para levar um save para outro lugar.

O código de servidor da versão original (server actions + migrations Drizzle) **não** faz parte deste repositório: o build web não depende dele, e mantê-lo aqui só confundiria quem for hospedar o jogo como site estático.

## Regra do cercado e do campo

Animal doméstico só existe dentro de cercado: curral construído (70 cabeças) ou cerca desenhada **fechada** (capacidade proporcional à área). Sem cercado não há rebanho inicial nem produção — os vaqueiros capturam animais selvagens aos poucos para dentro do cercado (sem vaqueiro, ninguém captura), e quem sobra sem vaga fica em `herdsWaiting`, aguardando sem aparecer no mapa, até os vaqueiros conduzirem de volta. Save antigo com animal solto migra para aguardando, sem perder nenhuma cabeça. Pastagem sozinha não é cercado, só alimenta. Campo demarcado encaixa na grade de 40 (`BUILD_GRID_STEP` em `engine-core.ts`, origem na Casa Central), do mínimo de 40×40 ao máximo de 560×400; `customFieldCheck` (engine) devolve custo, hectares e o motivo exato quando não dá para demarcar.

## Progressão, minérios e construções

O reino cresce em seis eras — **Acampamento → Aldeia → Vila → Cidade → Capital → Reino** — cada uma com requisitos (população, casas, obra-chave, aprovação e um requisito temático), desbloqueios de construções/profissões/minérios e um gargalo próprio (comida → madeira/pedra → metal → luxo/prestígio). A trilha fica na aba **Reino**, com progresso x/y e o próximo objetivo curto; os Objetivos da coroa alimentam a trilha.

São **15 minérios** procedurais por seed, com as cores reais: carvão, cobre, estanho, ferro, chumbo, zinco, níquel, prata, ouro, platina, ametista, topázio, rubi, esmeralda e diamante. Comuns nascem na superfície e nas colinas; nobres e gemas pedem montanha; **esmeralda só em região montanhosa** e **diamante só dentro de cavernas** — poucas, geradas pela seed, sem marcador no mapa: só aparecem quando o reino explora até lá. Minérios raros exigem era mínima para extrair, vendem no mercado e alimentam a cadeia do ferreiro (oficina → forja → ferraria → fundição, com joalheria ao lado para gemas). Construções novas: **galpão da fazenda** (apoia campos próximos), **joalheria e lapidação**, **estábulo da coroa** e **fundição real**; no menu Construir, as bloqueadas aparecem com a era que libera.

Detalhes de balanceamento, tabela completa dos minérios e migração de saves antigos em [PROGRESSAO.md](PROGRESSAO.md). Save antigo entra na era que já tinha, ganha os veios/cavernas da própria seed e o estoque novo zerado (semeado do ferro/cobre/ouro/carvão que já tinha), sem perder nada.

## Cidade viva, clima e sons (fase 2)

A interface consome as APIs da cidade viva do motor de forma defensiva (namespace + normalização em `src/App.tsx`): se uma API ainda não existir num build intermediário, a tela cai num fallback honesto a partir do estado atual em vez de quebrar.

- **Previsão de 3 dias na HUD** (ícones de sol/chuva/neve/neblina/vento + rótulo curto): no celular é uma faixa enxuta sob a barra superior; em tablet/PC, um chip no mesmo estilo do clima. Tocar abre o detalhe com o **nível do rio** (barra, cheia como aviso discreto e uma carta no sino por estação — sem popup).
- **Caverna por dentro**: tocar numa caverna descoberta (ou num veio dela) mostra **Entrar na caverna**, que abre tela própria no design da casa — interior escuro, luz de tocha em CSS, veios com as cores reais dos minérios, morcegos leves — com profundidades 1/2/3, risco e custo (mineiros/era) na mesa. Extrair chama `caveExpedition` e o resultado aparece no próprio painel; fecha com X, Esc ou toque fora.
- **Ruínas e lugares antigos**: tocar num lugar descoberto mostra a expedição com **cautela** (25 ouro, 20 comida, rende certo) ou **ousadia** (10/10, rende quase o dobro, 30% de parede cair); o achado vai para a crônica e para as cartas do sino.
- **Modo foto**: botão nas configurações (aba Menu), no menu do mapa e no Construir. Esconde a interface, arrasto/pinça/toque duplo continuam enquadrando, **Capturar PNG** salva a imagem (canvas do PixiJS ou o canvas visível) e sair é um toque (ou Esc) — sem popup.
- **Resumo da estação**: cartão ao virar a estação a partir de `seasonSummary`, dispensável, com "não mostrar de novo" guardado no aparelho; também dá para abrir quando quiser nas configurações. Nunca pausa nem trava o jogo.
- **Sons do reino** (`src/game/sound.ts`, WebAudio sem arquivos): sino de carta nova, martelo de obra, clangor de forja, chuva/neve/vento ambiente conforme o clima e música calma dedilhada que muda com a estação. Liga/desliga, volume e música nas configurações (aba Menu); padrão desligado/discreto e nada soa antes de um toque do jogador.
- **Cidade viva**: tocar num aldeão mostra nome, idade, família, cônjuge, filhos, ofício, humor e memória (`people`/`personById`/`familyOf`). O **centro de treinamento** (e o quartel, e a aba Reino) mostram recrutas/soldados/guardas reais, força de patrulha, recrutamento (10 ouro, 8 comida e uma arma da forja por pessoa) e **enviar batedor** (18 ouro, 12 comida). Ladrão capturado e batedor vizinho viram decisão no mesmo modal de evento, via `pendingEvent`/`thiefEvent`. Prédios novos — centro de treinamento, praça da fonte, escola e portão da muralha — entram no menu Construir pela categoria/era de `BUILDINGS`, com bloqueio e custo como as demais obras.

## Limitações conhecidas

- No modo Pixi, carroças, cervos e cachorros ambientes e a fumaça animada das chaminés não aparecem (a fumaça fica congelada no sprite da obra); o restante da cena tem paridade visual razoável, não pixel a pixel.
- Cenas episódicas no Pixi (ameaça, caravanas, frotas, desastre, festival) animam a ~6 fps (sprite reassado), contra 60 fps do Canvas — são eventos raros e curtos.
- Saves são locais ao navegador (ver acima).
- As fontes (Cinzel, Alegreya, Nunito, Silkscreen) vêm do Google Fonts; sem rede, o jogo cai para as fontes de reserva do sistema.
- O ganho real do Pixi depende do aparelho: meça com o medidor embutido antes de concluir.
