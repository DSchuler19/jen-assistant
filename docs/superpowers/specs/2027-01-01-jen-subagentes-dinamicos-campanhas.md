# Arquitetura — Fábrica Dinâmica de Subagentes e Orquestração de Projetos/Campanhas (J.E.N.)

- **Data:** 2027-01-01
- **Projeto:** `C:\Users\davis\Jen`
- **Status:** Aprovado pelo usuário para implementação imediata

## 1. Requisitos e Fronteiras Fechadas

1. **Autonomia aberta de domínio:** A J.E.N. pode criar subagentes especialistas sob demanda para **qualquer domínio ou necessidade** (copy, campanha de Instagram, design, roteiro, arquitetura, pesquisa etc.), sem ficar limitada a uma lista fixa de áreas.
2. **Controle de atualização (anti-obsolescência):** Nenhum subagente fica "congelado para sempre". Cada especialista criado carrega `version`, `updatedAt`, `staleAfterDays` (padrão 30 dias; configurável por domínio, ex.: 14 dias para redes sociais) e o indicador `isOutdated`. A Jen pode revisar, atualizar ou regenerar especialistas automaticamente (`updateSpecialist` / `ensureSpecialist`).
3. **Execução com cérebro real:** Cada especialista roda com prompt dedicado (`role`, `domain`, `instructions`, `qualityRules`), respeitando o cérebro híbrido (Gemini com redação de PII ou Ollama local GPU).
4. **Orquestração multi-agente de projetos e campanhas (`TeamProjectRunner`):**
   - A Jen coordena uma equipe sequencial com passagem de contexto entre etapas (ex.: Estrategista → Copywriter → Roteirista de Reels → Direção Visual/Prompts), com teto seguro de 6 etapas por execução.
   - Salva todas as entregas em Markdown organizado em `projetos/<area>/<Nome_do_Projeto>/03_Entregas/`, gera `01_Briefing/00_BRIEFING.md` e consolida um `00_PACOTE_FINAL_E_CHECKLIST.md` + registro no cofre criptografado (visível nas Gavetas).
5. **Publicação 100% manual (anti-goal explícito):** Zero integração de postagem automática em Instagram ou redes sociais. Toda campanha entrega o pacote completo + checklist de revisão para publicação ativa pelo usuário.
6. **Invariantes preservadas:**
   - Gaveta `veterinaria` e especialistas `offline_only` permanecem **100% offline** (`BLOCK_OFFLINE_ONLY` em canal de nuvem; execução exclusivamente via Ollama local).
   - Visual Artificer congelado e estabilidade da aba do Núcleo preservados (conversa casual fica no Núcleo; ferramentas reais abrem a projeção de entrega).
   - `vault.ts` e `privacy-gateway.ts` intocados para evitar regressão em arquivos de alto acoplamento.

## 2. Contratos e Módulos

| Módulo | Responsabilidade |
|---|---|
| `src/engines/specialist-factory.ts` | Domínio aberto (`string`), versionamento/validade (`version`, `updatedAt`, `staleAfterDays`, `isOutdated`), `updateSpecialist`, `ensureSpecialist`, e bridge `setLlmRunner` para execução real em `runSpecialist`. |
| `src/engines/team-runner.ts` *(novo)* | `TeamProjectRunner`: orquestra até 6 subagentes em cadeia com handoff de contexto, auto-criação/atualização de especialistas, escrita segura na pasta do projeto, checklist de publicação manual e registro no cofre. |
| `src/engines/ai-brain.ts` | Implementa `runSpecialistPrompt` (Gemini + failover + Ollama offline), registra executores pendentes na fábrica, torna `executeTool`/`executeExternalToolCall` assíncronos e expõe 4 ferramentas: `list_specialists`, `create_or_update_specialist`, `run_specialist`, `run_project_team`. |
| `src/voice/gemini-live-bridge.ts` | Aguarda (`await`) `executeExternalToolCall` para que todas as ferramentas de subagentes funcionem também por voz ao vivo. |
| `src/api/local-server.ts` | Expõe `PATCH /api/specialists/:id` (atualizar/regenerar especialista), aceita domínio aberto em `POST /api/specialists` e adiciona `POST /api/team/run-project`. |

## 3. Verificação

- Testes unitários existentes (`jen.test.ts`, `specialist-factory.test.ts`, `voice-engines.test.ts`, `visual-routing.test.ts`) continuam 100% verdes.
- Novo teste `tests/team-runner.test.ts` cobrindo: criação dinâmica em domínio aberto (ex.: `"arquitetura"` e `"instagram"`), detecção de especialista desatualizado (`isOutdated`) e atualização (`version` 1 → 2), execução multi-agente de campanha com handoff entre etapas + arquivos salvos + checklist manual, e bloqueio estrito offline para `veterinaria`.
