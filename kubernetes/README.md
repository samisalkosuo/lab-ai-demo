# Deploying to OpenShift

`aidemo.py` can install the whole application (db2, openldap, ollama, docling, speaches, ingestion, ui) to OpenShift with one command, and remove it with one command. The files in this directory are templates. `aidemo.py` fills them in from `config.ini` and applies them with `oc apply`, so the deployment is declarative.

```bash
python aidemo.py ocp-install              # build images, apply everything, wait for rollouts, print the UI URL
python aidemo.py ocp-status               # show the UI URL, services, pods and volumes
python aidemo.py ocp-uninstall            # delete the namespace with all resources and data (asks y/N)
python aidemo.py ocp-uninstall --yes      # same, without the question
python aidemo.py ocp-install -n aidemo-test   # use another namespace (also for ocp-status and ocp-uninstall)
```

A plain copy of `config.ini.sample` is enough to install: the demo passwords are in the `[DEFAULT]` section. Change them there for anything beyond a demo.

## Prerequisites

- The `oc` client is installed and logged in to the cluster (`oc login ...`). If it is not, `aidemo.py` prints an error and exits.
- Cluster-admin rights. Db2 needs the `privileged` security context constraint (SCC), and `ocp-install` grants it to the Db2 service account with `oc adm policy add-scc-to-user`.
- No local container engine is needed. The `ui` and `ingestion` images are built in the cluster from the local `ui/` and `ingestion-openliberty/` directories (binary builds).

## Changing the configuration

Edit `config.ini` and run `python aidemo.py ocp-install` again. Environment values (`ENV_*`) are stored in one Secret per service. A hash of them is added to the pod template, so a changed value restarts only the affected pods.

Code changes need a rebuild, which `ocp-install` does every time. To redeploy only a configuration change without rebuilding the images, use `python aidemo.py ocp-install --skip-build`.

## What is created

Everything goes into one namespace. It is taken from `-n`/`--namespace` if given, otherwise from `[openshift] NAMESPACE`, otherwise `aidemo`. The same application can be installed into several namespaces; give `-n` to `ocp-install`, `ocp-status` and `ocp-uninstall` each time. Leave `ROUTE_HOST` empty in that case, because a fixed host name can belong to only one Route.

| Template | Created for |
|---|---|
| `namespace.yaml` | The namespace |
| `serviceaccount.yaml` | Sections with `PRIVILEGED=true` (Db2) |
| `imagestream-buildconfig.yaml` | Sections with `BUILD_CONTEXT` (`ui`, `ingestion`) |
| `pvc.yaml` | Every named volume in `VOLUMES` (`db2data`, `ollamaserver`) |
| `workload.yaml` | Every section: Secret (from `ENV_*`), Deployment, Service |
| `route.yaml` | The `ui` section: an HTTPS Route (HTTP redirects to HTTPS) |

How `config.ini` maps to the cluster:

- A Service is named after `CONTAINER_NAME`, so the URLs in `config.ini` (`http://db2server:50000`, `http://docling-server:5001`, ...) work unchanged.
- The container-side port of each `PORTS` entry is used. The host side is ignored.
- `IMAGE` is used as is, except for sections with `BUILD_CONTEXT`, which use the image built in the cluster.
- `AUTH_URL` of the `ui` section is replaced with the Route URL (`https://<route host>`).
- Not used on OpenShift: `NETWORK`, `ENGINE`, `DEVICE` (Ollama never gets a GPU) and host-path volumes.
- Only the UI has a Route. All other services are reachable only inside the namespace.

The `[openshift]` section of `config.ini` (all keys optional, see `config.ini.sample`):

| Key | Default | Meaning |
|---|---|---|
| `NAMESPACE` | `aidemo` | Namespace to install into (overridden by `-n`/`--namespace`) |
| `STORAGE_CLASS` | cluster default | Storage class of the PVCs |
| `ROUTE_HOST` | generated | Host name of the UI Route |
| `DEFAULT_STORAGE` | `10Gi` | PVC size when there is no `<SECTION>_STORAGE` |
| `<SECTION>_STORAGE` | | PVC size for a section, for example `DB2_STORAGE=20Gi`, `OLLAMA_STORAGE=30Gi` |

## Uninstall

`ocp-uninstall` deletes the whole namespace, including the PVCs, so all Db2 and Ollama data is lost, and removes the SCC grant. It refuses to delete a namespace that was not created by `ocp-install` (the label `app.kubernetes.io/part-of=aidemo` is missing).

## Notes

- On first start the UI pod ingests the 50 sample documents baked into its image, one Knowledge Base after another. It runs only when all 5 built-in Knowledge Bases are empty, and it waits for the Ingestion API and the embedding model, so it can begin only after Ollama has pulled the models. It does not resume after a partial run. Set `ENV_SEED_SAMPLE_DOCUMENTS=false` in the `[ui]` section of `config.ini` to disable it. Progress is in the UI pod log (`oc logs deploy/aidemo-ui`) and in the banner in the UI.
- Db2 and Ollama can take several minutes to start. `ocp-install` waits up to 30 minutes per service. The `ingestion` pod may restart a few times until Db2 accepts connections.
- Images from other registries are pulled by the cluster, so the cluster needs access to docker.io, quay.io and icr.io.
- OpenShift runs containers with a random user ID unless an SCC says otherwise. Third-party images that need a fixed user may need extra settings.
- The Ingestion API has no authentication, and the UI Route is public. The default passwords (`passw0rd`) are demo values. Change them in the `[DEFAULT]` section of `config.ini` before installing anywhere that others can reach.
