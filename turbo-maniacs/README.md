# TURBO MANIACS

Jogo de corridas de karts arcade em 3D para o browser, com personagens, karts, pistas e itens originais. As referências de género são Speed Freaks, Mario Kart e Crash Team Racing, mas nenhum nome, personagem, pista ou arte foi copiado.

Stack: three.js 0.187 (WebGL2), TypeScript 5.9 (strict), Vite 8, Rapier 0.21 (colisões cinemáticas) com controlador arcade próprio, GLTFLoader + AnimationMixer, Web Audio API (som 100 % sintetizado), HUD em HTML/CSS e localStorage.

---

## Instalar e executar

Requisitos: Node.js ≥ 20.19.

```bash
cd turbo-maniacs
npm install
npm run dev        # servidor de desenvolvimento (acessível na rede local)
npm run build      # typecheck + build de produção para dist/
npm run preview    # servir dist/
npm run typecheck  # tsc --noEmit
npm test           # testes unitários (Vitest)
```

O `dist/` é estático (`base: './'`) e pode ser alojado em qualquer servidor estático. O JavaScript total tem ~5.2 MB (≈1.9 MB gzip), dos quais 4.3 MB são o Rapier com o WASM inline. Os modelos GLB (13 MB no total) carregam a pedido por pista.

### Pipeline de assets Meshy (offline, opcional)

Os 64 modelos já estão gerados e incluídos em `public/models/`. Só é preciso correr o pipeline para regenerar ou acrescentar assets:

```bash
export MESHY_API_KEY=...            # nunca fazer commit, nunca enviar para o frontend
NODE_USE_ENV_PROXY=1 npm run meshy:generate -- --only kart_rocco   # gerar/retomar
npm run meshy:status                # estado e créditos gastos
npm run assets:optimize             # reotimizar os GLB brutos em cache
npm run assets:manifest             # reconstruir public/assets/manifest.json
```

`NODE_USE_ENV_PROXY=1` só é necessário atrás de um proxy HTTP.

---

## Controlos

| Ação | Teclado (1 jogador) | Gamepad | Toque |
|---|---|---|---|
| Acelerar | W / ↑ | A / RT | GAS (ou aceleração automática) |
| Travar / marcha-atrás | S / ↓ | B / LT | BRAKE |
| Virar | A D / ← → | stick / D-pad | ◀ ▶ |
| Salto / drift | Space | RB | DRIFT |
| Nitro | Shift | X | NITRO |
| Usar item (S/↓ + item = para trás) | E / F | LB / Y | ITEM |
| Olhar para trás | Q | R3 | — |
| Câmara | C | D-pad ↑ | — |
| Respawn | R | Back | — |
| Pausa | Esc | Start | botão II |

No ecrã dividido, o jogador 1 usa WASD, Space, L-Shift, E, Q e R. O jogador 2 usa as setas, R-Ctrl ou `/`, R-Shift ou `.`, Enter, `,` e Backspace. Cada gamepad liga-se a um jogador. Os menus navegam-se com teclado, gamepad, rato ou toque.

---

## Conteúdo

- **12 personagens**, cada uma com o seu kart:
  - Skull Punk, Orange Hair, Teal Pigtail e Purple Hair: recriações dos pilotos e karts do dono do projeto (ver "Assets 3D");
  - Nitro Jack, Luna Volt, Rocco, Gizmo, Captain Fang, Vex, Blaze e Doom Kid.
  - As 5 estatísticas principais (velocidade, aceleração, manobrabilidade, peso, turbo) somam o mesmo total; o drift é um modificador à parte. Há um teste que o garante.
  - A grelha tem 8 karts: os adversários são sorteados entre as personagens disponíveis e, no Grande Prémio, mantêm-se nas 4 corridas.
  - Vex desbloqueia ao terminar a Sunshine Cup; Doom Kid ao terminar a Fire & Ice Cup.
- **6 pistas** (splines com terreno, atalhos, perigos e minimapa):

  | Pista | Atalho | Perigos |
  |---|---|---|
  | Tropical Mayhem | Shipwreck Leap | caranguejos |
  | Neon Overdrive | Back Alley | trânsito |
  | Jurassic Rush | Temple Ruins | dinossauro |
  | Volcano Riot | Magma Bridge | géiseres, bombas de lava, ponte que desaba |
  | Candy Carnage | Cookie Crumble Cut | gomas saltitonas (bumpers) |
  | Frozen Madness | Frozen Lake | bolas de neve, gelo (pouca aderência) |

- **Condução arcade:** drift com 3 níveis de mini-turbo, nitro recarregável (cápsulas na pista), saltos e rampas, *rocket start* (ou *engine stall* se acelerar cedo demais) e respawn automático (água, lava, vazio) ou manual.
- **10 itens**, com probabilidades ponderadas pela posição:
  - Rocket Punch, Slime Trap, Shockwave, Turbo Canister, Energy Shield, Magnet Pulse, Thunder Orb, Chaos Bomb, Ghost Mode, Oil Blast;
  - o líder nunca recebe o Thunder Orb.
