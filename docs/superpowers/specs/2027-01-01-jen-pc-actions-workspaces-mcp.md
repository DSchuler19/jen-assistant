# Expansão J.E.N. — Ações Locais no PC, Gestão Multi-Projetos e MCP no Antigravity

- **Data:** 2027-01-01
- **Projeto:** `C:\Users\davis\Jen`
- **Status:** Implementado e validado

## 1. Ações Locais Seguras (`src/engines/pc-actions.ts`)
- **Raízes autorizadas configuráveis (`data/pc-access.json`):** inclui por padrão `C:\Users\davis\Jen\projetos`, a pasta do usuário e `D:\Jobs` (quando existente), permitindo adicionar novas pastas com `authorizeRoot` / `authorize_pc_folder`. Bloqueia raízes inteiras de disco (`C:\`, `D:\`), pastas do Windows e bypass por prefixo de caminho.
- **Abrir e listar arquivos/pastas:** `openFileOnPc` (abre PDFs, imagens, documentos e arquivos de design no programa padrão, bloqueando executáveis/scripts), `openUrlOnPc` (abre links `http://`/`https://` no navegador), `listDirectory` e `searchOnPc` multi-raízes.
- **Voz + Texto simultâneos na sessão ao vivo (`src/voice/gemini-live-bridge.ts`, `app/src/utils/liveVoiceClient.ts`, `app/src/App.tsx`):** barra de comandos permanece aberta e editável durante toda a chamada Gemini Live (badge `VOZ + TEXTO`), injetando comandos, links e anexos diretamente via `clientContent` na sessão ao vivo sem desligar o microfone nem perder o contexto falado.
- **Leitura direta de arquivos locais:** `readLocalFile` lê texto, código e PDF (via `LocalPdfReader`) direto do disco sem upload. Bloqueia segredos (`.env`, `master.key`, `jen.db`, chaves SSH) e impõe `BLOCK_OFFLINE_ONLY` para qualquer caminho clínico/veterinário (como `D:\Jobs\Vet` ou gaveta `veterinaria`) em canais `cloud_mcp`.
- **Apps permitidos e Modos de Trabalho:** `listAllowedApps`, `launchApp` e `activateWorkMode` (`design`, `dev`, `conteudo`, `foco`) detectando automaticamente Antigravity IDE, Antigravity App, Photoshop, Chrome, Edge, Acrobat, Explorer, Terminal etc.

## 2. Gestão Multi-Projetos & Antigravity (`src/engines/workspace-manager.ts`)
- **Descoberta e cadastro (`data/workspaces.json`):** lista projetos das gavetas da Jen, projetos em `D:\Jobs\Jobs`, a própria Jen e projetos registrados manualmente. Classifica automaticamente caminhos clínicos (`D:\Jobs\Vet`) como `offlineOnly: true`.
- **Raio-X de projetos (`inspectWorkspace`):** detecta stack, status Git (`branch`, arquivos alterados, últimos commits), arquivos-chave, `README.md`, `package.json` e itens relacionados no cofre da Jen.
- **Abertura e sincronização (`openWorkspace`, `syncProjectUpdate`):** abre qualquer projeto no Antigravity IDE/App/VS Code/Explorer e grava progresso/próximos passos no catálogo e na gaveta correspondente da Jen.

## 3. Integração no Cérebro, Voz, API Local e Antigravity MCP
- **Cérebro & Voz ao Vivo (`src/engines/ai-brain.ts`):** 10 novas ferramentas expostas automaticamente no chat híbrido e na voz ao vivo (`open_file_on_pc`, `list_directory`, `read_local_file`, `authorize_pc_folder`, `launch_app_on_pc`, `list_managed_projects`, `inspect_project`, `register_managed_project`, `open_project_in_antigravity`, `sync_project_update`).
- **API HTTP Local (`src/api/local-server.ts`):** endpoints `/api/pc/roots`, `/api/pc/open-file`, `/api/pc/list-dir`, `/api/pc/read-file`, `/api/pc/apps`, `/api/pc/launch-app`, `/api/workspaces`, `/api/workspaces/inspect`, `/api/workspaces/open`, `/api/workspaces/sync`.
- **Antigravity MCP (`src/mcp/server.ts`, `C:\Users\davis\.gemini\antigravity\mcp_config.json`):** servidor `jen-local` registrado com 22 ferramentas MCP e skill global `C:\Users\davis\.gemini\config\skills\jen-workspace-manager\SKILL.md`.
