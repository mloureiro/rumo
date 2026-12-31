# Changelog

## 1.24.0

The `run-defaults` feature marks a server that keeps a default model and effort, one for the account and one for each project, and writes it into a new task or schedule that names none. The client routes `run-defaults/get` and `run-defaults/set` are behind it. `tasks/create` takes `null` for `model` and `effort`, meaning none whatever the default says. `BoardExport` `project` and `user` rows accept optional `defaultModel` and `defaultEffort`, so an older export still imports; `account/export` puts them on a project row only when the request sets `withRunDefaults=true`, because an older client parses its export strictly. A client sends any of this only to a server that advertises the feature, because an older server refuses it. The machine commands do not change. The contract level stays 1.

## 1.23.0

The server app can update by itself. `auto` in the update state is now a boolean, and stays null from a server app that has no such switch; a client of an earlier version reads the boolean as null. `update/auto` turns it on and off, and may now also answer `conflict`, `update-job-running` or `update-failed`; it answers `update-auto-unavailable` when the server app does not know the request. The state takes an optional `heldWeb`, the browser client versions the owner went back from. A job with `by: auto` is one the switch queued. `blocked` may carry the codes `disk`, `needs-keychain`, `first-by-hand`, `tried` and `cancelled`, all with `stops: auto`. No route, request or feature changes, and the contract level stays 1.

## 1.22.0

The update state says what is needed to update the browser client by itself. `installedWeb` is the version the server serves. `latest.web` is a newer one, and `latest.webWithServer` is true when this server cannot serve it, so it comes with a server update. `canGoBackWeb` is the version `update/back` returns the browser client to; when it is set, `back` does that and leaves the server as it is. `running` lists the ids of the tasks that run on the server's own computer. All of them are optional, because an older server app sends none. A job or a result of `kind: web` is the browser client's. No route, request or feature changes, and the contract level stays 1.

## 1.21.0

The `epic-root` feature marks a server that keeps the task an epic was made from. `epics/list` takes an optional `withRoot`, and with `withRoot=true` every epic carries `rootTaskId`: the id of that task while it is in the epic, or null when it left the epic, was deleted, or was never known, as for an epic made with no task or before the feature. `BoardExport` epic rows accept an optional `rootTaskId`, so an older export still imports; `account/export` puts it on an epic row only when the request sets `withEpicRoot=true`, because an older client parses its export strictly. A client sends either flag only when the server advertises the feature, because an older server refuses the unknown key. `epics/create` does not change. The contract level stays 1.

## 1.20.0

The `stopped-workers` feature marks a server that is told when the worker on its own host is stopped. Only a server with a control socket advertises it. `machines/list` takes an optional `withStoppedWorkers`, and with `withStoppedWorkers=true` the answer carries `stoppedWorkers`, one `{ name, reason, since }` for each of the caller's machines whose worker is reported stopped, or an empty list. `reason` is `keychain`, `credentials`, `crash` or `setup`. A request without the flag gets the 1.19 shape, so an older client keeps parsing it, and a client sets the flag only when the server advertises the feature, because an older server refuses the unknown key. The contract level stays 1.

## 1.19.0

The `message-note-id` feature marks a server that takes the id of a message's note from the sender, so a message sent again after a lost answer is written once. `tasks/reply`, `tasks/send` and `tasks/stop`, the machine commands `reply`, `send`, `stop`, `add-note` and `wake`, take an optional `noteId`; `stop` refuses one with no `message`. A repeat of a note the task already has answers as a success with the task as it is now, whatever its state: no note, no move, no resume and no stop. An id taken by a note of another task or another author answers `conflict`, which `add-note` and `wake` now declare. A client sends `noteId` only when the server advertises the feature, because an older server refuses the unknown key. No answer changes shape. The contract level stays 1.

## 1.18.0

The `server-update` feature marks a server that can update itself through the server app it runs in. The client routes `update/get`, `update/check`, `update/start`, `update/cancel`, `update/back` and `update/auto` are behind it and are for the owner of the server only; every one answers the state of the updates, `uiUpdateState`. No request names a version, a path or an address. A refusal answers 409 with one of the new error codes `update-job-running`, `update-nothing-newer`, `update-blocked`, `update-too-late`, `update-no-job`, `update-cannot-go-back`, `update-failed` and `update-auto-unavailable`, or with `conflict` for a reason this version does not know. `update/auto` answers `update-auto-unavailable` and `auto` in the state is null until automatic updates exist. Unlike every other answer the state is not strict: a key it does not know is dropped and a value it does not know reads as `unknown`, because the server app can be newer than the contract. The contract level stays 1.

