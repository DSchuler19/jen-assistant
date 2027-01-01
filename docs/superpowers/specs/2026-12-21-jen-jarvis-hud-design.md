# Design Doc — J.E.N. Cockpit Futurista 2D Pro (`C:\Users\davis\Jen`)

- **Data:** 2026-12-21
- **Projeto Ativo:** `C:\Users\davis\Jen` (v1.1.0 — servidor local único em `http://127.0.0.1:5179`)
- **Status:** Aprovado pelo usuário

## 1. Base Real Existente em `C:\Users\davis\Jen`
- **Servidor único local:** `src/api/local-server.ts` + `src/api/start-api.ts` serve API e `app/dist` em `http://127.0.0.1:5179` via `Abrir-Jen.bat`.
- **Tempo real existente:** `GET /api/events` (SSE) já emite `event: state`.
- **Voz existente:** `faster-whisper` local (`scripts/voice_worker.py` + `POST /api/voice`) e `edge-tts` neural PT-BR (`scripts/speak_tts.py` + `POST /api/voice/speak`).
- **Cérebro híbrido existente:** Gemini API + Ollama offline (`src/engines/ai-brain.ts`) + Privacy Gateway (`veterinaria` 100% offline).

## 2. Escopo Aprovado
### Fase 1 — Cockpit J.A.R.V.I.S. 2D Pro + Presença em Tempo Real
1. **SSE enriquecido (`GET /api/events`):** adicionar `event: activity` com estado vivo (`idle`, `listening`, `transcribing`, `thinking`, `executing`, `speaking`, `done`, `error`), especialista responsável (`jen`, `secretary`, `producer`, `coach`, `finance`, `privacy`) e mensagem de confirmação imediata.
2. **Modularização de `app/src/`:** quebrar o `App.tsx` monolítico (~51 KB) em módulos dedicados preservando 100% das funções existentes (Chat, Voz, Cérebro Gemini/Ollama, PDF, 4 Gavetas, Produção + Pastas no PC, Foco, Financeiro e Privacidade):
   - `components/HologramCore.tsx`: núcleo holográfico Canvas 2D Pro 60fps com anéis táticos, estados claros e espectrograma radial conectado em tempo real ao `AnalyserNode` do microfone e da voz da Jen.
   - `components/AssistantRadar.tsx`: presença ao vivo dos 4 mini-assistentes (Secretária, Produtor, Coach, Financeiro).
   - `components/LiveActivityFeed.tsx`: stream em tempo real de confirmações e ações executadas.
   - `components/DrawersView.tsx`, `components/ProductionView.tsx`, `components/PrivacyView.tsx`, `components/BrainModal.tsx`: painéis organizados sem poluição visual.
   - `utils/hudSound.ts`: efeitos sonoros sutis sintetizados localmente via Web Audio API (com toggle de mudo).
3. **Acionamento por 1 tecla (sem clicar no botãozinho do mic):** atalho `F8` (ou `Espaço` fora de campos de texto) para iniciar/parar gravação de voz instantaneamente.
4. **Layout otimizado para 2ª tela:** Cockpit escuro de alta precisão, leitura limpa de caixa/missão/gavetas e consumo mínimo de CPU/GPU na GTX 1650 / Ryzen 7 5800H.

### Fase 2 — Atalho Global no Windows + Fallback TTS 100% Offline
- Watcher leve no `.venv` Python para acionar o microfone por tecla global mesmo com foco na tela principal.
- Fallback de TTS local offline quando `airGap` ou gaveta `veterinaria` estiverem ativos.

### Fase 3 *(opcional)* — Núcleo 3D WebGL (Three.js) com pausa automática em `idle`.
