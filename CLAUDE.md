# ROAD FURY

Jogo arcade de motas em Three.js + TypeScript + Vite. Texto do jogo, comentários e documentação em português europeu.

- Verificar sempre com `npm run typecheck`, `npm test` e `npm run build`.
- Sem assets externos: tudo é gerado por código.
- A simulação (`src/race`, `src/vehicle/VehiclePhysics.ts`, `src/combat`, `src/ai`, `src/traffic`, `src/nitro`) não pode importar DOM nem WebGL. As vistas leem o estado e nunca o alteram.
- Afinação só em `src/config/tuning.ts`. Depois de mexer nela, os testes com `tests/humanBot.ts` mostram o efeito num principiante e num jogador experiente.
- Rivais: mesma física do jogador, sem teletransporte nem velocidade artificial.
- Convenções: frente = (sen yaw, 0, cos yaw); `d` lateral positivo = direita; curvatura positiva = curva à direita; modelos virados para +z com +x à esquerda.
- A faixa `d = -2,1` nunca tem trânsito. As rampas e os regressos à pista dependem disso.
- `window.__rf` expõe o jogo no browser; `advance(dt)` avança um frame, útil em testes com Playwright.
