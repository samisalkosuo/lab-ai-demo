# Easier first deployment plan

## Overview

Goal: after `cp config.ini.sample config.ini` the whole app deploys and is usable (local via `aidemo.py start all`, and OpenShift via `aidemo.py ocp-install`) with no edits. Also allow installing the same app into different OpenShift namespaces from the command line.

Approach:
1. Put every password/secret in the `[DEFAULT]` section of `config.ini.sample` with working demo values, and make the service sections reference them through ConfigParser interpolation (`%(key)s`). `aidemo.py` already uses a plain `configparser.ConfigParser()` (BasicInterpolation), so **no code change** is needed for this part.
2. Add `-n/--namespace` to `ocp-install`, `ocp-status` and `ocp-uninstall`. Precedence: CLI option > `[openshift] NAMESPACE` in config.ini > `aidemo` default.
3. Update docs that currently tell users to edit passwords / describe the namespace.

Decisions confirmed with the user:
- `[DEFAULT]` gets: `ADMIN_PASSWORD`, `USER_PASSWORD`, `OLLAMA_PASSWORD`, `DB2_PASSWORD`, `LDAP_ADMIN_PASSWORD` (all `passw0rd`) and a fixed demo `AUTH_SECRET`.
- `[openshift] NAMESPACE` stays as the fallback (default `aidemo`).

Non-goals: no change to Kubernetes templates, no tests (the repo has none for `aidemo.py`), no change to watsonx/RHAI placeholders (only used when `ENV_LLM_PROVIDER` is changed from `ollama`).

Design notes / constraints found in research:
- `load_config()` ([`aidemo.py`](../aidemo.py:84)) turns only keys starting with `ENV_` into container env vars. DEFAULT keys are visible in every section, so the new DEFAULT keys must **not** start with `ENV_` (otherwise they leak into every container).
- ConfigParser lowercases keys, so `%(admin_password)s` matches `ADMIN_PASSWORD`.
- `%` in a password would break interpolation (must be written `%%`). Mention this in the sample comments. Existing config.ini files with literal values keep working unchanged.
- OpenShift: `ocp-install` renders each section's `ENV_*` into a Secret ([`render_workload`](../aidemo.py:756)), so interpolated values flow through automatically.
- Same namespace-qualified names are not hardcoded anywhere in cluster-internal URLs (services are referenced by short name), so a different namespace needs no other change. A fixed `[openshift] ROUTE_HOST` would collide between two namespaces; document that it should be left empty (or overridden) when using several namespaces.

---

## Sub-task 1 — Default passwords in config.ini.sample

**Intent:** Make a plain copy of the sample fully functional by centralizing all demo passwords/secrets in `[DEFAULT]`.

**Expected outcomes:**
- `config.ini.sample` `[DEFAULT]` contains `ADMIN_PASSWORD`, `USER_PASSWORD`, `OLLAMA_PASSWORD`, `DB2_PASSWORD`, `LDAP_ADMIN_PASSWORD` = `passw0rd`, and `AUTH_SECRET` = a fixed demo value.
- No `<...-password>` / `<generate-with-openssl...>` placeholders remain for those secrets; sections use `%(...)s` references.
- Parsing the sample with `aidemo.py`'s loader yields the expected `ENV_*` values and no extra env vars from DEFAULT keys.

**Todo list:**
1. In `[DEFAULT]` add the six keys with comments (demo values, change for anything shared/exposed, `%` must be written `%%`, keys must not start with `ENV_`).
2. `[db2]`: `ENV_DB2INST1_PASSWORD=%(db2_password)s`.
3. `[ollama]`: `ENV_OLLAMA_PASSWORD=%(ollama_password)s`.
4. `[openldap]`: `ENV_LDAP_ADMIN_PASSWORD=%(ldap_admin_password)s`; `ENV_LDAP_USERS_ADMINS=admin=%(admin_password)s`; `ENV_LDAP_USERS_USERS=user1=%(user_password)s,user2=%(user_password)s,user3=%(user_password)s`.
5. `[ingestion]`: `ENV_DB2_PASSWORD=%(db2_password)s`; `ENV_OLLAMA_AUTH=admin:%(ollama_password)s`.
6. `[ui]`: `ENV_OLLAMA_AUTH=admin:%(ollama_password)s`; `ENV_AUTH_SECRET=%(auth_secret)s`; update the AUTH_SECRET comment (demo default; generate with `openssl rand -base64 32` for real use).
7. Update the header usage comment (step 2: editing is optional) and the "placeholder values" sentence.
8. Verify: run a small one-off Python snippet (not committed) that loads the sample via `configparser` + same logic as `load_config()`, and check env vars per section, e.g. `ENV_OLLAMA_AUTH=admin:passw0rd` and that no DEFAULT key shows up as an env var. Also run `python aidemo.py status` against a copy named `config.ini` if none exists, or confirm existing config.ini is untouched.