## 1.17.0

The `schedule-project` feature marks a server that can move a schedule to another project. `schedules/update` takes an optional `projectId`; without it the schedule keeps its project. The `place` of the same request must be in the project the schedule ends up in. The pending occurrence that has not started goes with the schedule and leaves its epic; an occurrence that already started stays where it is. An unknown project answers `not-found` and an archived one `conflict`. A client sends `projectId` only when the server advertises the feature, because an older server refuses the unknown key. The machine command `edit-schedule` does not change. The contract level stays 1.

## 1.16.0

The `run-directory` feature marks a server that keeps the directory each run started in. `transcript/runs` takes an optional `withDirectory`, and with `withDirectory=true` every run carries `directoryId`, the id of the directory the task had when the run sent its first events, or null when it had none or the run is older than the feature. The id names a row of `directories/list`; the path stays sealed there. `BoardExport` run rows accept an optional `directoryId`, so an older export still imports; `account/export` puts it on a run row only when the request sets `withRunDirectory=true`, because an older client parses its export strictly. A client sends either flag only when the server advertises the feature, because an older server refuses the unknown key. The contract level stays 1.

## 1.15.0

The `apply-polish` feature marks a server that applies a polished prompt: `tasks/apply-polish` was declared and answered `unavailable` on every earlier server. The route now sits behind the feature, so a client says that an older server does not offer it. The request and the answer do not change. The client route `revision` is removed with no stub: nothing called it and no server ever served it. The contract level stays 1.

## 1.14.0

The `cross-project-order` feature marks a server that orders across projects: `tasks/move` honours `afterId` and `beforeId` of a task of any project of the same account, where an older server ignores a neighbour of another project and places the card at the end of its own project's order. A neighbour in another status, unknown or of another account is still ignored. `droppedPriority`, the priority a card takes from where it is dropped, is exported, so a client can say before a drop what the server will do. No request or answer changes shape.

The `server-note-text` feature marks a server that can send the text of its own notes in a task list, so a card can say why the server took its task back. `tasks/list` takes an optional `withServerNote`, and with `withServerNote=true` the `lastNote` of a task whose last note has the author `server` carries `serverText`, that note's plain text. Every other author's text is sealed and is never put there, and the schema refuses `serverText` for them. A request without the flag gets the 1.13 shape, so an older client keeps parsing it, and a client sets the flag only when the server advertises the feature, because an older server refuses the unknown key. The contract level stays 1.

## 1.13.0

The `follow-up-start` feature marks a server that can start the follow-ups a task's agent creates. A task has a switch, `startsFollowUps`, set only by the browser: `tasks/create` and `tasks/configure` take it, and no machine command does, so the strict `add-task` and `configure-task` requests refuse it. `add-task` takes an optional `run`, the id of the calling run, which lets the server start a follow-up of the task that run holds. `get-task` answers `startsFollowUps` only when the request sets `withFollowUpStart`, and `tasks/get` only with `withFollowUpStart=true`; without them both answers keep the 1.12 shape. One more server note body is accepted, `Follow-up <task id> started by itself.`. `BoardExport` task rows accept an optional `startsFollowUps`, so an older export still imports; `account/export` puts it on a task row only when the request sets `withFollowUpStart=true`, because an older client parses its export strictly. A client sends any of these only when the server advertises `follow-up-start`, because an older server refuses the unknown key. The contract level stays 1.

## 1.12.0

The `epics-without-task` feature marks a server that can create an epic with no task. `epics/create` takes exactly one of `taskId` or `projectId`: with `projectId` the epic is made empty in that project, an unknown project or another owner's answers `not-found`, and an archived one answers `conflict`. A client sends `projectId` only when the server advertises the feature, because an older server refuses the unknown key. A request with `taskId` is unchanged. The contract level stays 1.

## 1.11.0

The browser client's `Content-Security-Policy` no longer lists `http://[::1]:*` in `connect-src`. A CSP host source cannot name an IPv6 literal, so Chromium and WebKit ignored the source as invalid, logged an error on every page load and blocked the connection all the same; no page ever reached `http://[::1]` through it. The set of hosts a page may connect to is unchanged. The address rule keeps `[::1]` as a loopback host, because the CLI and the client apps reach it outside the page's policy. No wire shape, route or feature changes. The contract level stays 1.

## 1.10.0

