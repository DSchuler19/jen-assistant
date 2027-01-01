# Diagnóstico & Brief de Repaginada Total — J.E.N. V2 (`C:\Users\davis\Jen`)

- **Data:** 2026-12-21
- **Projeto:** `C:\Users\davis\Jen` (v1.1.0 — servidor único local em `http://127.0.0.1:5179`, atalho global `Pause/Break` ativo em `scripts/global_hotkey.py`)
- **Objetivo do Usuário:**
  1. Eliminar a **"cara de IA padrãozinha"** (clichê escuro azul-neon + orbe gigante + caixinha de chat genérica).
  2. Tornar **todo o processo da Jen visível, fluido e óbvio** — o usuário precisa saber exatamente o que está acontecendo e ver na hora o que a Jen entregou, sem caçar em abas escondidas.
  3. Maximizar **produtividade e ADESÃO diária** na segunda tela (algo com identidade própria que dê vontade de olhar e usar todos os dias).
  4. Linguagem 100% humana/usual (zero jargão de programador na interface).

---

## 1. Diagnóstico Real (Avaliação Visual em `http://127.0.0.1:5179`)

### Problemas Críticos Encontrados
1. **Inversão de espaço no centro (65% ocupado por enfeite):** o `HologramCore` de `248x248px` + faixa `PAUSE/BREAK` + chips engolem ~460px da coluna central, sobrando apenas **~115px** para a conversa. Em `1366x768`, o header quebra em 2 linhas (96px), empurrando a barra de comando abaixo da dobra e criando **barra de rolagem dupla**.
2. **Entregas escondidas e sem formatação:** quando o usuário pediu por voz *"planejamento semanal para voltar a gravar conteúdo"*, a Jen salvou em `4 Gavetas -> Presença Digital` com título cortado no meio (`"Pauta: eu preciso que você faça um planejamento semanal pra mim, pr"`), colapsou todos os 3 formatos num **paredão de texto sem quebras de linha**, e no Cockpit principal só apareceu uma linha curta no feed sem link nem prévia.
3. **Histórico de conversa não persiste no recarregamento** e o feed de eventos trunca palavras no meio (`"gravar cont"`) sem ação clicável para abrir o que foi entregue.
4. **`4 Gavetas` com atrito alto:**
   - Abas sem contador de itens;
   - Race condition ao trocar de aba (mostra itens da gaveta anterior até o novo fetch voltar);
   - Itens duplicados / transcrições erradas de voz acumulados na Secretária sem botão de **Apagar/Limpar** ou **Editar**;
   - Sem botão de **Copiar** ou **Expandir** nas entregas (ex.: pautas e resumos de PDF).
5. **Aba `Produção` desconectada:** ~75% de tela vazia; mostra *"Carga moderada (5 em produção)"* logo acima de *"Nenhum projeto travado!"* sem listar os 5 itens; gerar conteúdo ali não exibe os rascunhos salvos depois.
6. **Aba `Escudo & IA` com jargão técnico:** exibe códigos internos (`capture_item`, `ALLOW_CLOUD_REDACTED`, JSON de erro 503 cortado).
7. **Bug de reconexão do SSE (`EventSource`):** `useEffect` em `app/src/App.tsx` depende de `refreshAll` (que muda ao trocar `selectedDrawer`/`drawerSearch`), abortando e recriando `/api/events` a cada clique.

---

## 2. Direção da Repaginada V2 (Adesão, Fluidez & Identidade Autoral)

### A. Estética Autoral (Zero "Cara de IA")
- Sair do clichê "dark navy + brilho ciano neon + orbe central gigante + balões de chatbot".
- Adotar estética de **Console Pessoal / Estúdio de Comando de Alto Padrão**:
  - Superfícies em **carvão fosco / grafite quente** (contraste nítido, profundidade real sem neon barato), tipografia limpa com forte hierarquia editorial, acentos cirúrgicos com significado real (âmbar para foco/caixa, esmeralda para escudo local/concluído, terracota/coral apenas para urgência ou gravação ativa).
  - **Cabe 100% em `1366x768` (`100vh`) sem quebra de header e sem rolagem dupla.**

### B. Novo Fluxo de Tela Principal ("Palco Vivo de Entregas")
1. **Cabeçalho único enxuto (`52px`):** Marca `J.E.N.` + indicador compacto vivo de voz/estado (micro-onda reativa ao áudio + badge `Pause/Break` global) + 3 modos limpos (**Agora / Workspace**, **Projetos & Gavetas**, **Privacidade & Cérebro**) + controles rápidos (Voz ON/OFF, Modo Offline).
2. **Coluna Principal = Palco de Entrega + Fluxo Vivo (em vez de enfeite gigante):**
   - **Cartão de Entrega em Destaque (Live Stage):** toda vez que a Jen responde, cria um planejamento, gera pautas, lê um PDF ou cria uma tarefa, o resultado aparece **imediatamente formatado aqui** (com títulos, tópicos, botão **Copiar**, **Iniciar Foco**, **Concluir** ou **Ver na Gaveta**) — nunca some escondido!
   - **Histórico persistente da conversa** (salvo no banco/localStorage ou endpoint `/api/chat/history`) com bolhas limpas, sem truncar.
   - **Barra de comando sempre fixa na base**, sem nunca cair abaixo da dobra.
3. **Coluna Lateral = "Seu Dia Agora" (Motor de Adesão):**
   - **Bloco de Foco Ativo** (cronômetro grande + 1 clique para iniciar/concluir).
   - **Dinheiro na Mesa & Meta** compacto e acionável.
   - **Fila de Hoje (próximos itens reais)** com checkbox de 1 clique para concluir e botão de lixeira para limpar ruído/duplicatas sem trocar de aba!
   - **Status discreto dos 4 especialistas** (só acende e explica o que fez quando entra em ação — sem ocupar uma coluna inteira parado).

### C. Correções Cirúrgicas no Backend (`src/`)
1. **Excluir/Arquivar item (`DELETE /api/items/:id` ou `PATCH` com `archived`)** para limpar duplicatas e transcrições erradas com 1 clique.
2. **Melhorar formatação e títulos** em `src/engines/producer.ts` e `src/engines/chat-agent.ts` (títulos limpos sem cortar palavras no meio, sem ecoar `"eu preciso que você faça..."` no hook, preservando quebras de linha reais).
3. **Corrigir `useEffect` do SSE** (usar `ref` para `refreshAll` para manter 1 única conexão `/api/events` estável).
4. **Traduzir logs da auditoria na UI** para linguagem 100% humana (esconder códigos técnicos e JSON bruto de erro).
5. **Preservar intactos:** atalho global `Pause/Break` (`scripts/global_hotkey.py`), privacidade absoluta `veterinaria` (100% offline), Whisper local, TTS neural, cérebro híbrido Gemini/Ollama e testes (`pnpm test` + `app/pnpm build`).