**Relevant context:** [`config.ini.sample`](../config.ini.sample) lines 27-29 (DEFAULT), 41, 57, 88-91, 105, 113, 136, 145; [`aidemo.py`](../aidemo.py:84) `load_config()`; note `config.ini.sample` is also the active file and the local `config.ini` is git-ignored (do not overwrite it).

**Status:** [ ] pending

---

## Sub-task 2 — `-n/--namespace` for ocp-install, ocp-status, ocp-uninstall

**Intent:** Allow deploying/inspecting/removing the app in different namespaces without editing config.ini.

**Expected outcomes:**
- `aidemo.py ocp-install -n foo`, `ocp-status --namespace foo`, `ocp-uninstall -n foo --yes` all operate on namespace `foo`.
- Without the option, behavior is unchanged (`[openshift] NAMESPACE`, then `aidemo`).
- `--help` for the three subcommands shows the option.

**Todo list:**
1. In `parse_args()` ([`aidemo.py`](../aidemo.py:977)) add `-n/--namespace` (dest `namespace`, default `None`, help text stating it overrides `[openshift] NAMESPACE`) to the three `ocp-*` subparsers. Note `ocp-status` is currently created without keeping the parser variable — assign it.
2. Pass the value from `main()` ([`aidemo.py`](../aidemo.py:1088), OCP dispatch further down) to `cmd_ocp_install`, `cmd_ocp_status`, `cmd_ocp_uninstall`.
3. Extend `load_openshift_settings()` ([`aidemo.py`](../aidemo.py:657)) with an optional `namespace` override parameter, so the CLI value replaces `settings["namespace"]`; `cmd_ocp_install` keeps using `settings["namespace"]`, status/uninstall use the same function with the override. Keep the change minimal (one optional argument).
4. Verify (no cluster needed for the first checks): `python aidemo.py ocp-install --help`, `ocp-status --help`, `ocp-uninstall --help` show `-n/--namespace`. User will test the real install/status/uninstall on OpenShift with two different namespaces, e.g. `-n aidemo-a` and `-n aidemo-b`.

**Relevant context:** [`aidemo.py`](../aidemo.py): `load_openshift_settings` 657-669, `cmd_ocp_install` 798, `cmd_ocp_status` 891, `cmd_ocp_uninstall` 941, `parse_args` 1052-1071, dispatch in `main()` after line 1110. The uninstall safety check (label `app.kubernetes.io/part-of=aidemo`) already works per namespace. Templates in `kubernetes/` already take `${NAMESPACE}`.

**Status:** [ ] pending

---

## Sub-task 3 — Documentation updates

**Intent:** Docs must match the new zero-edit flow and the new option.

**Expected outcomes:**
- README and kubernetes/README no longer instruct users to edit passwords before first run; they explain the `[DEFAULT]` demo passwords and the need to change them for exposed deployments.
- `-n/--namespace` documented with precedence and the multi-namespace `ROUTE_HOST` caveat.

**Todo list:**
1. [`README.md`](../README.md) (~lines 83, 100, 115, 123, 169): copy sample is enough to start; where the passwords live (`[DEFAULT]`); default logins (`admin` / `user1..3` with `passw0rd`); `ocp-*` commands with `-n`; keep the demo security warning, now pointing at `[DEFAULT]`.
2. [`kubernetes/README.md`](../kubernetes/README.md) (~lines 6-9, 26, 50, 66): command examples with `-n`, namespace precedence, replace "Change all demo passwords before installing" with "change the passwords in `[DEFAULT]` for anything beyond a demo", multi-namespace/ROUTE_HOST note.
3. [`ui/README.md`](../ui/README.md) (~lines 115, 128-129) and [`ARCHITECTURE.md`](../ARCHITECTURE.md) (~line 567): adjust only the statements about demo accounts / secrets if they now conflict; leave the rest.
4. Do not edit historical files under `plans/` other than this one.
5. Check: grep the docs for leftover `<...-password>` placeholder wording and for stale "fill in your passwords" instructions.

**Relevant context:** Files above; `AGENTS.md` i18n rules apply only to `ui/` code, not to these docs (no UI text is changed).

**Status:** [ ] pending