The `export-snapshot` feature marks a server that can store a copy of an account as it stood at one instant and serve the export from it. `account/snapshot` takes the copy and answers `{ snapshot }`, a UUID; `account/snapshot-release` takes `{ snapshot }` and deletes it, and releasing one that is already gone succeeds. `account/export` takes an optional `snapshot` and then serves the pages of that copy, so a row deleted, changed or added while the export is read does not reach the file. A client sets `snapshot` and calls either route only when the server advertises the feature, because an older server refuses the unknown key. A snapshot that is unknown, released, expired or another owner's answers `not-found`; the server deletes a copy left behind after one hour. A request with no `snapshot` is the 1.9 request and reads the live tables. The export file and `BoardExport` do not change. The contract level stays 1.

## 1.9.0

The directory request flow is removed: a folder is declared only on its machine, so the board no longer asks a machine to add one. The client routes `directories/request-add`, `directories/requests` and `directories/dismiss-request`, the machine commands `directory-requests` and `answer-directory-request`, and the schemas, constants and types behind them (`DirectoryRefusal`, `MAX_PENDING_DIRECTORY_REQUESTS`, the request input, wire, machine and answer shapes) are gone, with no stub. The `project-directories` feature stays advertised and now means only that the server picks the folder of a task when a machine claims it and reports `lastUsedAt` on `directories/list` when the request sets `withLastUsed`. A client still sets `withLastUsed` only when the server advertises it. The contract level stays 1.

## 1.8.0

An icon is one sealed string that is either one emoji or `ph:` followed by a Phosphor icon name in kebab-case (`ph:rocket-launch`, at most 64 characters of name). `isIconInput` accepts exactly those two shapes, `parseIcon` reads any stored value as `emoji`, `phosphor` or, for legacy free text, `text`, and `phosphorIcon` builds the stored form. The sealed fields, the routes and the database do not change, and a value an older client does not know shows as its text. The contract level stays 1.

## 1.7.0

The `project-directories` feature marks a server that picks the folder of a task when a machine claims it and takes directory requests from the board. A task with no directory that a machine claims gets one of that machine's directories in the task's project: the only one, else the one the machine last used; with several and none used, or none, the claim answers `conflict` and the task stays in Todo. Claiming a task in a directory stamps the directory's last use. `directories/list` items carry `lastUsedAt`, an ISO time or null, only when the request sets `withLastUsed`; without the flag the answer is the 1.6 shape, so a 1.6 client keeps parsing it, and a client sets the flag only when the server advertises the feature. `directories/request-add` asks a machine to add a directory to a project: the browser makes the id and seals the path with the directory path binding for that id. `directories/requests` lists the requests, pending or refused with a `DirectoryRefusal` reason, and `directories/dismiss-request` deletes one. At most `MAX_PENDING_DIRECTORY_REQUESTS` (20) requests exist at once. The machine reads its pending requests with `directory-requests` and answers each with `answer-directory-request`, `added` or `refused` with a reason: `not-found`, `not-a-directory`, `already-listed` or `too-many`. `BoardExport` directory rows accept an optional `lastUsedAt`, so an older export still imports; requests are not exported. The contract level stays 1.

## 1.6.0

The `dependencies` feature marks a server that stores what a task waits for: a task waits for other tasks, and a task with a waited-for task that is not Done is blocked. Blocked is never stored. `tasks/set-waits-for` replaces the set of tasks a task waits for, up to `MAX_TASK_DEPENDENCIES` (20), and refuses the task itself and a cycle with `conflict`. `tasks/start-anyway` removes the unmet dependencies of a task in Backlog or Todo and, from Backlog, moves it to Todo; a proposal needs its prompt sealed again in `startInput`, as when it is started. Both are client routes behind the feature. `tasks/list` items carry `waitsFor`, the ids of the unmet dependencies, and the `tasks/get` detail carries `waitsFor`, every dependency as a task with its status, only when the request sets `withWaitsFor`; `tasks/create` and the machine's `add-task` take an optional `waitsFor` of up to 20 task ids. A client sets any of these only when the server advertises `dependencies`, because an older server refuses the unknown field. The machine's task keeps its shape: a blocked task in Todo arrives with the existing `held: true`, which every released worker already skips, and a claim on it answers `conflict` until the task waited for is Done. `BoardExport` gains the `task_dependency` table, written after `task`; an older export still imports. The contract level stays 1.

## 1.5.0

The `epics` feature marks a server that stores epics: a named group of tasks inside one project, with a sealed name and icon, closed and reopened by hand. `epics/list`, `epics/create`, `epics/update`, `epics/close`, `epics/reopen` and `epics/delete` are client routes behind the feature. `epics/create` makes an epic out of an existing task and puts the task and every follow-up under it in the epic. `BoardExport` gains the `epic` table and an optional `epicId` on task rows, so an export from a 1.4 server still imports. `tasks/set-epic` puts a task in an epic of its own project or takes it out, and a closed epic is a valid target. `tasks/list` items and `tasks/get` carry `epicId`, an epic id or null, only when the request sets `withEpic`, and `tasks/create` takes an optional `epicId`; a client sets either only when the server advertises `epics`, because an older server refuses the unknown field. Without the flag every answer is the 1.4 shape. The contract level stays 1.

