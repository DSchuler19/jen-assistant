# Handover Fase 2 — J.E.N. (`C:\Users\davis\Jen`)

- **Data:** 2026-12-21
- **Projeto:** `C:\Users\davis\Jen` (v1.1.0 — servidor local único em `http://127.0.0.1:5179`)
- **Status Atual (100% validado — `pnpm test` na raiz + `pnpm build` em `app/` verdes):**
  - **Visual APROVADO E CONGELADO (NÃO ALTERAR SEM PEDIDO EXPLÍCITO):**
    - Console circular futurista estilo J.A.R.V.I.S. em **roxo (`#9B5CFF`), ciano elétrico (`#00E8FF`) e vermelho sinal (`#FF2A54`)**, zero emojis, zero chatbox, fontes locais (`Space Grotesk` + `Instrument Sans` em `app/public/fonts/`).
    - Componentes principais: `app/src/components/JenRadialCore.tsx` (núcleo central gigante 360° reativo ao áudio), `app/src/components/JarvisWings.tsx` (medidores circulares na esquerda + orbe lançador, ramificações e fila ativa na direita), `app/src/components/ProjectionStage.tsx` (projeções visuais automáticas de roteiros, foco, caixa, PDFs e entregas), `app/src/components/ProjectsDrawersView.tsx` (gavetas com contadores, editar/copiar/concluir/apagar e esteira de produção), `app/src/components/PrivacyBrainView.tsx` (cérebro híbrido e registro de segurança 100% em português comum).
  - **Backend Atualizado e Testado:**
    - `DELETE /api/items/:id` (com bloqueio `BLOCK_OFFLINE_ONLY` mantido para `veterinaria` em `cloud_mcp`).
    - `GET /api/items?compartment=all` para Fila Ativa e aba Todas.
    - `GET /api/chat/history` e `DELETE /api/chat/history` (histórico criptografado no SQLite `chat_messages`, acessível na gaveta `Memória`).
    - Formatação e títulos limpos sem cortar palavras no meio (`src/engines/producer.ts` e `src/engines/chat-agent.ts`).
    - SSE `/api/events` estável em 1 única conexão sem reconexões ao trocar de aba.
    - Skill `Impeccable` instalada em `C:\Users\davis\Jen\.agents\skills\impeccable`.
  - **Invariantes Obrigatórias (Preservar 100% Intactas):**
    - Atalho global `Pause/Break` (`scripts/global_hotkey.py`) + atalho na Área de Trabalho (`J.E.N..lnk` / `Abrir-Jen.bat`).
    - Gaveta `veterinaria` 100% offline (bloqueada para nuvem no `PrivacyGateway`).
    - Whisper local (`src/voice/local-voice.ts`), TTS neural (`src/voice/local-tts.ts`), leitor local de PDF (`src/engines/pdf-reader.ts`) e cérebro híbrido Gemini + Ollama GPU (`src/engines/ai-brain.ts`).

---

## Escopo da Fase 2 (Solicitado pelo Usuário)

1. **Fábrica de Agentes Especialistas na própria J.E.N.:**
   - Evoluir a base existente em `src/engines/orchestrator.ts` (`registerMicroAssistant` / `getTeamRoster`) para especialistas reais com papel, regras de qualidade, memória/contexto próprio, política de privacidade e ferramentas executáveis.
   - A própria J.E.N. roteia pedidos automaticamente para o especialista certo e projeta o resultado na tela.
2. **Agente Especialista em Copy de Elite:**
   - Roteiros de vídeo, ganchos, carrosséis, páginas e mensagens de fechamento com voz do usuário, estruturas comprovadas e revisão interna anti-clichê de IA.
3. **Agente Especialista em Edição de Vídeo de Altíssima Qualidade (Local-First):**
   - Pipeline moderno rodando no PC do usuário (ex.: `FFmpeg` + `Whisper` local já instalado na Jen para corte/ritmo/legenda sincronizada + `Remotion` para acabamento visual 1080p/4K, legendas dinâmicas, zooms e B-roll).
4. **Gestão de Programas e Autonomia Segura no Windows:**
   - Degrau 1: abrir/fechar/alternar programas permitidos, modos de trabalho (ex.: "Modo Design"), mídia/janelas entre monitores.
   - Degrau 2: fila de tarefas longas em segundo plano (render de vídeo, pacotes de copy) + rotinas proativas agendadas.
   - Degrau 3 (futuro, com trava de confirmação): automação segura dentro de aplicativos/navegador respeitando rigorosamente o sigilo da gaveta `veterinaria`.