- **IA (7 adversários, 3 dificuldades):**
  - trajetória ideal pré-calculada e perfil de velocidade;
  - desvio de obstáculos, drift, nitro e uso tático de itens;
  - atalhos, erros ocasionais e *rubber-banding* ligeiro;
  - recuperação quando fica presa.
- **Modos:**
  - Corrida rápida.
  - Grande Prémio: 2 taças de 4 corridas; pontos 15-12-10-8-6-4-2-1; troféus; grelha invertida.
  - Contrarrelógio com fantasma: guardado por pista, só o melhor tempo.
  - Multijogador local em ecrã dividido.
- **Garagem:** 7 pinturas compradas com moedas ganhas em corrida. A dourada desbloqueia com o ouro no GP Difícil.
- **Recordes:** melhor volta e melhor tempo por pista.
- **Definições:** volume (geral/música/efeitos), qualidade (auto/baixa/média/alta), resolução dinâmica, motion blur, tremor de câmara, controlos táteis, aceleração automática, dificuldade, câmara e FPS.
- **Câmara:** perseguição com FOV dinâmico, tremor, vista traseira e 2 distâncias. Introdução cinematográfica antes da partida.
- **Ecrãs:** menu principal com *showroom* 3D (kart a rodar e personagem animada); seleção de personagem em 3D com celebração; ecrãs de carregamento, pausa, resultados e classificação do GP.
- **Áudio:** motores por kart, vozes formantes, efeitos, música procedural por tema e ambiente. Tudo é gerado com Web Audio, sem ficheiros de som de terceiros.

---

## Arquitetura

```
src/
  core/        Game (máquina de estados boot/menu/loading/race/paused/results),
               Renderer (um único WebGLRenderer, qualidade, resolução dinâmica),
               Store (definições + progresso versionados em localStorage)
  assets/      AssetLibrary (GLTFLoader, cache, clips), manifest, placeholders
  physics/     PhysicsWorld (Rapier: chão, paredes, perigos, karts cinemáticos)
  vehicles/    KartPhysics (controlador arcade determinístico a 60 Hz), KartVisual
               (rodas independentes, suspensão, pintura, condutor sentado)
  characters/  roster (12 personagens), CharacterRig (poses procedimentais)
  tracks/      TrackPath (spline), TrackLayout, TrackBuilder (malha, paredes,
               terreno, adereços), LapTracker, Hazards, trackDefs (6 pistas)
  ai/          AIDriver (escreve apenas o input do kart, como um jogador)
  weapons/     itemTable (probabilidades), ItemSystem (10 itens)
  game-modes/  RaceSession (fases, colisões, respawn, efeitos, áudio, HUD),
               GrandPrix, Ghost, Racer
  camera/      ChaseCamera
  effects/     Particles (GPU points), SkidMarks
  rendering/   Sky, themes, textures procedurais, Quality
  audio/       AudioEngine (síntese Web Audio)
  input/       InputManager (teclado, gamepad, toque, navegação de menus)
  ui/          Hud, Menus, MenuStage (showroom 3D), style.css
scripts/
  meshy/              generate.mjs (pipeline resumível), asset-specs.mjs (prompts),
                      state.json (proveniência: task ids, créditos, datas)
  asset-optimization/ optimize.mjs (glTF-Transform), split-kart-wheels.mjs,
                      build-manifest.mjs
public/models/        GLB otimizados; public/assets/manifest.json
tests/                gameLogic, kartPhysics, tracks (Vitest, sem WebGL)
```

Princípios de implementação:

- Simulação fixa a 60 Hz com acumulador; a parte visual é interpolada.
- O Rapier só trata colisões (karts cinemáticos); a dinâmica arcade está em `KartPhysics`.
- Um único contexto WebGL: os menus usam a mesma instância e o ecrã dividido usa viewports com *scissor*.
- Perigos e itens são funções do tempo de corrida e interagem por proximidade, por isso são determinísticos.
- A IA usa exatamente a mesma física e os mesmos itens que o jogador.

---

## Assets 3D (Meshy)

Os **64 modelos foram realmente gerados com a API Meshy** (text-to-3D preview → refine com texturas PBR → rigging nas personagens) e gastaram 1425 créditos. Cada task id está registado em `scripts/meshy/state.json`, e `public/assets/manifest.json` indica `generated: 64`, `missing: []`.