## 1.4.0

The `proposal-seen` feature marks a server that stores when the user first saw an agent's proposal. `tasks/list` items carry `proposalSeenAt`, an ISO time or null, only when the request sets `withProposalSeen`. Without the flag the answer is the 1.3 shape, so a 1.3 client, whose strict list item schema has no such key, keeps parsing a 1.4 server's list. A client sets `withProposalSeen` only when the server advertises the feature, because a 1.3 server refuses the unknown field. `tasks/mark-proposals-seen` takes up to `MAX_SEEN_IDS` task ids and sets the seen time of the proposals among them that have none. `BoardExport` task rows accept an optional `proposalSeenAt`. The contract level stays 1.

## 1.3.0

The `machine-presence` feature marks a server whose `machines/list` answers carry `onlineWithinSeconds`, how recent a machine's `lastSeenAt` must be for the machine to count as online, when the request sets `withPresence`. Without the flag the answer is the 1.2 shape, so a 1.2 client, whose strict answer schema has no such key, keeps parsing a 1.3 server's list. A client sets `withPresence` only when the server advertises the feature, because a 1.2 server refuses the unknown field. The contract level stays 1.

## 1.2.0

The `lean-task-list` feature marks a server that leaves the sealed `input` out of `client.tasks.list` and `machine.list-tasks` items when the request sets `withoutInput`; `client.tasks.get` and `machine.get-task` still serve the prompt. `input` is optional on list items, so a 1.2 client reads the lists of a 1.1 server, and a 1.1 client, which never sets `withoutInput`, gets the prompts from a 1.2 server as before. A client sets `withoutInput` only when the server advertises the feature, because a 1.1 server refuses the unknown field. The contract level stays 1.

A server note is only ever an event whose body is one of the texts the API writes: `SERVER_NOTE_PATTERN` lists them and `isServerNoteBody` checks one. `BoardExport` refuses a server note that has any other body or a kind other than `event`, so an import file can no longer carry free plaintext in a note. `LEGACY_SERVER_NOTE_BODY` is the fixed text a migration writes in place of an old server note it cannot express. The contract level stays 1.

## 1.1.0

The `context-usage` feature marks a server that fills `context` on task list items with the newest run's latest context reading, and a worker that reports it. A server without the feature has no readings and the browser client shows no context line or bar. The contract level stays 1.

`CLIENT_APP_BUNDLE_ID` is `dev.mloureiro.agent-board-client`: the client app has its own identity and installs beside the previous Agent Board client instead of replacing it.

`machine.list-projects` lists the owner's projects with their sealed names and icons, so a machine can show names to its user. It is marked with the new `machine-projects` feature: a server that does not advertise it has no such route, and the CLI falls back to project ids. The contract level stays 1.

A request-signature key id is the 43-character base64url SHA-256 the sealing package derives (`signingKeyId`), not a 16-hex data-key id. `signingKeyIdString` accepts that form, and the 16-hex form older device rows hold. It is used by the device list and revoke, the pairing answer, the machine key registration answer and the export's device rows, which refused every real signing key id before.

`auth.handoff.approve` is marked `issuesCredential`: approving binds a flow started elsewhere to the caller, and that flow's finish then returns a session, so the wrappers refuse it from page code like the other credential routes.

## 1.0.0

First release. It declares the contract level 1 with the minimum client levels per client kind, the minimum server level, the named feature list and the pure compatibility check every part calls. It holds the error table with one HTTP status per code and the common error lists per auth kind, the shared enums and size limits, and the shared tables as data: sealed-value limits and zod helpers, session cookie names and token prefixes, response headers, the request-signature canonical string, the server address rule, the handover link, worker unit names and doctor check ids, with the address and handover cases and the client app bundle id also written as JSON. It declares the route table in full: 58 machine routes, 75 client routes and 15 public routes (version, health, pairing and sign-in, with the hand-off finish, pairing and the other credential routes marked `issuesCredential`), each with strict request and response schemas, its own error codes and its feature and module marks. It defines `BoardExport` version 1, the JSON Lines format a migration or an account export writes and an import reads, with one record schema per table. The build writes `dist/openapi.json`, an OpenAPI 3.1 document generated from the route table, next to the JSON case tables.
