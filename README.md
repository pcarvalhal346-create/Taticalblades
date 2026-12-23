# ROAD FURY

Corridas arcade de motociclos com combate, nitro e saltos, no browser. Oito pilotos, uma estrada à beira do Atlântico.

Feito com Three.js, TypeScript e Vite. Não usa nenhum asset externo: modelos, texturas, cenário e sons são todos gerados por código.

## Correr

Precisa de Node 20.19 ou mais recente.

```bash
npm install
npm run dev           # desenvolvimento, em http://localhost:5173
npm test              # testes da simulação
npm run build         # versão final em dist/
npm run preview       # serve dist/
npm run build:single  # um único HTML autónomo em dist-single/
```

`npm run dev` fica acessível na rede local, por isso dá para abrir no telemóvel pelo endereço que aparece no terminal.

## Modos

| Modo | Objetivo |
|---|---|
| Race | 3 voltas contra sete rivais, com trânsito |
| Time Attack | 3 voltas sozinho, a melhor volta fica gravada |
| Road Rage | 100 segundos para somar pontos, cada takedown dá mais 7 |

A carreira tem seis etapas que usam os três modos. As provas dão créditos, que compram oito melhorias na garagem. As cores (carroçaria, jantes, capacete e rasto de nitro) são grátis.

## Controlos

| Ação | Teclado | Gamepad |
|---|---|---|
| Acelerar / travar | W S ou ↑ ↓ | RT / LT |
| Direção | A D ou ← → | Analógico |
| Nitro | Shift | A |
| Derrapagem | Espaço | B |
| Golpe à esquerda / direita | Q / E | LB / RB |
| Bloquear | F | Y |
| Câmara | C | Back |
| Reposicionar | R | R3 |
| Pausa | Esc | Start |

Em ecrã tátil a aceleração é automática e os botões aparecem sozinhos. Funciona deitado e em pé.

No ar, os mesmos botões fazem manobras: Q Gaivota, E Leme Total, Espaço Mortal Atlântico, F Rosa dos Ventos.

Vale a pena saber:

- A faixa logo à esquerda do eixo central nunca tem trânsito e é onde estão as rampas.
- O nitro é mais forte quanto mais cheia estiver a barra no momento de o ativar (BOOST, SURGE, FURY).
- O terceiro golpe seguido é sempre um pontapé finalizador.
- Bloquear mesmo antes do impacto desequilibra quem atacou.

## Arquitetura

A simulação não conhece o browser: corre a 120 Hz fixos, é determinística para a mesma semente e testa-se em Node. As vistas só leem o estado e desenham.

```
src/
  config/       tuning.ts (toda a afinação), quality.ts, paint.ts
  core/         matemática, eventos tipados
  track/        dados da pista, curva com comprimento de arco, TrackGenerator
  vehicle/      Racer (estado), VehiclePhysics, TrickSystem, MotorcycleFactory, BikeView
  rider/        RiderFactory, RiderController (poses e cinemática inversa)
  combat/ nitro/ traffic/ ai/    um sistema por pasta
  race/         Simulation (raiz), RaceManager, ComboSystem, PickupSystem
  world/        terreno, mar, céu, estrada, túnel, ponte, cenário
  render/ fx/ camera/ audio/ input/
  progression/  SaveManager, ProgressionSystem, GarageSystem
  ui/           menus, HUD, minimapa, controlos táteis
  game/         Game (orquestrador), RaceView
tests/          sistemas isolados e provas completas com um jogador simulado
```

Decisões que convém manter:

- **Rivais justos.** A IA só mexe nos mesmos comandos que o jogador e está sujeita à mesma física. Em corrida não há elástico: a dificuldade são capacidades constantes. Em Road Rage, onde não há meta, os rivais esperam pelo jogador.
- **Um material partilhado.** Brilho, metal e emissão vão por vértice (`SurfaceMaterial`), o que mantém os draw calls baixos.
- **Afinação num só sítio.** Mudar a sensação do jogo passa por `src/config/tuning.ts`.

`tests/humanBot.ts` joga com teclas digitais e tempo de reação. É a forma de medir se uma alteração torna o jogo mais fácil ou mais difícil para uma pessoa.

## Limitações conhecidas

- Os 60 FPS ainda não foram medidos em telemóveis ou placas gráficas reais. A resolução baixa sozinha quando o jogo abranda e há três níveis de qualidade.
- O gamepad está implementado segundo o mapeamento standard, mas não foi testado com um comando físico.
- Há efeitos sonoros, mas não há música.
- Existe uma pista e o jogador tem sempre a mesma mota base (Streetfighter).
- O progresso fica só no browser onde se joga.
- Mudar a qualidade gráfica recarrega a página.
