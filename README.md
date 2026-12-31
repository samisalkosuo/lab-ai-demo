# lab-ai-demo

AI demonstration platform for document intelligence and Retrieval-Augmented Generation (RAG). It combines IBM Db2 native vector search, Docling document conversion, Ollama embeddings, Whisper speech-to-text (Speaches) and a Next.js UI. Chat and translation run on a configurable LLM provider: watsonx.ai, Ollama, Red Hat AI Inference (RHAI) or OpenAI.

> This is a personal demo project, not an official IBM product, and all sample data is synthetic. See [Notices](#notices).

**[Project page with screenshots, architecture and explanations](https://samisalkosuo.github.io/lab-ai-demo/)**

<a href="https://samisalkosuo.github.io/lab-ai-demo/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/knowledge-base-chat-dark.png">
    <img src="docs/screenshots/knowledge-base-chat-light.png" alt="Scoped RAG chat over a Knowledge Base, with a streamed answer and citations">
  </picture>
</a>

## What it does

- **Knowledge Bases** – five built-in typed collections (building inspections, doctor visits, project updates, social services visits, traffic incidents) and user-created custom collections. Each has a document list with filters, statistics, a document detail view (original PDF, markdown, chunks, metadata) and RAG chat.
- **Scoped RAG chat** – ask questions over a whole Knowledge Base (scoped by the active filters), or over one document. Answers stream with `[n]` citations. An optional *Analyze scope* mode reads many documents for overview questions.
- **General chat** – plain chat with the configured LLM, without retrieval.
- **Explore Document** – open one PDF, Markdown or text file, read it, translate it and chat with it. Documents are stored per user.
- **Translate** – translate pasted text between languages.
- **Speech-to-Text** – upload audio or video, get a transcript (text, SRT, VTT) from Speaches and translate it.
- **System page** – shows the service health, the active LLM provider and ingestion API URL, and the Knowledge Bases (which can be deleted there). The model selector in the header lets the user pick a model when the provider supports model listing.
- **Login and roles** – OpenLDAP users. Group membership gives the `writer` or `reader` role. The UI route handlers enforce the `writer` role for `POST` and `DELETE /api/documents` and for creating, deleting, ingesting into and generating documents for knowledge bases (`/api/knowledge-bases`). Explore is scoped to the logged-in user and is open to readers.
- **UI languages** – English, Finnish, Swedish, Norwegian and Danish.

## Architecture overview

```
                        Browser
                           │  HTTP, NDJSON streaming
                           ▼
        ┌──────────────────────────────────────────────┐
        │  UI – Next.js 16 (port 3000)                 │
        │  React pages + BFF route handlers (/api/*)   │
        │  Auth.js login ── LDAP bind ──────────────────────► OpenLDAP (1389)
        └───────┬─────────────────────────┬────────────┘
                │ REST                    │ HTTPS / HTTP
                ▼                         ▼
 ┌─────────────────────────────┐   ┌──────────────────────────────┐
 │ Ingestion API               │   │ LLM provider (one of)        │
 │ OpenLiberty, Java 21 (9080) │   │  watsonx.ai · Ollama         │
 │ ingest · chunk · embed      │   │  RHAI · OpenAI               │
 │ search · explore · KBs      │   └──────────────────────────────┘
 │ transcripts                 │
 └──┬─────────┬─────────┬──────┘
    │ JDBC    │ HTTP    │ HTTP                  │ HTTP
    ▼         ▼         ▼                       ▼
┌────────┐ ┌─────────┐ ┌────────────────┐ ┌────────────────┐
│ Db2    │ │ Docling │ │ Ollama (8080)  │ │ Speaches       │
│ (50000)│ │ serve   │ │ embeddings,    │ │ Whisper STT    │
│ VECTOR │ │ (5001)  │ │ classification │ │ (8000)         │
└────────┘ └─────────┘ └────────────────┘ └────────────────┘
```

- The **UI** is the only component a user talks to. Its route handlers act as a backend-for-frontend: they check the session, call the Ingestion API for data and search, and call the LLM provider for chat, translation and metadata extraction.
- The **Ingestion API** owns all data. It converts documents with Docling, creates embeddings with Ollama, stores chunks and vectors in Db2 and searches them with `VECTOR_DISTANCE`. It sends audio to Speaches.
- The **LLM provider** is used by the UI only. Embeddings always come from Ollama through the Ingestion API.

For component details, data model and flows, see [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Services and ports

All containers run on one container network (`lab` by default). Container names come from `config.ini.sample`.

| Service | Container | Technology | Port | Role |
|---|---|---|---|---|
| `ui` | `aidemo-ui` | Next.js 16, React 19, Carbon Design System, Auth.js | `3000` | Web UI and BFF. Built locally from `ui/`. |
| `ingestion` | `ingestion-openliberty` | OpenLiberty 26.0.0.9, Java 21, Jakarta EE 10 | `9080` | Ingestion, search, Explore, Knowledge Bases, transcripts. Built locally from `ingestion-openliberty/`. |
| `db2` | `db2server` | IBM Db2 Community Edition | `50000` | Documents, chunks, vectors and metadata. |
| `docling` | `docling-server` | docling-serve `v1.37.0` | `5001` | PDF layout extraction and markdown conversion. |
| `ollama` | `ollama-server` | `kazhar/ollama-server` | `8080`, `11434` | Embedding models and local chat models. GPU device `nvidia.com/gpu=all`. |
| `speaches` | `speaches-server` | `kazhar/lab-speaches` (Whisper) | `8000` | Speech-to-text. CPU only. |
| `openldap` | `openldap-demo` | `kazhar/openldap-demo` | `1389` | User directory for login. |

Start order for `start all`: `db2` (waits for port `50000`), then `openldap`, `ollama`, `docling` and `speaches` in parallel, then `ingestion`, then `ui`.

## Getting started

Prerequisites: Python 3 and Podman (default) or Docker. Set `ENGINE` in `config.ini` to switch between them.

1. Create the configuration file. The demo passwords in `[DEFAULT]` already work, so no edits are needed to get started (edit it to change passwords or to use watsonx or RHAI):

   ```bash
   cp config.ini.sample config.ini        # Linux/macOS
   copy config.ini.sample config.ini      # Windows
   ```

2. Manage the containers with `aidemo.py`:

   ```bash
   python aidemo.py pull all              # pull registry images
   python aidemo.py build ingestion       # build local images
   python aidemo.py build ui
   python aidemo.py start all             # start everything in dependency order
   python aidemo.py status                # show state and ports
   ```

3. Open <http://localhost:3000> and sign in as `admin` or `user1` to `user3`. The default password of all of them is `passw0rd` (`ADMIN_PASSWORD` and `USER_PASSWORD` in `[DEFAULT]` of `config.ini`).

### `aidemo.py` commands

| Command | Description |
|---|---|
| `start`, `stop`, `restart` `<name>... \| all` | Start, stop or restart containers. |
| `pull <name>... \| all` | Pull images. Locally built images are skipped. |
| `build <name>...` | Build `ingestion` or `ui` (sections that have `BUILD_CONTEXT`). |
| `redeploy <name>...` | Build, then restart. |
| `logs <name>... \| all` | Tail logs with a `[name]` prefix. |
| `status` | Show state and ports of all containers. |
| `db2-export [file.zip]` | Export the Db2 data through the running ingestion container to a zip file. |
| `db2-import <file.zip>` | Import a zip created by `db2-export`. |
| `db2-reset` | Drop all tables and recreate the schema. Asks for confirmation. Deletes all data. |
| `ocp-install [--skip-build] [-n <namespace>]` | Install everything to OpenShift (needs `oc`, logged in). See [`kubernetes/README.md`](kubernetes/README.md). |
| `ocp-status [-n <namespace>]` | Show the OpenShift installation: UI URL, services, pods and volumes. |
| `ocp-uninstall [--yes] [-n <namespace>]` | Delete the OpenShift namespace with all resources and data. Asks for confirmation. |

The `db2-*` commands need the `ingestion` container to be running. Explore documents and transcripts are not part of the export (see [`ingestion-openliberty/README.md`](ingestion-openliberty/README.md)).

### Configuration

`aidemo.py` reads only `config.ini` from the repository root. `config.ini` is git-ignored, so `git pull` never overwrites it. `config.ini.sample` is tracked and lists every supported key with demo or placeholder values.

- One section per container: `[db2]`, `[ollama]`, `[docling]`, `[speaches]`, `[openldap]`, `[ingestion]`, `[ui]`.
- `[DEFAULT]` holds `NETWORK` and `ENGINE`, which every section inherits, and all passwords and the `AUTH_SECRET` (`ADMIN_PASSWORD`, `USER_PASSWORD`, `OLLAMA_PASSWORD`, `DB2_PASSWORD`, `LDAP_ADMIN_PASSWORD`, `AUTH_SECRET`). Sections use them as `%(admin_password)s` and so on, so each password is set in one place. A literal `%` in a value must be written `%%`.
- The optional `[openshift]` section holds settings for `ocp-install` only (namespace, storage, route host). The namespace can also be given with `-n`/`--namespace` on `ocp-install`, `ocp-status` and `ocp-uninstall`, which overrides the file.
- Keys per section: `IMAGE`, `CONTAINER_NAME`, `PORTS`, `VOLUMES`, `NETWORK`, `PRIVILEGED`, `DEVICE`, `BUILD_CONTEXT`. `PORTS` and `VOLUMES` are comma-separated lists.
- Every key that starts with `ENV_` becomes an environment variable in the container (`ENV_DB2_HOST=db2server` sets `DB2_HOST`).

Choose the LLM provider in the `[ui]` section with `ENV_LLM_PROVIDER` (`watsonx`, `ollama`, `rhai` or `openai`) and fill in the credentials for that provider. If `ENV_LLM_PROVIDER` is not set, the UI defaults to `watsonx`. Embeddings are configured in the `[ingestion]` section (`ENV_OLLAMA_EMBEDDING_MODEL`, `ENV_EMBEDDING_DIMENSION`). The dimension must match the model, and changing it needs `db2-reset`.

### Loading sample data

On first start the UI ingests the 50 sample documents in [`ui/sample-documents`](ui/sample-documents) (10 for each of the 5 built-in Knowledge Bases). It runs only when all 5 Knowledge Bases are empty, so an existing database is left alone, and it fills the Knowledge Bases one after another while a banner shows the progress. It waits until the Ingestion API and the embedding model are ready, so on a fresh OpenShift install it can start a few minutes after the pods are up. If the UI restarts before it finishes, it does not resume, because some Knowledge Bases already have documents. Set `ENV_SEED_SAMPLE_DOCUMENTS=false` in the `[ui]` section to turn it off.

The Python tools in [`tools/`](tools) ingest documents through the Ingestion API (they need the `requests` package, and optionally `rich` for progress output):

- `tools/ingest_cli.py` – ingest a single document, or bulk-ingest from metadata directories.
- `tools/ingest_sample_data.py <dir>` – ingest a directory where each type subdirectory has a `metadata.json` and the document files it lists, for example `ui/sample-documents`. The API base URL is `http://localhost:9080` unless `INGESTION_URL` is set.

The UI can also ingest documents into a Knowledge Base (the UI extracts the metadata with the LLM), and can generate sample documents for the five built-in Knowledge Bases.

## UI languages

The UI is available in English (default), Finnish, Swedish, Norwegian and Danish. Users choose the language in the header or on the login page. The choice is stored in the `NEXT_LOCALE` cookie only, so it survives logout and nothing is stored on the server.

All UI text lives in `ui/messages/<locale>.json`. Hardcoding UI text is not allowed. The rules for contributors and AI assistants are in [`AGENTS.md`](AGENTS.md). To add a language, see [`ui/messages/README.md`](ui/messages/README.md).

## Documentation

| Document | Content |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Component architecture, data model, key flows, configuration reference |
| [`kubernetes/README.md`](kubernetes/README.md) | Deploying to OpenShift with `ocp-install` and `ocp-uninstall` |
| [`ui/README.md`](ui/README.md) | UI features, RAG chat behaviour, Analyze scope, demo script |
| [`ingestion-openliberty/README.md`](ingestion-openliberty/README.md) | Ingestion API endpoints, filter whitelist, Explore documents, Db2 export and import |
| [`ui/messages/README.md`](ui/messages/README.md) | Adding and maintaining UI translations |
| [`docs/index.html`](docs/index.html) | Source of the [project page](https://samisalkosuo.github.io/lab-ai-demo/) (GitHub Pages, served from `docs/`) |
| [`tools/screenshots/README.md`](tools/screenshots/README.md) | Refreshing the screenshots on the project page |
| [`AGENTS.md`](AGENTS.md) | Project rules for contributors and AI assistants |

## Notices

> **Not an official product.** This is a personal demonstration project. It is not an official IBM product and is not supported or endorsed by IBM. It is provided "as is" without warranty (see [`LICENSE`](LICENSE)). IBM, Db2, watsonx and Red Hat are trademarks of their respective owners.
>
> **Synthetic data only.** The sample documents in [`ui/sample-documents/`](ui/sample-documents) and the documents generated by the UI are produced by language models. All people, patients, clients, addresses, organizations and events in them are fictional, and they are not medical, legal or professional advice. Do not add real personal or confidential data. See [`ui/sample-documents/README.md`](ui/sample-documents/README.md).
>
> **Demo security.** The default accounts and passwords in the documentation and in `config.ini.sample` (`[DEFAULT]` section) are for local demos only. Change all passwords and generate your own `AUTH_SECRET` before running this anywhere other than your own machine, and do not expose the Ingestion API (port `9080`), which has no authentication of its own.

## License

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Third-party software that this project runs or builds on (Db2, Docling, Ollama, Speaches, OpenLDAP, the IBM Db2 JDBC driver, npm packages and the language models you choose) is licensed separately by its owners.