- 12 karts e 2 rodas; 12 personagens, cada uma com 2 animações (walking/running) do auto-rigging Meshy; 6 itens e 1 troféu; 31 adereços e perigos de cenário.
- **Otimização** (glTF-Transform): normalização de escala e orientação, centragem e pivot, *weld*/*simplify* para o orçamento de triângulos e texturas em WebP redimensionadas. Os dados de colisão (caixa/esfera/cilindro) ficam no manifesto.
- **Rodas independentes:** `split-kart-wheels.mjs` deteta as rodas no mesh gerado e separa-as em nós próprios, que giram, viram e têm suspensão.
- Os modelos nunca são gerados durante o jogo e a chave da API nunca chega ao frontend.
- Se um GLB faltar, o jogo usa um *placeholder* procedimental (`assets/placeholders.ts`) e continua jogável.

**Pilotos e karts do dono do projeto.** Os modelos originais (Purple Skull, Blue Turbo, Red Flame e Orange Wrench Kart; Skull Punk, Teal Pigtail, Purple Hair e Orange Hair Racer) foram feitos no Meshy a partir de imagens, e os downloads já tinham expirado. Só os nomes eram recuperáveis, por isso estes 8 modelos são **novas interpretações** geradas por texto a partir desses nomes, não cópias dos originais. Os karts ainda não têm o estilo do Red Flame original (buggy robusto, pneus grandes, escapes enormes). Para os substituir pelos originais: copiar cada GLB original para `scripts/.cache/raw/<id>.glb` (por exemplo `kart_red_flame.glb`), correr `npm run assets:optimize`, depois `node scripts/asset-optimization/split-kart-wheels.mjs --only <id>` e `npm run assets:manifest`, e verificar no showroom a posição do piloto (`KART_SEATS` em `src/vehicles/KartVisual.ts`).

Peculiaridades conhecidas (o Meshy não seguiu o prompt à risca):

- `env_candy_cane` saiu com forma de donut.
- `env_cookie` tem duas bolachas.
- As animações Meshy são só *walking* e *running*. A celebração no showroom usa *running*; durante a corrida o condutor usa poses procedimentais (inclinação nas curvas, celebração, atordoado).

---

## Depuração

`window.__tm = { game, roster }` está disponível na consola. Pode-se arrancar uma corrida diretamente pela URL:

```
?race=volcano-riot&char=blaze&laps=1&mode=quick|gp|timetrial|versus&ai=easy|normal|hard&autopilot=1
```

`autopilot=1` entrega o(s) kart(s) humano(s) à IA (útil para testes automáticos).

---

## Relatório de estado (honesto)

### Testado e a funcionar

**Automaticamente**
- `npm run typecheck`, `npm test` (48 testes) e `npm run build` passam.
- Os testes cobrem física do kart, geometria/voltas das pistas, pontos e troféus do GP, probabilidades dos itens, equilíbrio do plantel, sanitização do save e interpolação do fantasma.

**No browser** (Chromium headless com renderização por software, via Playwright)
- Arranque, menus e showroom 3D, sem erros de página.
- Os 64 modelos carregam e todos os karts apontam para a frente.
- Corridas completas com 8 karts IA nas 6 pistas, com ~0.18 ms por passo de simulação, raros respawns e sem karts presos permanentemente.
- Controlos por teclado:
  - rocket start, aceleração, viragem, drift, item e nitro;
  - pausa congela o jogo e retoma;
  - resultados com 8 linhas;
  - "correr outra vez", sair para o menu e moedas atribuídas.
- Contrarrelógio só com o jogador; o fantasma é guardado e reproduzido na corrida seguinte.
- Grande Prémio completo (4 corridas → classificação final, pontos coerentes, troféu, desbloqueio de personagem).
- Ecrã dividido: os dois jogadores conduzem em simultâneo.
- Viewport móvel com toque emulado: controlos táteis visíveis e o botão de pausa responde.

### Implementado mas NÃO testado em condições reais

- **Gamepad físico.** O mapeamento segue o layout "standard" da Gamepad API, mas não foi ligado nenhum comando real.
- **Áudio.** Foi verificado apenas que não há erros. A qualidade e o volume do som sintetizado não foram ouvidos num dispositivo real.
- **Desempenho em hardware real** (GPU, telemóveis de gama média). Os testes usaram renderização por software, por isso não há valores de FPS fiáveis. Existem presets de qualidade, limite de DPR e resolução dinâmica, mas o seu efeito em telemóveis não foi medido.
- **Toque num telemóvel físico** (só emulado), incluindo a orientação retrato. O jogo está pensado para paisagem.

### Limitações

- Sem multijogador online (só local).
- Música e efeitos são procedimentais, por isso soam a "chiptune/sintetizador" e não a uma banda sonora gravada.
- As animações das personagens limitam-se ao que o Meshy fornece (walking/running) mais poses procedimentais. Não há animações faciais nem de celebração dedicadas.
- O bundle JS é grande (~5.2 MB, ≈1.9 MB gzip), sobretudo por causa do WASM do Rapier inline.
